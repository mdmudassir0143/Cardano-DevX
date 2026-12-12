// Devnet e2e harness (Task 12): one fresh Gilt deployment per scenario file on
// the Yaci devnet named by INDEXER_URL, funded throwaway wallets, chain-time
// waits and a test-token mint. Scenario files are skipped when INDEXER_URL is
// unset (`describeDevnet`), so `just test-off-chain` stays green without a
// devnet; `just test-integration` starts one and sets it.
//
// Every scenario deploys its own CIP-113 core, Settings, manifest and
// reference scripts, and uses its own wallets, so the files run in parallel
// against one devnet without sharing any UTxO.

import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { applyCborEncoding, mConStr0, MeshWallet, mint, output, resolveScriptHash, type UTxO } from "@meshsdk/core";

import { type Account, accountOf, chainNowMs, waitForTx, type YaciProvider } from "../cip113/devnet.js";
import type { BuiltResult } from "../gilt/auction.js";
import type { GiltParams } from "../gilt/datum.js";
import { type AdapterConfig, deployGilt, devnetEnv, type GiltDeployment, makeProvider } from "../gilt/deploy.js";
import { ALL_REF_SCRIPTS, buildTx, type ChainEnv, publishRefScripts, type Wallet } from "../gilt/tx.js";

export const INDEXER_URL = (process.env.INDEXER_URL ?? "").trim();
export const ADMIN_URL = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

/** Generous per-file budget: deploy (~1-2 min) plus the scenario's own waits. */
export const SCENARIO_TIMEOUT_MS = 15 * 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ------------------------------------------------------------ wallets

/**
 * A funded devnet wallet. `wallet.getUtxos()` reads the indexer directly
 * (MeshWallet caches its UTxOs for 10 s, which would hand a build the inputs
 * the previous transaction just spent).
 */
export interface E2EWallet extends Wallet {
  name: string;
  mesh: MeshWallet;
  account: Account;
  enterpriseAddress: string;
}

export type Role = "borrower" | "l1" | "l2" | "l3" | "keeper" | "c1" | "c2" | "c3";
export const ROLES: Role[] = ["borrower", "l1", "l2", "l3", "keeper", "c1", "c2", "c3"];

/**
 * The faucet answers "Topup failed" when several top-ups race (parallel
 * scenario files): hold a cross-process lock (an atomic mkdir) around each.
 */
async function withFaucetLock<T>(f: () => Promise<T>): Promise<T> {
  const lock = join(tmpdir(), "gilt-e2e-faucet.lock");
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > 60_000) rmSync(lock, { recursive: true, force: true });
      } catch {
        // gone already
      }
      await sleep(250 + Math.floor(Math.random() * 250));
    }
  }
  try {
    return await f();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

async function topup(provider: YaciProvider, address: string, ada: number): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await withFaucetLock(() => provider.addressTopup(address, String(ada)));
      return;
    } catch (err) {
      if (attempt >= 10) throw new Error(`faucet topup of ${ada} ADA to ${address} failed: ${errText(err)}`);
      await sleep(1_000 * attempt + Math.floor(Math.random() * 1_000));
    }
  }
}

async function newWallet(provider: YaciProvider, name: string): Promise<E2EWallet> {
  const mesh = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
  });
  await mesh.init();
  const account = await accountOf(mesh);
  return {
    name,
    mesh,
    account,
    address: account.address,
    keyHash: account.keyHash,
    enterpriseAddress: account.enterpriseAddress,
    wallet: { getUtxos: () => provider.fetchAddressUTxOs(account.address) },
  };
}

async function waitForUtxos(provider: YaciProvider, w: E2EWallet, n: number): Promise<void> {
  const deadline = Date.now() + 120_000;
  while ((await provider.fetchAddressUTxOs(w.address)).length < n) {
    if (Date.now() > deadline) throw new Error(`${w.name}: funds never arrived`);
    await sleep(1_000);
  }
}

/** A fresh wallet funded with one faucet top-up per entry of `topups` (ADA). */
export async function fundedWallet(provider: YaciProvider, name: string, topups: number[]): Promise<E2EWallet> {
  const w = await newWallet(provider, name);
  for (const ada of topups) await topup(provider, w.address, ada);
  await waitForUtxos(provider, w, topups.length);
  return w;
}

// -------------------------------------------------------- submission

let currentProvider: YaciProvider | null = null;

function providerOf(): YaciProvider {
  if (!currentProvider) throw new Error("setupDevnet() first");
  return currentProvider;
}

/**
 * Sign `r` with every wallet in `signers` (the first one is the payer the
 * builder used), submit it and wait until its outputs are indexed.
 */
export async function submit(r: BuiltResult | { txHex: string }, ...signers: E2EWallet[]): Promise<string> {
  const provider = providerOf();
  let tx = r.txHex;
  for (const s of signers) tx = await s.mesh.signTx(tx, true);
  const hash = await provider.submitTx(tx);
  await waitForTx(provider, hash, 120_000);
  return hash;
}

