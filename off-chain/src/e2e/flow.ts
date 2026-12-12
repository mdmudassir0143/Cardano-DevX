// Shared auction flows for the e2e scenarios: create a loan with the
// scenario terms, commit sealed bids (keeping the salts), reveal, close and
// fund through the keeper crank.

import { randomBytes } from "node:crypto";

import { type BorrowerAuth, closeAuction, commitBids, createAuction, revealBids, type TermsInput } from "../gilt/auction.js";
import { type BidDatum, parseBidDatum, parseCertificateDatum } from "../gilt/datum.js";
import { certAddress } from "../gilt/loan.js";
import { crank, type CrankResult } from "../gilt/keeper.js";
import type { Clearing } from "../gilt/math.js";
import { bidName } from "../gilt/names.js";
import { readAuction, scriptAddress } from "../gilt/tx.js";
import { type Devnet, type E2EWallet, LOT, mintTestToken, now, send, submit, T, utxosAt, waitUntil } from "./harness.js";

export interface Loan {
  loanId: string;
  commitDeadline: number;
  revealDeadline: number;
  loanStart: number;
  collateralUnit: string;
  terms: TermsInput;
}

export interface SealedBid {
  owner: E2EWallet;
  outRef: { txHash: string; outputIndex: number };
  rateBps: number;
  salt: string;
}

/** Create a loan with the scenario terms (lot 100 ADA, target 4, min fill 2, max 2000 bps). */
export async function createLoan(
  dv: Devnet,
  borrower: E2EWallet,
  opts: {
    auth?: BorrowerAuth;
    signers?: E2EWallet[];
    payer?: E2EWallet;
    collateralQty?: bigint;
    collateralName?: string;
    /** An existing collateral unit the payer holds (skips the test mint). */
    collateralUnit?: string;
    over?: Partial<TermsInput>;
    /** Earliest commit deadline (e.g. a DAO tally that ends later). */
    startAt?: number;
    /** Commit window length (default T.commit). */
    commitMs?: number;
  } = {},
): Promise<Loan> {
  const payer = opts.payer ?? borrower;
  const qty = opts.collateralQty ?? 1_000n;
  const name = opts.collateralName ?? `COLL${Math.floor(Math.random() * 1e6)}`;
  const unit = opts.collateralUnit ?? (await mintTestToken(payer, name, qty, dv.env));
  const start = Math.max(await now(), opts.startAt ?? 0);
  const commitDeadline = start + (opts.commitMs ?? T.commit);
  const revealDeadline = commitDeadline + T.reveal;
  const terms: TermsInput = {
    payout: borrower.address,
    lot: LOT,
    targetLots: 4,
    minFillLots: 2,
    maxRateBps: 2000,
    intervalMs: T.interval,
    periods: T.periods,
    graceMs: T.grace,
    fundingWindowMs: T.funding,
    commitDeadline,
    revealDeadline,
    collateral: { policy: unit.slice(0, 56), name: unit.slice(56), quantity: qty },
    ...opts.over,
  };
  const { r } = await send(
    () => createAuction(dv.d, payer, terms, opts.auth ?? { kind: "key" }, dv.env),
    payer,
    ...(opts.signers ?? (opts.auth && opts.auth.kind !== "key" ? [] : payer === borrower ? [] : [borrower])),
  );
  const loanId = (r as Awaited<ReturnType<typeof createAuction>>).loanId;
  return {
    loanId,
    commitDeadline: terms.commitDeadline,
    revealDeadline: terms.revealDeadline,
    loanStart: terms.revealDeadline + terms.fundingWindowMs,
    collateralUnit: unit,
    terms,
  };
}

export const salt = () => randomBytes(32).toString("hex");

/** Commit one sealed bid per rate from `w` in one transaction. */
export async function commit(dv: Devnet, w: E2EWallet, loan: Loan, rates: number[]): Promise<SealedBid[]> {
  const bids = rates.map((rateBps) => ({ rateBps, salt: salt() }));
  const { r } = await send(() => commitBids(dv.d, w, loan.loanId, bids, dv.env), w);
  const outRefs = (r as Awaited<ReturnType<typeof commitBids>>).outRefs;
  return bids.map((b, i) => ({ owner: w, outRef: outRefs[i], ...b }));
}

/** Reveal `bids` (one owner) in one transaction; retries on auction contention. */
export async function reveal(dv: Devnet, bids: SealedBid[]): Promise<string> {
  const w = bids[0].owner;
  const { hash } = await send(() => revealBids(dv.d, w, loan(bids), bids, { ...dv.env, submit: undefined }), w);
  return hash;
}
const loan = (bids: SealedBid[]) => bidLoan.get(bids[0]) ?? "";
const bidLoan = new WeakMap<SealedBid, string>();

