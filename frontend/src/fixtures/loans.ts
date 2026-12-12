// The ten fixture loans: one per auction phase (bidding, revealing, cleared,
// failed, cancelled) and per loan status (on schedule, late, defaulted, repaid,
// released). Realistic sizes: lots of ₳ 50,000 to ₳ 250,000, rates 6 to 12%.

import type { AuctionDatum, BidView, CertView, CollateralDatum, GiltVaultDatum, LoanEvent, LoanEventKind, Terms } from "gilt-off-chain/browser";
import type { UTxO } from "@meshsdk/core";
import { couponFor, DAY, fakeHex, HOUR, TIP_TIME, settledPhase, revealingHistogram, type Histogram } from "./phases";

export type FixtureName = "bidding" | "revealing" | "cleared" | "failed" | "cancelled" | "onSchedule" | "late" | "defaulted" | "repaid" | "released";

export interface FixtureLoan {
  name: FixtureName;
  loanId: string;
  display: { name: string; url?: string };
  auction: { utxo: UTxO; datum: AuctionDatum };
  vault?: { utxo: UTxO; datum: GiltVaultDatum };
  collateral?: { utxo: UTxO; datum: CollateralDatum };
  bids: BidView[];
  certs: CertView[];
  activity: LoanEvent[];
  /** Total lots funded (certificates minted) once funding ran. */
  funded: number;
}

const ADDR = (seed: string) => `addr_test1${fakeHex(seed, 52)}`;
const key = (seed: string) => ({ kind: "key" as const, hash: fakeHex(seed, 56) });

function utxo(seed: string, address: string, lovelace: bigint): UTxO {
  return {
    input: { txHash: fakeHex(`tx-${seed}`, 64), outputIndex: 0 },
    output: { address, amount: [{ unit: "lovelace", quantity: lovelace.toString() }] },
  };
}

const COLLATERAL_POLICY = fakeHex("collateral-policy", 56);

interface Spec {
  name: FixtureName;
  title: string;
  url?: string;
  lotAda: bigint;
  targetLots: number;
  minFillLots: number;
  maxRateBps: number;
  /** Offsets of the two deadlines from the tip, in ms (negative: already past). */
  commitIn: number;
  revealIn: number;
  phase: "Bidding" | "Revealing" | "Cancelled" | "Failed" | "Settled";
  histogram?: Histogram;
  clearing?: { rateBps: number; accepted: number; takeAtRate: number };
  /** When the loan started, as a negative offset from the tip. */
  startedAgo?: number;
  funded?: number;
  periodsPaid?: number | "all";
  collateral?: "Locked" | "Defaulted" | "Released";
  bids: { rateBps: number; revealed: boolean }[];
}

const INTERVAL = 30 * DAY;
const PERIODS = 6;

