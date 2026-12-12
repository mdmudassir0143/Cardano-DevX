// Midnight eligibility attestor (optional add-on, spec §4.2a).
//
// The attestor is a disclosed key named in the Gilt Settings (`attestor`). It
// watches the eligibility contract on Midnight through the Midnight indexer
// (GraphQL API v4) and, for every Cardano credential that a successful,
// proof-verified call marked eligible, mints one eligibility token on
// Cardano: policy = native script `sig(attestor key)`, name = the credential
// hash, sent to that credential's enterprise address. CreateAuction requires
// that exact asset in a spent input when Settings `require_attestation` is on.
//
// Trust: the attestor only gates who can create a loan request. It never
// signs, spends or receives anything in a Gilt script action. The Midnight
// indexer it reads is part of the trust base: the attestor mints on whatever
// status and state the indexer reports, so run your own indexer and node and
// reach them over TLS. See midnight/README.md.
//
// Off-chain support is for key attestors only (Settings `attestor =
// VerificationKey`); a script attestor is accepted on-chain but this module
// does not build its mints.
//
// The Midnight contract state is decoded by an injected `decode` function
// (midnight/src/decode.ts uses @midnight-ntwrk/compact-runtime), so this
// package does not depend on the Midnight runtime.

import { scriptAddressOf } from "@contracts-library/meshjs";
import {
  mint,
  type NativeScript,
  output,
  pubKeyAddress,
  resolveNativeScriptHash,
  serializeAddressObj,
} from "@meshsdk/core";

import type { BuiltResult } from "./auction.js";
import type { Credential } from "./datum.js";
import type { GiltDeployment } from "./deploy.js";
import { buildTx, type ChainEnv, readSettings, type Wallet } from "./tx.js";

// ------------------------------------------------------------ policy / names

const HASH28 = /^[0-9a-f]{56}$/;

/** The native script a key attestor mints under: `sig(keyHash)`. */
export function attestorScript(keyHash: string): NativeScript {
  return { type: "sig", keyHash: keyHash.toLowerCase() };
}

/**
 * Mirror of on-chain `math.attestation_policy`: a key attestor's policy is the
 * hash of `sig(key)`; a script attestor's policy is its hash.
 */
export function attestorPolicyId(attestor: Credential): string {
  return attestor.kind === "key" ? resolveNativeScriptHash(attestorScript(attestor.hash)) : attestor.hash.toLowerCase();
}

/** The eligibility token unit for `borrower` issued by `attestor` (policy ++ borrower hash). */
export function attestationUnit(attestor: Credential, borrower: Credential): string {
  return attestorPolicyId(attestor) + borrower.hash.toLowerCase();
}

/** The enterprise address of a credential (where the token is delivered by default). */
export function enterpriseAddressOf(c: Credential, networkId: 0 | 1): string {
  return c.kind === "key" ? serializeAddressObj(pubKeyAddress(c.hash), networkId) : scriptAddressOf(c.hash, networkId);
}

/**
 * Mint one eligibility token for `borrower`, signed by the key attestor `w`
 * (its payment key is the attestor key; it also pays the fee). The output goes
 * to `to`, by default the borrower's enterprise address.
 */
export async function mintAttestation(env: ChainEnv, w: Wallet, borrower: Credential, opts: { to?: string } = {}): Promise<BuiltResult> {
  if (!HASH28.test(borrower.hash.toLowerCase())) throw new Error(`malformed borrower credential hash ${borrower.hash}`);
  const unit = attestationUnit({ kind: "key", hash: w.keyHash }, borrower);
  const name = borrower.hash.toLowerCase();
  const built = await buildTx(env, w, [
    mint.native({ script: attestorScript(w.keyHash), assets: { [name]: 1n } }),
    output({ address: opts.to ?? enterpriseAddressOf(borrower, env.networkId), value: { [unit]: 1n } }),
  ]);
  return { txHex: built.tx, txHash: built.txHash, built };
}

/**
 * The credential hashes the key attestor has already minted for, read from the
 * chain. Seed `AttestorState.minted` with it on start so a restart does not
 * mint again. Two sources, unioned: the provider's policy-assets listing
 * (`fetchCollectionAssets`; Blockfrost has it, Yaci Store does not) and the
 * attestor address's transaction history (`fetchAddressTxs` + `fetchUTxOs`:
 * every mint is paid from that address). Throws if the provider has neither.
 */