/** Build with `build`, sign, submit and wait; retry the build when the node saw a stale input. */
export async function send(
  build: () => Promise<BuiltResult>,
  ...signers: E2EWallet[]
): Promise<{ hash: string; r: BuiltResult }> {
  for (let attempt = 1; ; attempt++) {
    const r = await build();
    try {
      return { hash: await submit(r, ...signers), r };
    } catch (err) {
      const m = errText(err);
      if (attempt < 4 && /BadInputsUTxO|ValueNotConservedUTxO|UnknownTransactionInput|already been spent/i.test(m)) {
        // The inputs may be gone because this very transaction landed (a
        // resubmission, or a lost acknowledgement): that is success, and
        // rebuilding would perform the action a second time.
        if (await onChain(r.txHash)) return { hash: r.txHash, r };
        await sleep(2_000);
        continue;
      }
      throw err;
    }
  }
}

/** Is `txHash` in a block (its outputs indexed)? Polls briefly for indexer lag. */
async function onChain(txHash: string): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    try {
      if ((await providerOf().fetchUTxOs(txHash)).length > 0) return true;
    } catch {
      // not indexed
    }
    await sleep(1_000);
  }
  return false;
}

/**
 * A view of the chain in which `edit` rewrites the UTxOs the provider
 * returns. Builders run their off-chain pre-checks and the local evaluator
 * against this view, while the node validates the real UTxOs: a way to
 * hand-build a transaction the builder would refuse and see the node reject it.
 */
