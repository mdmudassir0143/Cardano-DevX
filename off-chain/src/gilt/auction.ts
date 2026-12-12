// Auction transaction builders (spec/gilt.md §4.2–4.6): CreateAuction,
// CancelAuction, Commit (MintBid), Reveal + RecordReveal, Close. Each returns
// an unsigned, balanced transaction (`txHex`) paid by `w`, plus the Mesh
// `BuiltTx` for inspection. Every builder re-reads the state it spends or
// references (auction, Settings), so a stale UTxO never goes into a build.
//
// Borrower authorization (create / cancel), spec §4.17:
//   key          the borrower key as a required signer
//   smartWallet  the wallet UTxO spent with the library `Spend` redeemer
//                (members as required signers) + `wallet_auth` withdraw-0
//   dao          the winning proposal spent with `EndProposal` (its NFT
//                burnt), the action's effect native script withdraw-0 and
//                the `dao_treasury` withdraw-0, all in this one transaction
//
// Scripts come from `d.refScripts` when published (see `publishRefScripts`),
// else inline. A reveal needs the auction and bid scripts together, which do
// not fit one transaction inline: publish them first.

import {
  burnProposalRedeemer,
  type Credential,
  endProposalRedeemer,
  invokeWithdrawalScript,
  walletSpendRedeemer,
} from "@contracts-library/meshjs";
import {
  type BuiltTx,
  type Data,
  guard,
  mConStr0,
  metadata,
  mint,
  minCoin,
  output,
  type PartEntry,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  serializeData,
  spend,
  type UTxO,
  withdrawal,
} from "@meshsdk/core";

import {
  auctionActionToData,
  type AuctionDatum,
  auctionDatumToData,
  bidActionToData,
  bidDatumToData,
  bidMintToData,
  collateralDatumToData,
  type GiltAction,
  giltActionToData,
  type OutRef,
  outRefToData,
  parseBidDatum,
  payoutTagToData,
  type Phase,
  type Terms,
  vaultDatumToData,
} from "./datum.js";
import { attestationUnit } from "./attestor.js";
import type { GiltDeployment } from "./deploy.js";
import { giltActionEffect } from "./dao.js";
import { type Clearing, clear, commitment, coupon, loanId as loanIdOf, record } from "./math.js";
import { auctionName, bidName, collateralName, vaultName } from "./names.js";
import {
  buildTx,
  type ChainEnv,
  chainEnv,
  lovelaceOf,
  mergeWindows,
  outRefsLabelled,
  protocolParams,
  readAuction,
  readSettings,
  readUtxo,
  scriptAddress,
  scriptOf,
  validityPart,
  valueOf,
  type Wallet,
  type Window,
} from "./tx.js";

export type { Wallet };
/** An output reference (the plan's `OneShot`). */
export type OneShot = OutRef;

// ----------------------------------------------------------------- types

/**
 * What the borrower chooses. The Settings snapshot (`tick_bps`, `fee_bps`,
 * `fee_address`, `penalty_bps`, `sweep_delay_ms`) is copied from the current
 * Settings, and `borrower` follows from the `BorrowerAuth`.
 */
export interface TermsInput {
  /** Where principal and returned collateral go (default: the payer's address). */
  payout?: string;
  lot: bigint;
  targetLots: number;
  minFillLots: number;
  maxRateBps: number;
  intervalMs: number;
  periods: number;
  graceMs: number;
  fundingWindowMs: number;
  commitDeadline: number;
  revealDeadline: number;
  collateral: { policy: string; name: string; quantity: bigint };
  attestation?: { policy: string; name: string } | null;
  /** A payer UTxO holding the attestation asset, spent so the asset is among the inputs. */
  attestationUtxo?: UTxO;
  /**
   * Display name (and optional URL) for explorers and the frontend, attached
   * as a CIP-20 message (label 674: `{ msg: ["Gilt: <name>", "<url>"] }`).
   * Display-only: no script reads it.
   */
  display?: AuctionDisplay;
}

export interface AuctionDisplay {
  name: string;
  url?: string;
}

/** CIP-20 message prefix of a Gilt display name. */
export const DISPLAY_PREFIX = "Gilt: ";

const utf8Length = (s: string) => new TextEncoder().encode(s).length;

/**
 * The CIP-20 metadata part for `display`. Each line must fit one 64-byte
 * metadata string: a longer one is refused rather than split, so the name
 * and the URL stay at fixed positions.
 */