export async function mintedFromChain(env: ChainEnv, attestor: { address: string; keyHash: string }): Promise<Set<string>> {
  const policy = attestorPolicyId({ kind: "key", hash: attestor.keyHash });
  type Listing = { assets: { unit: string }[]; next?: string | number | null };
  const p = env.provider as {
    fetchCollectionAssets?: (policy: string, cursor?: number | string) => Promise<Listing>;
    fetchAddressTxs?: (address: string) => Promise<{ hash: string }[]>;
    fetchUTxOs: (hash: string) => Promise<{ output: { amount: { unit: string }[] } }[]>;
  };
  const hasListing = typeof p.fetchCollectionAssets === "function";
  const hasHistory = typeof p.fetchAddressTxs === "function";
  if (!hasListing && !hasHistory) throw new Error("the provider can neither list a policy's assets (fetchCollectionAssets) nor an address's transactions (fetchAddressTxs)");
  const out = new Set<string>();
  const take = (unit: string) => {
    if (unit.startsWith(policy) && HASH28.test(unit.slice(56))) out.add(unit.slice(56));
  };
  if (hasListing) {
    let cursor: number | string = 1;
    for (let page = 0; page < 1000; page++) {
      const r = await p.fetchCollectionAssets!(policy, cursor);
      for (const a of r.assets) take(a.unit);
      if (r.assets.length === 0 || r.next === undefined || r.next === null || r.next === cursor) break;
      cursor = r.next;
    }
  }
  if (hasHistory) {
    for (const tx of await p.fetchAddressTxs!(attestor.address)) {
      for (const u of await p.fetchUTxOs(tx.hash)) for (const a of u.output.amount) take(a.unit);
    }
  }
  return out;
}

/** Throw unless the deployment's Settings name `keyHash` as the (key) attestor. */
export async function checkSettingsAttestor(d: GiltDeployment, keyHash: string, env: ChainEnv): Promise<void> {
  const { params } = await readSettings(d, env);
  const a = params.attestor;
  if (!a || a.kind !== "key" || a.hash.toLowerCase() !== keyHash.toLowerCase()) {
    throw new Error(`Settings attestor is ${a ? `${a.kind}:${a.hash}` : "unset"}, not this key (${keyHash}): its tokens would not open auctions`);
  }
}

// ------------------------------------------------------- Midnight indexer

/** The latest action on a Midnight contract, as the indexer reports it. */
export interface MidnightContractAction {
  /** `ContractDeploy`, `ContractCall` or `ContractUpdate`. */
  kind: string;
  address: string;
  /** Hex of the serialized contract state after this action. */
  state: string;
  /** Circuit name, for a `ContractCall`. */
  entryPoint: string | null;
  txHash: string;
  /** `SUCCESS`, `PARTIAL_SUCCESS` or `FAILURE`; null if the indexer gave none. */
  status: string | null;
  blockHeight: number | null;
}

export interface MidnightIndexer {
  /** The latest action on `address`, or null if the contract has none. Throws on transport or GraphQL errors. */
  latestAction(address: string): Promise<MidnightContractAction | null>;
}

const LATEST_ACTION = `query GiltAttestorLatest($address: HexEncoded!) {
  contractAction(address: $address) {
    __typename
    address
    state
    ... on ContractCall { entryPoint }
    transaction {
      hash
      block { height }
      ... on RegularTransaction { transactionResult { status } }
    }
  }
}`;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * The indexer is trusted (the attestor mints on what it reports), so only
 * https is accepted, except plain http to a loopback host (a local indexer).
 */
export function assertIndexerUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Midnight indexer URL is not a URL: ${url}`);
  }
  if (u.protocol === "https:") return;
  if (u.protocol === "http:" && LOOPBACK.has(u.hostname)) return;
  throw new Error(`Midnight indexer URL must be https (or http to localhost/127.0.0.1): ${url}`);
}

/**
 * A Midnight indexer client over the GraphQL HTTP endpoint (API v4, e.g.
 * `https://indexer.preprod.midnight.network/api/v4/graphql`).
 */
export function midnightIndexer(url: string, fetchImpl: typeof fetch = fetch): MidnightIndexer {
  assertIndexerUrl(url);
  return {
    async latestAction(address) {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: LATEST_ACTION, variables: { address } }),
        // An https indexer must not be able to bounce us to plain http (or anywhere else).
        redirect: "error",
      });
      if (!res.ok) throw new Error(`Midnight indexer HTTP ${res.status}`);
      const body = (await res.json()) as { data?: { contractAction?: unknown }; errors?: { message?: string }[] };
      if (body.errors?.length) throw new Error(`Midnight indexer: ${body.errors.map((e) => e.message ?? "error").join("; ")}`);
      const a = body.data?.contractAction as Record<string, unknown> | null | undefined;
      if (!a) return null;
      const tx = (a.transaction ?? {}) as Record<string, unknown>;
      const result = tx.transactionResult as { status?: unknown } | undefined;
      const block = tx.block as { height?: unknown } | undefined;
      return {
        kind: String(a.__typename ?? ""),
        address: typeof a.address === "string" ? a.address : "",
        state: typeof a.state === "string" ? a.state : "",
        entryPoint: typeof a.entryPoint === "string" ? a.entryPoint : null,
        txHash: typeof tx.hash === "string" ? tx.hash : "",
        status: typeof result?.status === "string" ? result.status : null,
        blockHeight: typeof block?.height === "number" ? block.height : null,
      };
    },
  };
}

// ------------------------------------------------------------- the attestor