export function spoofedEnv(env: ChainEnv, edit: (u: UTxO) => UTxO): ChainEnv {
  const real = env.provider;
  const provider = new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === "fetchUTxOs" || prop === "fetchAddressUTxOs") {
        return async (...args: unknown[]) => {
          const f = (target as unknown as Record<string, (...a: unknown[]) => Promise<UTxO[]>>)[prop];
          return (await f.apply(target, args)).map(edit);
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  return { ...env, provider };
}

/** How the node reports a phase-2 (Plutus script) failure of a submitted transaction. */
export const SCRIPT_FAILURE = /PlutusFailure|ValidationTagMismatch|FailedUnexpectedly|ScriptFailure/;

/** Sign and submit `r` expecting the node to reject it in phase 2 (a script failure); returns the node's message. */
export async function nodeRejects(r: BuiltResult, ...signers: E2EWallet[]): Promise<string> {
  let tx = r.txHex;
  for (const s of signers) tx = await s.mesh.signTx(tx, true);
  try {
    await providerOf().submitTx(tx);
  } catch (err) {
    return errText(err);
  }
  throw new Error(`the node accepted ${r.txHash}, expected a script failure`);
}

// -------------------------------------------------------------- time

/** Wait until the devnet's tip time is strictly past `posixMs`. */
export async function waitUntil(posixMs: number, timeoutMs = 10 * 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while ((await chainNowMs()) <= posixMs) {
    if (Date.now() > deadline) throw new Error(`devnet never reached ${posixMs}`);
    await sleep(1_000);
  }
}

export const now = () => chainNowMs();

// ------------------------------------------------------- test tokens

/** Always-true Plutus V3 minting script (upstream contracts-library e2e fixture `ALWAYS_TRUE`). */
export const ALWAYS_TRUE_CBOR = applyCborEncoding("5101010023259800a518a4d136564004ae69");
export const TEST_POLICY = resolveScriptHash(ALWAYS_TRUE_CBOR, "V3");

/** Mint `qty` of `TEST_POLICY` + hex(`name`) to `w`; returns the unit. */
export async function mintTestToken(w: E2EWallet, name: string, qty: bigint, env: ChainEnv): Promise<string> {
  const hexName = Buffer.from(name).toString("hex");
  const unit = TEST_POLICY + hexName;
  await send(async () => {
    const built = await buildTx(env, w, [
      mint.plutus({
        script: { code: ALWAYS_TRUE_CBOR, version: "V3" },
        redeemer: { data: mConStr0([]) },
        assets: { [hexName]: qty },
      }),
      output({ address: w.address, value: { [unit]: qty } }),
    ]);
    return { txHex: built.tx, txHash: built.txHash, built };
  }, w);
  return unit;
}

// ------------------------------------------------------------ deploy

/** Scenario timing (ms). See the task 12 report for why these values. */
export const T = {
  commit: 40_000,
  reveal: 40_000,
  funding: 40_000,
  interval: 40_000,
  periods: 3,
  grace: 20_000,
};

export const LOT = 100_000_000n;

/** Devnet protocol parameters: short minimum windows, 0.5% fee, 2% penalty, 50 bps tick. */
export function e2eParams(feeAddress: string, over: Partial<GiltParams> = {}): GiltParams {
  return {
    feeBps: 50,
    feeAddress,
    penaltyBps: 200,
    tickBps: 50,
    maxTicks: 40,
    minCommitMs: 10_000,
    minRevealMs: 10_000,
    minFundingMs: 10_000,
    minGraceMs: 10_000,
    sweepDelayMs: 20_000,
    paused: false,
    attestor: null,
    requireAttestation: false,
    ...over,
  };
}

export interface Devnet {
  provider: YaciProvider;
  env: ChainEnv;
  d: GiltDeployment;
  wallets: Record<Role, E2EWallet>;
  /** The fee address (a key nobody uses). */
  feeAddress: string;
  params: GiltParams;
}

export interface SetupOptions {
  /** Wallets created before the deploy (e.g. to derive adapter policies from). */
  wallets?: Record<Role, E2EWallet>;
  adapters?: Partial<AdapterConfig>;
  params?: Partial<GiltParams>;
  /** Called with the wallets before the deploy; may return adapter policies. */
  beforeDeploy?: (ctx: { provider: YaciProvider; env: ChainEnv; wallets: Record<Role, E2EWallet> }) => Promise<Partial<AdapterConfig> | void>;
}

/**
 * Fund every role's wallet: one faucet top-up to a bank wallet, then one
 * transaction splitting it into several UTxOs per role (the keeper deploys,
 * and the core needs a collateral, four one-shot refs and change).
 */
export async function fundRoles(provider: YaciProvider, env: ChainEnv): Promise<Record<Role, E2EWallet>> {
  const plan: Record<Role, number[]> = {
    keeper: [20, 5_000, 2_000, 2_000, 2_000, 2_000, 5_000],
    borrower: [20, 3_000, 1_000],
    l1: [20, 3_000, 1_000],
    l2: [20, 3_000, 1_000],
    l3: [20, 3_000, 1_000],
    c1: [20, 3_000, 1_000],
    c2: [20, 3_000, 1_000],
    c3: [20, 3_000, 1_000],
  };
  const total = Object.values(plan).flat().reduce((a, b) => a + b, 0);
  const bank = await fundedWallet(provider, "bank", [total + 100]);
  const out = {} as Record<Role, E2EWallet>;
  for (const role of ROLES) out[role] = await newWallet(provider, role);
  await send(async () => {
    const built = await buildTx(
      env,
      bank,
      ROLES.flatMap((role) => plan[role].map((ada) => output({ address: out[role].address, value: { lovelace: BigInt(ada) * 1_000_000n } }))),
    );
    return { txHex: built.tx, txHash: built.txHash, built };
  }, bank);
  for (const role of ROLES) await waitForUtxos(provider, out[role], plan[role].length);
  return out;
}

/**
 * Deploy Gilt once for this test file (keeper = deployer, Settings authority
 * and issuer), publish every reference script, and return the funded wallets.
 */
export async function setupDevnet(opts: SetupOptions = {}): Promise<Devnet> {
  if (!INDEXER_URL) throw new Error("INDEXER_URL is not set");
  const provider = makeProvider(INDEXER_URL, ADMIN_URL);
  currentProvider = provider;
  const env = await devnetEnv(provider);
  const wallets = opts.wallets ?? (await fundRoles(provider, env));
  const fee = await newWallet(provider, "fee");
  const extra = opts.beforeDeploy ? await opts.beforeDeploy({ provider, env, wallets }) : undefined;
  const params = e2eParams(fee.enterpriseAddress, opts.params);
  const keeper = wallets.keeper;
  let d = await deployGilt({ network: "devnet", provider, payer: keeper.account }, params, {
    adapters: { ...opts.adapters, ...(extra ?? {}) },
    path: join(mkdtempSync(join(tmpdir(), "gilt-e2e-")), "devnet.json"),
  });
  const pub = await publishRefScripts(d, keeper, env, ALL_REF_SCRIPTS);
  for (const tx of pub.txs) await submit({ txHex: tx.tx }, keeper);
  d = { ...d, refScripts: pub.refScripts };
  return { provider, env, d, wallets, feeAddress: fee.enterpriseAddress, params };
}

// ----------------------------------------------------------- queries

export const lovelace = (us: UTxO[]) =>
  us.reduce((s, u) => s + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"), 0n);

export const quantity = (us: UTxO[], unit: string) =>
  us.reduce((s, u) => s + u.output.amount.filter((a) => a.unit === unit).reduce((t, a) => t + BigInt(a.quantity), 0n), 0n);

/** UTxOs at `address` (fresh from the indexer). */
export const utxosAt = (address: string) => providerOf().fetchAddressUTxOs(address);

/** Outputs of `txHash` at `address`. */
export async function outputsOf(txHash: string, address?: string): Promise<UTxO[]> {
  const outs = await providerOf().fetchUTxOs(txHash);
  return address ? outs.filter((u) => u.output.address === address) : outs;
}

/** Expect `p` to reject; returns the error message. */
export async function rejects(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return errText(err);
  }
  throw new Error("expected a rejection, but it succeeded");
}