export function displayPart(display: AuctionDisplay): PartEntry {
  const name = display.name.trim();
  if (name.length === 0) throw new Error("the display name is empty");
  const lines = [DISPLAY_PREFIX + name, ...(display.url !== undefined && display.url !== "" ? [display.url] : [])];
  for (const line of lines) {
    if (utf8Length(line) > 64) throw new Error(`display line "${line}" is over 64 bytes (UTF-8); shorten it`);
  }
  return metadata({ metadataLabel: 674, value: { msg: lines } });
}

/** The display a CIP-20 message carries, if it is a Gilt one (inverse of `displayPart`). */
export function parseDisplay(msg: readonly string[] | null | undefined): AuctionDisplay | undefined {
  if (!msg || msg.length === 0 || !msg[0].startsWith(DISPLAY_PREFIX)) return undefined;
  const name = msg[0].slice(DISPLAY_PREFIX.length).trim();
  if (name.length === 0) return undefined;
  return msg[1] ? { name, url: msg[1] } : { name };
}

/** Smart-wallet borrower (`borrower = Script(wallet_auth)`). */
export interface SmartWalletAuth {
  kind: "smartWallet";
  /** The wallet UTxO (wallet NFT, at the wallet script); spent and recreated unchanged. */
  walletUtxo: UTxO;
  /** Member key hashes meeting the wallet's M-of-N floor; each must sign. */
  members: string[];
  /** The library smart-wallet script (its hash = the wallet policy). */
  script: PlutusScript;
  /** The wallet's Settings UTxO holding its `WalletConfig` (reference input). */
  settingsUtxo: UTxO;
  /** Delegated spender scripts listed in the wallet datum (each runs as withdraw-0). */
  spenderScripts?: PlutusScript[];
}

/** DAO borrower (`borrower = Script(dao_treasury)`). */
export interface DaoAuth {
  kind: "dao";
  /** The winning proposal UTxO, spent with `EndProposal` (its NFT burnt). */
  proposalRef: UTxO;
  /** The library proposal script (its hash = the proposal policy). */
  proposalScript: PlutusScript;
  /** POSIX ms the proposal may be ended from (end of its tally window). */
  validFrom: number;
  /** For a create: the seed UTxO the vote approved (`action = cbor(seed)`). */
  seed?: UTxO;
  /** When the adapter has `treasury_wallet_policy`, the treasury wallet spend. */
  treasuryWallet?: Omit<SmartWalletAuth, "kind">;
}

export type BorrowerAuth = { kind: "key" } | SmartWalletAuth | DaoAuth;

export interface BuiltResult {
  txHex: string;
  txHash: string;
  built: BuiltTx;
}

// ------------------------------------------------------------- helpers

const UNIT = mConStr0([]);

/** On-chain `bids.outref_compare`: tx id bytes (= lower-case hex order), then index. */
const outRefCompare = (a: OutRef, b: OutRef): number => {
  const x = a.txHash.toLowerCase();
  const y = b.txHash.toLowerCase();
  return x === y ? a.outputIndex - b.outputIndex : x < y ? -1 : 1;
};

const unitOf = (policy: string, name: string) => policy + name;

const inline = (data: Data) => ({ type: "inline" as const, data });

const result = (built: BuiltTx): BuiltResult => ({ txHex: built.tx, txHash: built.txHash, built });

function sameCredential(a: Credential, b: Credential): boolean {
  return a.kind === b.kind && a.hash.toLowerCase() === b.hash.toLowerCase();
}

/** The library wallet `Spend`: the wallet recreated with the same value and datum. */
function walletSpendParts(a: Omit<SmartWalletAuth, "kind">): PartEntry[] {
  const raw = a.walletUtxo.output.plutusData;
  if (!raw) throw new Error("smart wallet UTxO has no inline datum");
  return [
    a.members.map((keyHash) => guard.pubKey({ keyHash })),
    (a.spenderScripts ?? []).map(invokeWithdrawalScript),
    spend.plutus({ utxo: a.walletUtxo, script: a.script, redeemer: { data: walletSpendRedeemer() } }),
    referenceInput({ utxo: a.settingsUtxo }),
    output({
      address: a.walletUtxo.output.address,
      value: valueOf(a.walletUtxo),
      datum: { type: "inline", data: { type: "CBOR", content: raw } },
    }),
  ];
}