/** Decodes the contract state hex into the credentials it marks eligible. */
export type EligibilityDecoder = (stateHex: string) => { hash: string; kind: "key" | "script" }[];

export interface AttestorConfig {
  /** The eligibility contract's address on Midnight (hex). */
  contractAddress: string;
  indexer: MidnightIndexer;
  decode: EligibilityDecoder;
  env: ChainEnv;
  /** The attestor's wallet; its payment key is the Settings `attestor` key. */
  attestor: Wallet;
  /** Sign and submit a built mint; returns the transaction hash. */
  submit: (r: BuiltResult) => Promise<string>;
  /** Where a credential's token goes (default: its enterprise address). */
  deliverTo?: (c: Credential) => string;
}

export interface AttestorState {
  /** Credential hashes already minted for (persist it to survive restarts). */
  minted: Set<string>;
}

export interface AttestorPassResult {
  /** Credential hashes minted in this pass. */
  minted: string[];
  /** Why the latest action or a credential was not acted on. */
  skipped: string[];
  /** Mint build/submit failures (retried next pass). */
  errors: string[];
}

/**
 * Why the action is not a verified proof event, or null if it is: a
 * `ContractCall` or `ContractDeploy` of the configured contract, in a
 * transaction the Midnight ledger applied in full (status SUCCESS; Midnight
 * nodes verify the ZK proof before applying it). A `ContractUpdate` means the
 * maintenance authority changed the contract (possibly its verifier keys), so
 * the attestor stops trusting it.
 */
function rejectReason(a: MidnightContractAction, contractAddress: string): string | null {
  if (a.address.toLowerCase() !== contractAddress.toLowerCase()) return `action is on ${a.address || "?"}, not ${contractAddress}`;
  if (a.kind === "ContractUpdate") return "the contract was updated by its maintenance authority; refusing to trust its state";
  if (a.kind !== "ContractCall" && a.kind !== "ContractDeploy") return `unknown action kind ${a.kind || "?"}`;
  if (a.status !== "SUCCESS") return `transaction ${a.txHash || "?"} status is ${a.status ?? "unknown"}, not SUCCESS`;
  if (!/^([0-9a-fA-F]{2})+$/.test(a.state)) return "action has no contract state";
  return null;
}

/**
 * One attestor pass: read the contract's latest action from the Midnight
 * indexer and, if it is a verified proof event, mint a token for every
 * eligible credential not minted yet. Idempotent through `state.minted`.
 */
export async function attestorPass(cfg: AttestorConfig, state: AttestorState): Promise<AttestorPassResult> {
  const out: AttestorPassResult = { minted: [], skipped: [], errors: [] };
  const a = await cfg.indexer.latestAction(cfg.contractAddress);
  if (!a) return out;
  const reason = rejectReason(a, cfg.contractAddress);
  if (reason) {
    out.skipped.push(reason);
    return out;
  }
  let eligible: { hash: string; kind: "key" | "script" }[];
  try {
    eligible = cfg.decode(a.state);
  } catch (err) {
    out.skipped.push(`contract state does not decode: ${err instanceof Error ? err.message : String(err)}`);
    return out;
  }
  for (const e of eligible) {
    const hash = String(e.hash).toLowerCase();
    if (!HASH28.test(hash) || (e.kind !== "key" && e.kind !== "script")) {
      out.skipped.push(`malformed credential ${String(e.hash)}`);
      continue;
    }
    if (state.minted.has(hash)) continue;
    const c: Credential = { kind: e.kind, hash };
    try {
      const r = await mintAttestation(cfg.env, cfg.attestor, c, { to: cfg.deliverTo?.(c) });
      await cfg.submit(r);
      state.minted.add(hash);
      out.minted.push(hash);
    } catch (err) {
      out.errors.push(`${hash}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}

/**
 * Run `attestorPass` every `intervalMs` until `signal` aborts. Before the first
 * pass `state.minted` is seeded from the chain (`mintedFromChain`), so a
 * restarted attestor does not mint twice; if that fails (e.g. the provider
 * can neither list assets nor address history) this throws rather than risk a
 * double mint. Pass `seedFromChain: false` only if `state.minted` is already
 * authoritative.
 */
export async function runAttestor(
  cfg: AttestorConfig,
  state: AttestorState,
  opts: { intervalMs?: number; signal?: AbortSignal; onPass?: (r: AttestorPassResult) => void; seedFromChain?: boolean } = {},
): Promise<void> {
  const interval = opts.intervalMs ?? 20_000;
  if (opts.seedFromChain !== false) {
    for (const h of await mintedFromChain(cfg.env, cfg.attestor)) state.minted.add(h);
  }
  while (!opts.signal?.aborted) {
    try {
      opts.onPass?.(await attestorPass(cfg, state));
    } catch (err) {
      opts.onPass?.({ minted: [], skipped: [], errors: [err instanceof Error ? err.message : String(err)] });
    }
    await abortableSleep(interval, opts.signal);
  }
}

/** Sleep `ms`, returning early when `signal` aborts. */
function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}