const SPECS: Spec[] = [
  { name: "bidding", title: "Harbour DAO treasury", url: "https://harbour.example/treasury", lotAda: 100_000n, targetLots: 4, minFillLots: 2, maxRateBps: 1200, commitIn: 2 * DAY + 3 * HOUR, revealIn: 3 * DAY + 3 * HOUR, phase: "Bidding", bids: [ { rateBps: 700, revealed: false }, { rateBps: 800, revealed: false }, { rateBps: 725, revealed: false }, { rateBps: 900, revealed: false }, { rateBps: 650, revealed: false } ] },
  { name: "revealing", title: "Linden Guild grants pool", lotAda: 250_000n, targetLots: 5, minFillLots: 3, maxRateBps: 1000, commitIn: -DAY, revealIn: 19 * HOUR + 24 * 60_000, phase: "Revealing", histogram: revealingHistogram, bids: [ { rateBps: 650, revealed: true }, { rateBps: 700, revealed: true }, { rateBps: 700, revealed: true }, { rateBps: 725, revealed: true }, { rateBps: 800, revealed: true }, { rateBps: 800, revealed: true }, { rateBps: 850, revealed: true }, { rateBps: 760, revealed: false } ] },
  { name: "cleared", title: "Quay Collective", lotAda: 100_000n, targetLots: 4, minFillLots: 2, maxRateBps: 1200, commitIn: -4 * DAY, revealIn: -3 * DAY, phase: "Settled", clearing: { rateBps: 725, accepted: 4, takeAtRate: 1 }, histogram: revealingHistogram, startedAgo: 3 * DAY, funded: 2, collateral: "Locked", bids: [ { rateBps: 650, revealed: true }, { rateBps: 700, revealed: true }, { rateBps: 700, revealed: true }, { rateBps: 725, revealed: true }, { rateBps: 800, revealed: true } ] },
  { name: "failed", title: "Meridian Grants", lotAda: 150_000n, targetLots: 4, minFillLots: 3, maxRateBps: 800, commitIn: -5 * DAY, revealIn: -4 * DAY, phase: "Failed", bids: [ { rateBps: 790, revealed: true }, { rateBps: 800, revealed: true } ] },
  { name: "cancelled", title: "Copperfield Fund", lotAda: 50_000n, targetLots: 6, minFillLots: 3, maxRateBps: 1100, commitIn: 5 * DAY, revealIn: 6 * DAY, phase: "Cancelled", bids: [] },
  { name: "onSchedule", title: "Alder Street treasury", lotAda: 100_000n, targetLots: 4, minFillLots: 2, maxRateBps: 1200, commitIn: -49 * DAY, revealIn: -48 * DAY, phase: "Settled", clearing: { rateBps: 800, accepted: 4, takeAtRate: 2 }, histogram: revealingHistogram, startedAgo: 45 * DAY, funded: 4, periodsPaid: 1, collateral: "Locked", bids: [ { rateBps: 700, revealed: true }, { rateBps: 800, revealed: true }, { rateBps: 800, revealed: true }, { rateBps: 760, revealed: true } ] },
  { name: "late", title: "Osier Works", lotAda: 120_000n, targetLots: 3, minFillLots: 2, maxRateBps: 1200, commitIn: -73 * DAY, revealIn: -72 * DAY, phase: "Settled", clearing: { rateBps: 950, accepted: 3, takeAtRate: 1 }, histogram: revealingHistogram, startedAgo: 61 * DAY + 12 * HOUR, funded: 3, periodsPaid: 1, collateral: "Locked", bids: [ { rateBps: 900, revealed: true }, { rateBps: 950, revealed: true }, { rateBps: 950, revealed: true } ] },
  { name: "defaulted", title: "Tamsin Labs", lotAda: 80_000n, targetLots: 4, minFillLots: 2, maxRateBps: 1200, commitIn: -133 * DAY, revealIn: -132 * DAY, phase: "Settled", clearing: { rateBps: 1100, accepted: 4, takeAtRate: 2 }, histogram: revealingHistogram, startedAgo: 130 * DAY, funded: 4, periodsPaid: 1, collateral: "Defaulted", bids: [ { rateBps: 1000, revealed: true }, { rateBps: 1100, revealed: true }, { rateBps: 1100, revealed: true }, { rateBps: 1050, revealed: true } ] },
  { name: "repaid", title: "Fennel Commons", lotAda: 200_000n, targetLots: 3, minFillLots: 2, maxRateBps: 1000, commitIn: -184 * DAY, revealIn: -183 * DAY, phase: "Settled", clearing: { rateBps: 600, accepted: 3, takeAtRate: 1 }, histogram: revealingHistogram, startedAgo: 182 * DAY, funded: 3, periodsPaid: "all", collateral: "Locked", bids: [ { rateBps: 550, revealed: true }, { rateBps: 600, revealed: true }, { rateBps: 600, revealed: true } ] },
  { name: "released", title: "Rookery Fund", lotAda: 60_000n, targetLots: 5, minFillLots: 3, maxRateBps: 1200, commitIn: -214 * DAY, revealIn: -213 * DAY, phase: "Settled", clearing: { rateBps: 850, accepted: 5, takeAtRate: 3 }, histogram: revealingHistogram, startedAgo: 211 * DAY, funded: 5, periodsPaid: "all", collateral: "Released", bids: [ { rateBps: 800, revealed: true }, { rateBps: 850, revealed: true }, { rateBps: 850, revealed: true }, { rateBps: 850, revealed: true }, { rateBps: 820, revealed: true } ] },
];