export interface AuthParts {
  parts: PartEntry[];
  /** The borrower credential this authorization satisfies. */
  credential: Credential;
  window?: Window;
  /** dao: the effect hash `EndProposal` declares as the winner. */
  effectHash?: string;
}

/**
 * The parts that authorize `auth` as the borrower. `keyHash` is the key of a
 * `key` borrower; `action` is the `GiltAction` a DAO vote approved (unused
 * otherwise).
 */
export function borrowerAuthParts(
  d: GiltDeployment,
  keyHash: string,
  auth: BorrowerAuth,
  action: GiltAction | null,
): AuthParts {
  switch (auth.kind) {
    case "key":
      return { parts: [guard.pubKey({ keyHash })], credential: { kind: "key", hash: keyHash } };
    case "smartWallet": {
      const policy = d.adapters.walletPolicy;
      if (!policy) throw new Error("this deployment has no wallet_auth adapter (adapters.walletPolicy)");
      const adapter = d.scripts.walletAuth(policy);
      const hash = resolveScriptHash(adapter.code, "V3");
      return {
        parts: [
          walletSpendParts(auth),
          withdrawal.plutus({ script: adapter, redeemer: { data: UNIT }, amount: 0n }),
        ],
        credential: { kind: "script", hash },
      };
    }
    case "dao": {
      const policy = d.adapters.proposalPolicy;
      if (!policy) throw new Error("this deployment has no dao_treasury adapter (adapters.proposalPolicy)");
      if (!action) throw new Error("a DAO borrower needs the GiltAction its vote approved");
      if (d.adapters.treasuryWalletPolicy && !auth.treasuryWallet) {
        throw new Error("the dao_treasury adapter requires the treasury wallet spend (treasuryWallet)");
      }
      const adapter = d.scripts.daoTreasury(policy, d.adapters.treasuryWalletPolicy);
      const hash = resolveScriptHash(adapter.code, "V3");
      const effect = giltActionEffect(hash, action);
      const proposalPolicy = resolveScriptHash(auth.proposalScript.code, auth.proposalScript.version);
      const nft = auth.proposalRef.output.amount.find((a) => a.unit.startsWith(proposalPolicy));
      if (!nft) throw new Error("the proposal UTxO holds no proposal NFT");
      const nftName = nft.unit.slice(proposalPolicy.length);
      return {
        parts: [
          // Library EndProposal (dao/proposal endProposalParts), with the
          // native effect script in place of its Plutus winner effect.
          spend.plutus({
            utxo: auth.proposalRef,
            script: auth.proposalScript,
            redeemer: { data: endProposalRedeemer(effect.hash) },
          }),
          mint.plutus({
            script: auth.proposalScript,
            redeemer: { data: burnProposalRedeemer() },
            assets: { [nftName]: -1n },
          }),
          withdrawal.native({ script: effect.script, amount: 0n }),
          withdrawal.plutus({ script: adapter, redeemer: { data: giltActionToData(action) }, amount: 0n }),
          auth.treasuryWallet && walletSpendParts(auth.treasuryWallet),
        ],
        credential: { kind: "script", hash },
        window: { atOrAfter: auth.validFrom },
        effectHash: effect.hash,
      };
    }
  }
}

/** The lovelace an Auction UTxO holds for life: min-ADA of its largest datum (full histogram). */
async function auctionLovelace(env: ChainEnv, address: string, value: Record<string, bigint>, datum: AuctionDatum) {
  const t = datum.terms;
  const histogram: [number, number][] = [];
  for (let r = 0; r <= t.maxRateBps; r += t.tickBps) histogram.push([r, 0xffff_ffff]);
  const worst = output({
    address,
    value,
    datum: inline(auctionDatumToData({ ...datum, phase: { kind: "Revealing", histogram } })),
  });
  return minCoin(worst, await protocolParams(env)) + 500_000n;
}

// -------------------------------------------------------- CreateAuction