/** Tag bids with their loan (so `reveal` knows it). */
export function forLoan(loanId: string, bids: SealedBid[]): SealedBid[] {
  for (const b of bids) bidLoan.set(b, loanId);
  return bids;
}

/** Close after the reveal deadline (keeper). */
export async function close(dv: Devnet, keeper: E2EWallet, l: Loan): Promise<Clearing> {
  await waitUntil(l.revealDeadline);
  const { r } = await send(() => closeAuction(dv.d, keeper, l.loanId, dv.env), keeper);
  return (r as Awaited<ReturnType<typeof closeAuction>>).clearing;
}

/** One keeper crank pass, each transaction submitted and awaited. */
export async function crankPass(dv: Devnet, keeper: E2EWallet, l: Loan): Promise<CrankResult> {
  return crank(dv.d, keeper, dv.env, { submit: (r) => submit(r, keeper), loanIds: [l.loanId] });
}

/** Crank until nothing is left to do for funding (at most `passes`). */
export async function crankUntilIdle(dv: Devnet, keeper: E2EWallet, l: Loan, passes = 5): Promise<CrankResult[]> {
  const out: CrankResult[] = [];
  for (let i = 0; i < passes; i++) {
    const r = await crankPass(dv, keeper, l);
    out.push(r);
    if (r.errors.length > 0) throw new Error(`crank errors: ${r.errors.join("; ")}`);
    if (r.txs.length === 0) break;
  }
  return out;
}

/** Bids of `loanId` currently at the bid script. */
export async function bidsOf(dv: Devnet, loanId: string): Promise<{ ref: { txHash: string; outputIndex: number }; datum: BidDatum }[]> {
  const h = dv.d.scripts.hashes.bid;
  const us = await utxosAt(scriptAddress(h, 0));
  return us
    .filter((u) => u.output.amount.some((a) => a.unit === h + bidName(loanId)))
    .map((u) => ({ ref: u.input, datum: parseBidDatum(u.output.plutusData!, 0) }));
}

export async function phaseOf(dv: Devnet, loanId: string) {
  return (await readAuction(dv.d, dv.env, loanId)).datum.phase;
}

/** Commit, wait for the commit deadline and reveal each group (in order). */
export async function commitAndReveal(dv: Devnet, l: Loan, groups: [E2EWallet, number[]][]): Promise<SealedBid[][]> {
  const sealed = await Promise.all(groups.map(([w, rates]) => commit(dv, w, l, rates).then((b) => forLoan(l.loanId, b))));
  await waitUntil(l.commitDeadline);
  for (const bids of sealed) await reveal(dv, bids);
  return sealed;
}

/** A certificate of `loanId` held by `w`. */
export interface Cert {
  ref: { txHash: string; outputIndex: number };
  step: number;
}

/** Certificates of `loanId` held by `w` (at the PLB staked to `w`'s key). */
export async function certsOf(dv: Devnet, w: E2EWallet, loanId: string): Promise<Cert[]> {
  const cip = dv.d.scripts.hashes.cipPolicy;
  const us = await utxosAt(certAddress(dv.d, { kind: "key", hash: w.keyHash }, 0));
  return us
    .filter((u) => u.output.plutusData && parseCertificateDatum(u.output.plutusData).loanId === loanId)
    .flatMap((u) => {
      const a = u.output.amount.find((x) => x.unit.startsWith(cip));
      return a ? [{ ref: u.input, step: parseInt(a.unit.slice(cip.length), 16) }] : [];
    })
    .sort((a, b) => (a.ref.txHash + a.ref.outputIndex < b.ref.txHash + b.ref.outputIndex ? -1 : 1));
}

/**
 * A Settled and funded loan: `groups` commit and reveal, the keeper closes
 * and cranks until every winner is funded and every loser refunded.
 */
export async function fundedLoan(
  dv: Devnet,
  borrower: E2EWallet,
  keeper: E2EWallet,
  groups: [E2EWallet, number[]][],
  opts: Parameters<typeof createLoan>[2] = {},
): Promise<Loan & { clearing: Clearing; funded: number }> {
  const l = await createLoan(dv, borrower, opts);
  await commitAndReveal(dv, l, groups);
  const clearing = await close(dv, keeper, l);
  const passes = await crankUntilIdle(dv, keeper, l);
  return { ...l, clearing, funded: passes.flatMap((p) => p.funded).length };
}

/** Coupon UTxOs of `loanId` in `w`'s wallet. */
export async function couponsOf(dv: Devnet, w: E2EWallet, loanId: string) {
  const prefix = dv.d.scripts.hashes.couponPolicy + loanId.slice(0, 32);
  return (await w.wallet.getUtxos()).filter((u) => u.output.amount.some((a) => a.unit.startsWith(prefix)));
}