function buildLoan(s: Spec, index: number): FixtureLoan {
  const loanId = fakeHex(`loan-${s.name}`, 64);
  const lot = s.lotAda * 1_000_000n;
  const borrower = key(`borrower-${s.name}`);
  const terms: Terms = {
    borrower,
    payout: ADDR(`payout-${s.name}`),
    lot,
    targetLots: s.targetLots,
    minFillLots: s.minFillLots,
    maxRateBps: s.maxRateBps,
    tickBps: 5,
    intervalMs: INTERVAL,
    periods: PERIODS,
    graceMs: 3 * DAY,
    fundingWindowMs: 2 * DAY,
    commitDeadline: TIP_TIME + s.commitIn,
    revealDeadline: TIP_TIME + s.revealIn,
    collateral: { policy: COLLATERAL_POLICY, name: fakeHex("collateral-name", 8), quantity: BigInt(s.targetLots) * 1_000_000n * 40n },
    attestation: null,
    feeBps: 50,
    feeAddress: ADDR("fee"),
    penaltyBps: 500,
    sweepDelayMs: 30 * DAY,
  };
  const loanStart = s.startedAgo !== undefined ? TIP_TIME - s.startedAgo : 0;
  const phase: AuctionDatum["phase"] =
    s.phase === "Revealing" ? { kind: "Revealing", histogram: s.histogram! } : s.phase === "Settled" ? settledPhase(s.clearing!.rateBps, s.clearing!.accepted, s.clearing!.takeAtRate, couponFor(lot, s.clearing!.rateBps), loanStart) : { kind: s.phase };
  const auctionAddr = ADDR("auction-script");
  const auction = { utxo: utxo(`auction-${s.name}`, auctionAddr, 5_000_000n), datum: { loanId, terms, phase } as AuctionDatum };

  const funded = s.funded ?? 0;
  const coupon = s.clearing ? couponFor(lot, s.clearing.rateBps) : 0n;
  const principal = lot * BigInt(funded);
  let vault: FixtureLoan["vault"];
  if (s.periodsPaid !== undefined) {
    const paid = s.periodsPaid === "all" ? principal + coupon * BigInt(funded) * BigInt(PERIODS) : coupon * BigInt(funded) * BigInt(s.periodsPaid);
    vault = { utxo: utxo(`vault-${s.name}`, ADDR("vault-script"), paid + 2_000_000n), datum: { loanId, paid } };
  }
  let collateral: FixtureLoan["collateral"];
  if (s.collateral) {
    const cphase: CollateralDatum["phase"] =
      s.collateral === "Locked" ? { kind: "Locked", funded } : s.collateral === "Defaulted" ? { kind: "Defaulted", live: funded, defaultedAt: TIP_TIME - 3 * DAY } : { kind: "Released" };
    const cu = utxo(`collateral-${s.name}`, ADDR("collateral-script"), 3_000_000n);
    // The state UTxO holds the collateral asset until it is released.
    if (s.collateral !== "Released") cu.output.amount.push({ unit: COLLATERAL_POLICY + terms.collateral.name, quantity: terms.collateral.quantity.toString() });
    collateral = { utxo: cu, datum: { loanId, phase: cphase } };
  }

  // Sealed bids keep their commitment only; a rate shows once the bidder revealed it.
  const bids: BidView[] = s.bids.map((b, i) => {
    const owner = key(`bidder-${s.name}-${i}`);
    return {
      ref: { txHash: fakeHex(`bid-${s.name}-${i}`, 64), outputIndex: 0 },
      lovelace: lot * BigInt(1 + (i % 2)) + 2_000_000n,
      datum: {
        loanId,
        owner,
        refund: ADDR(`refund-${s.name}-${i}`),
        state: b.revealed ? { kind: "Revealed", rateBps: b.rateBps, seq: i } : { kind: "Sealed", commitment: fakeHex(`commit-${s.name}-${i}`, 64) },
      },
    };
  });

  const certs: CertView[] = Array.from({ length: s.name === "released" ? 0 : funded }, (_, step) => ({
    ref: { txHash: fakeHex(`cert-${s.name}-${step}`, 64), outputIndex: 0 },
    step,
    holder: key(`bidder-${s.name}-${step % Math.max(1, s.bids.length)}`),
    datum: { start: loanStart, commit: null, cntPolicy: fakeHex("cnt", 56), loanId },
  }));

  const ev = (kind: LoanEventKind, time: number, detail?: Record<string, string>): LoanEvent => ({ kind, txHash: fakeHex(`ev-${s.name}-${kind}-${time}`, 64), time, ...(detail ? { detail } : {}) });
  const activity: LoanEvent[] = [ev("create", terms.commitDeadline - 4 * DAY)];
  if (s.phase !== "Cancelled") for (let i = 0; i < s.bids.length; i++) activity.push(ev("commit", terms.commitDeadline - (s.bids.length - i) * 3 * HOUR));
  if (s.phase === "Cancelled") activity.push(ev("cancel", TIP_TIME - 6 * HOUR));
  for (const [i, b] of s.bids.entries()) if (b.revealed) activity.push(ev("reveal", terms.commitDeadline + (i + 1) * HOUR));
  if (s.phase === "Settled" || s.phase === "Failed") activity.push(ev("close", terms.revealDeadline + HOUR));
  if (funded > 0) activity.push(ev("fund", loanStart + 6 * HOUR));
  const paidCount = s.periodsPaid === "all" ? PERIODS : (s.periodsPaid ?? 0);
  for (let i = 1; i <= paidCount; i++) activity.push(ev("repay", loanStart + i * INTERVAL - DAY));
  if (s.collateral === "Defaulted") activity.push(ev("default", TIP_TIME - 3 * DAY));
  if (s.collateral === "Released") activity.push(ev("release", loanStart + PERIODS * INTERVAL + DAY));
  if (s.name === "repaid" || s.name === "released") activity.push(ev("claim", loanStart + PERIODS * INTERVAL + HOUR));
  activity.sort((a, b) => a.time - b.time);

  void index;
  return { name: s.name, loanId, display: { name: s.title, ...(s.url ? { url: s.url } : {}) }, auction, ...(vault ? { vault } : {}), ...(collateral ? { collateral } : {}), bids, certs, activity, funded };
}

export const loans: FixtureLoan[] = SPECS.map(buildLoan);
export const loanByName = (n: FixtureName): FixtureLoan => loans.find((l) => l.name === n)!;