export async function createAuction(
  d: GiltDeployment,
  w: Wallet,
  terms: TermsInput,
  borrowerAuth: BorrowerAuth,
  env?: ChainEnv,
): Promise<BuiltResult & { loanId: string; seed: OutRef }> {
  const e = chainEnv(env);
  const { utxo: settingsUtxo, params: s } = await readSettings(d, e);
  if (s.paused) throw new Error("the protocol is paused: CreateAuction is blocked");
  if (terms.revealDeadline < terms.commitDeadline + s.minRevealMs) throw new Error("reveal window shorter than min_reveal_ms");
  if (terms.maxRateBps % s.tickBps !== 0 || terms.maxRateBps / s.tickBps > s.maxTicks) {
    throw new Error("max_rate_bps must be a multiple of the tick within max_ticks");
  }
  if (s.requireAttestation && !(terms.attestation && terms.attestationUtxo)) {
    throw new Error("Settings require an attestation asset (terms.attestation + attestationUtxo)");
  }

  let seed: UTxO;
  if (borrowerAuth.kind === "dao") {
    if (!borrowerAuth.seed) throw new Error("a DAO create needs the seed UTxO the vote approved");
    seed = borrowerAuth.seed;
  } else {
    const pure = (await w.wallet.getUtxos()).filter((u) => u.output.amount.every((a) => a.unit === "lovelace"));
    pure.sort((a, b) => (lovelaceOf(b) > lovelaceOf(a) ? 1 : -1));
    if (!pure[0]) throw new Error("the payer has no pure-ADA UTxO to use as the seed");
    seed = pure[0];
  }
  const id = loanIdOf(seed.input);
  const action: GiltAction = { loanId: null, action: serializeData(outRefToData(seed.input)) };
  const auth = borrowerAuthParts(d, w.keyHash, borrowerAuth, action);
  if (s.requireAttestation && terms.attestation) {
    // Spec §4.2a: the token must be the Settings attestor's, issued to this borrower.
    if (!s.attestor) throw new Error("Settings require an attestation but name no attestor");
    const want = attestationUnit(s.attestor, auth.credential);
    if ((terms.attestation.policy + terms.attestation.name).toLowerCase() !== want) {
      throw new Error(`the attestation asset must be ${want} (Settings attestor policy ++ borrower credential hash)`);
    }
  }

  const h = d.scripts.hashes.auction;
  const t: Terms = {
    borrower: auth.credential,
    payout: terms.payout ?? w.address,
    lot: terms.lot,
    targetLots: terms.targetLots,
    minFillLots: terms.minFillLots,
    maxRateBps: terms.maxRateBps,
    tickBps: s.tickBps,
    intervalMs: terms.intervalMs,
    periods: terms.periods,
    graceMs: terms.graceMs,
    fundingWindowMs: terms.fundingWindowMs,
    commitDeadline: terms.commitDeadline,
    revealDeadline: terms.revealDeadline,
    collateral: terms.collateral,
    attestation: terms.attestation ?? null,
    feeBps: s.feeBps,
    feeAddress: s.feeAddress,
    penaltyBps: s.penaltyBps,
    sweepDelayMs: s.sweepDelayMs,
  };
  const datum: AuctionDatum = { loanId: id, terms: t, phase: { kind: "Bidding" } };
  const address = scriptAddress(h, e.networkId);
  const assets = {
    [h + auctionName(id)]: 1n,
    [unitOf(t.collateral.policy, t.collateral.name)]: t.collateral.quantity,
  };
  const lovelace = await auctionLovelace(e, address, assets, datum);

  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: settingsUtxo }),
    spend.pubKey({ utxo: seed }),
    terms.attestationUtxo && spend.pubKey({ utxo: terms.attestationUtxo }),
    mint.plutus({
      script: scriptOf(d, "auction"),
      redeemer: { data: auctionActionToData({ kind: "CreateAuction", seed: seed.input }) },
      assets: { [auctionName(id)]: 1n },
    }),
    output({ label: "auction", address, value: { ...assets, lovelace }, datum: inline(auctionDatumToData(datum)) }),
    auth.parts,
    terms.display && displayPart(terms.display),
    await validityPart(e, mergeWindows({ atOrBefore: t.commitDeadline - s.minCommitMs }, auth.window)),
  ];
  const built = await buildTx(e, w, parts);
  return { ...result(built), loanId: id, seed: seed.input };
}

// -------------------------------------------------------- CancelAuction

function checkBorrower(datum: AuctionDatum, auth: AuthParts): void {
  if (!sameCredential(datum.terms.borrower, auth.credential)) {
    throw new Error(
      `borrower is ${datum.terms.borrower.kind}:${datum.terms.borrower.hash}, ` +
        `the authorization gives ${auth.credential.kind}:${auth.credential.hash}`,
    );
  }
}

/** The single collateral payout to `payout`, tagged with the auction input. */
function collateralPayout(t: Terms, source: OutRef): PartEntry {
  return output({
    label: "payout",
    address: t.payout,
    value: { [unitOf(t.collateral.policy, t.collateral.name)]: t.collateral.quantity },
    datum: inline(payoutTagToData({ source })),
  });
}

/** Auction continuation: same address and lovelace, the NFT only, datum `phase`. */
function loanState(d: GiltDeployment, auction: UTxO, datum: AuctionDatum, phase: Phase, extra: Record<string, bigint> = {}) {
  return output({
    label: "auction",
    address: auction.output.address,
    value: { lovelace: lovelaceOf(auction), [d.scripts.hashes.auction + auctionName(datum.loanId)]: 1n, ...extra },
    datum: inline(auctionDatumToData({ ...datum, phase })),
  });
}

export async function cancelAuction(
  d: GiltDeployment,
  w: Wallet,
  loanId: string,
  borrowerAuth: BorrowerAuth,
  env?: ChainEnv,
): Promise<BuiltResult> {
  const e = chainEnv(env);
  const { utxo: auction, datum } = await readAuction(d, e, loanId);
  if (datum.phase.kind !== "Bidding") throw new Error(`auction ${loanId} is ${datum.phase.kind}, not Bidding`);
  const redeemer = auctionActionToData({ kind: "CancelAuction" });
  const action: GiltAction = { loanId, action: auctionName(loanId) + serializeData(redeemer) };
  const keyHash = datum.terms.borrower.kind === "key" ? datum.terms.borrower.hash : w.keyHash;
  const auth = borrowerAuthParts(d, keyHash, borrowerAuth, action);
  checkBorrower(datum, auth);
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    spend.plutus({ utxo: auction, script: scriptOf(d, "auction"), redeemer: { data: redeemer } }),
    loanState(d, auction, datum, { kind: "Cancelled" }),
    collateralPayout(datum.terms, auction.input),
    auth.parts,
    await validityPart(e, mergeWindows({ before: datum.terms.commitDeadline }, auth.window)),
  ];
  return result(await buildTx(e, w, parts));
}

// --------------------------------------------------------------- Commit

/** Lovelace each Bid UTxO holds: the lot plus 2 ADA (the validator admits lot..lot+5 ADA). */
export const BID_EXTRA_LOVELACE = 2_000_000n;

export async function commitBids(
  d: GiltDeployment,
  w: Wallet,
  loanId: string,
  bids: { rateBps: number; salt: string }[],
  env?: ChainEnv,
): Promise<BuiltResult & { outRefs: OutRef[] }> {
  const e = chainEnv(env);
  if (bids.length === 0) throw new Error("commitBids: no bids");
  const [{ utxo: auction, datum }, { utxo: settingsUtxo, params: s }] = await Promise.all([
    readAuction(d, e, loanId),
    readSettings(d, e),
  ]);
  if (s.paused) throw new Error("the protocol is paused: bid commits are blocked");
  if (datum.phase.kind !== "Bidding") throw new Error(`auction ${loanId} is ${datum.phase.kind}, not Bidding`);
  const t = datum.terms;
  const owner: Credential = { kind: "key", hash: w.keyHash };
  const h = d.scripts.hashes.bid;
  const address = scriptAddress(h, e.networkId);
  const outs = bids.map((b, i) => {
    if (!/^[0-9a-fA-F]{64}$/.test(b.salt)) throw new Error(`bid ${i}: salt must be exactly 32 bytes (64 hex chars)`);
    if (b.rateBps < 0 || b.rateBps > t.maxRateBps || b.rateBps % t.tickBps !== 0) {
      throw new Error(`rate ${b.rateBps} is not a tick multiple within 0..${t.maxRateBps}`);
    }
    const c = commitment({ loanId, rateBps: b.rateBps, salt: b.salt, owner });
    return output({
      label: `bid-${i}`,
      address,
      value: { lovelace: t.lot + BID_EXTRA_LOVELACE, [h + bidName(loanId)]: 1n },
      datum: inline(bidDatumToData({ loanId, owner, refund: w.address, state: { kind: "Sealed", commitment: c } })),
    });
  });
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: settingsUtxo }),
    referenceInput({ utxo: auction }),
    mint.plutus({
      script: scriptOf(d, "bid"),
      redeemer: { data: bidMintToData("MintBid") },
      assets: { [bidName(loanId)]: BigInt(bids.length) },
    }),
    outs,
    await validityPart(e, { atOrBefore: t.commitDeadline }),
  ];
  const built = await buildTx(e, w, parts);
  return { ...result(built), outRefs: outRefsLabelled(built, "bid-") };
}

// ------------------------------------------------- Reveal + RecordReveal

async function revealOnce(
  d: GiltDeployment,
  w: Wallet,
  loanId: string,
  bids: { outRef: OneShot; rateBps: number; salt: string }[],
  e: ChainEnv,
): Promise<BuiltResult> {
  const { utxo: auction, datum } = await readAuction(d, e, loanId);
  let hist: [number, number][];
  if (datum.phase.kind === "Bidding") hist = [];
  else if (datum.phase.kind === "Revealing") hist = datum.phase.histogram;
  else throw new Error(`auction ${loanId} is ${datum.phase.kind}: reveals are closed`);
  const t = datum.terms;

  const sorted = [...bids].sort((a, b) => outRefCompare(a.outRef, b.outRef));
  const signers = new Set<string>();
  const bidParts: PartEntry[] = [];
  for (const b of sorted) {
    const u = await readUtxo(e, b.outRef);
    if (!u.output.plutusData) throw new Error(`bid ${b.outRef.txHash}#${b.outRef.outputIndex} has no datum`);
    const bd = parseBidDatum(u.output.plutusData, e.networkId);
    if (bd.loanId !== loanId) throw new Error(`bid ${b.outRef.txHash}#${b.outRef.outputIndex} is for loan ${bd.loanId}`);
    if (bd.state.kind !== "Sealed") throw new Error(`bid ${b.outRef.txHash}#${b.outRef.outputIndex} is already revealed`);
    if (commitment({ loanId, rateBps: b.rateBps, salt: b.salt, owner: bd.owner }) !== bd.state.commitment) {
      throw new Error(`rate/salt do not open the commitment of ${b.outRef.txHash}#${b.outRef.outputIndex}`);
    }
    if (b.rateBps > t.maxRateBps || b.rateBps % t.tickBps !== 0) throw new Error(`rate ${b.rateBps} not admissible`);
    if (bd.owner.kind !== "key") {
      // TODO(Task 12): script-owned bids need their authorizer (withdraw-0) here.
      throw new Error("revealBids: script-owned bids are not supported yet");
    }
    signers.add(bd.owner.hash);
    const r = record(hist, b.rateBps);
    hist = r.histogram;
    bidParts.push(
      spend.plutus({
        utxo: u,
        script: scriptOf(d, "bid"),
        redeemer: { data: bidActionToData({ kind: "Reveal", rateBps: b.rateBps, salt: b.salt }) },
      }),
      output({
        address: u.output.address,
        value: valueOf(u),
        datum: inline(bidDatumToData({ ...bd, state: { kind: "Revealed", rateBps: b.rateBps, seq: r.seq } })),
      }),
    );
  }
  const collateral = unitOf(t.collateral.policy, t.collateral.name);
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    spend.plutus({
      utxo: auction,
      script: scriptOf(d, "auction"),
      redeemer: { data: auctionActionToData({ kind: "RecordReveal" }) },
    }),
    loanState(d, auction, datum, { kind: "Revealing", histogram: hist }, { [collateral]: t.collateral.quantity }),
    bidParts,
    [...signers].map((keyHash) => guard.pubKey({ keyHash })),
    await validityPart(e, { after: t.commitDeadline, atOrBefore: t.revealDeadline }),
  ];
  return result(await buildTx(e, w, parts));
}

/**
 * Reveal a batch of Sealed bids of one loan and record them on the auction.
 * Bids are processed in outref order (tx id bytes, then index), exactly as
 * the validators replay `record`, so each continuation's `seq` matches. Each
 * key owner is a required signer. With `env.submit` (sign + submit) the
 * transaction is submitted, and rebuilt and submitted once more if the node
 * answers `BadInputsUTxO` (another reveal moved the auction first).
 */
export async function revealBids(
  d: GiltDeployment,
  w: Wallet,
  loanId: string,
  bids: { outRef: OneShot; rateBps: number; salt: string }[],
  env?: ChainEnv,
): Promise<BuiltResult & { submitted?: string }> {
  const e = chainEnv(env);
  if (bids.length === 0) throw new Error("revealBids: no bids");
  let r = await revealOnce(d, w, loanId, bids, e);
  if (!e.submit) return r;
  try {
    return { ...r, submitted: await e.submit(r.txHex) };
  } catch (err) {
    if (!/BadInputsUTxO/.test(err instanceof Error ? err.message : String(err))) throw err;
    r = await revealOnce(d, w, loanId, bids, e);
    return { ...r, submitted: await e.submit(r.txHex) };
  }
}

// ---------------------------------------------------------------- Close

/** Head-room above the worst-case min-ADA of the vault and collateral UTxOs. */
const STATE_MARGIN_LOVELACE = 100_000n;

export async function closeAuction(
  d: GiltDeployment,
  w: Wallet,
  loanId: string,
  env?: ChainEnv,
): Promise<BuiltResult & { clearing: Clearing }> {
  const e = chainEnv(env);
  const { utxo: auction, datum } = await readAuction(d, e, loanId);
  let hist: [number, number][];
  if (datum.phase.kind === "Bidding") hist = [];
  else if (datum.phase.kind === "Revealing") hist = datum.phase.histogram;
  else throw new Error(`auction ${loanId} is already ${datum.phase.kind}`);
  const t = datum.terms;
  const clearing = clear(hist, t.targetLots, t.minFillLots);
  const h = d.scripts.hashes;
  const closeRedeemer = auctionActionToData({ kind: "Close" });

  let effect: PartEntry[];
  if (clearing.kind === "fail") {
    effect = [loanState(d, auction, datum, { kind: "Failed" }), collateralPayout(t, auction.input)];
  } else {
    const settled: Phase = {
      kind: "Settled",
      rateBps: clearing.rateBps,
      accepted: clearing.accepted,
      takeAtRate: clearing.takeAtRate,
      coupon: coupon(t.lot, clearing.rateBps, BigInt(t.intervalMs)),
      loanStart: t.revealDeadline + t.fundingWindowMs,
    };
    // The vault and collateral UTxOs keep their lovelace for life (every
    // continuation is exact), while their datums grow (`paid`, `Defaulted
    // { live, defaulted_at }`): fund them at Close for the largest datum.
    const vaultAddr = scriptAddress(h.vault, e.networkId);
    const collAddr = scriptAddress(h.collateral, e.networkId);
    const vaultValue = { [h.auction + vaultName(loanId)]: 1n };
    const collValue = {
      [h.auction + collateralName(loanId)]: 1n,
      [unitOf(t.collateral.policy, t.collateral.name)]: t.collateral.quantity,
    };
    const params = await protocolParams(e);
    const BIG = 2n ** 63n;
    const vaultLovelace =
      minCoin(output({ address: vaultAddr, value: vaultValue, datum: inline(vaultDatumToData({ loanId, paid: BIG })) }), params) +
      STATE_MARGIN_LOVELACE;
    const collLovelace =
      minCoin(
        output({
          address: collAddr,
          value: collValue,
          datum: inline(
            collateralDatumToData({ loanId, phase: { kind: "Defaulted", live: 0xffff_ffff, defaultedAt: Number.MAX_SAFE_INTEGER } }),
          ),
        }),
        params,
      ) + STATE_MARGIN_LOVELACE;
    effect = [
      loanState(d, auction, datum, settled),
      mint.plutus({
        script: scriptOf(d, "auction"),
        redeemer: { data: closeRedeemer },
        assets: { [vaultName(loanId)]: 1n, [collateralName(loanId)]: 1n },
      }),
      output({
        label: "vault",
        address: vaultAddr,
        value: { ...vaultValue, lovelace: vaultLovelace },
        datum: inline(vaultDatumToData({ loanId, paid: 0n })),
      }),
      output({
        label: "collateral",
        address: collAddr,
        value: { ...collValue, lovelace: collLovelace },
        datum: inline(collateralDatumToData({ loanId, phase: { kind: "Locked", funded: 0 } })),
      }),
    ];
  }
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    spend.plutus({ utxo: auction, script: scriptOf(d, "auction"), redeemer: { data: closeRedeemer } }),
    effect,
    await validityPart(e, { after: t.revealDeadline }),
  ];
  return { ...result(await buildTx(e, w, parts)), clearing };
}
