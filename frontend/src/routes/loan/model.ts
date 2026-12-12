// Loan arithmetic for the servicing page. Everything here is pure: the page
// passes datums and chain time in, and gets amounts, dates and permissions out.
// Obligations use the FUNDED lot count (the Collateral's), never the auction's
// `accepted`: unfunded winners were refunded, so nothing is owed on them.

import { type AuctionRead, type CollateralRead, due, fee, overdueStep, share, type VaultRead } from "gilt-off-chain/browser";

export type LoanStatus = "onSchedule" | "late" | "defaulted" | "repaid" | "released";

export const STATUS_LABEL: Record<LoanStatus, string> = {
  onSchedule: "On schedule",
  late: "Late",
  defaulted: "Defaulted",
  repaid: "Repaid",
  released: "Released",
};

export interface LoanModel {
  loanStart: number;
  periods: number;
  intervalMs: number;
  graceMs: number;
  lot: bigint;
  coupon: bigint;
  rateBps: number;
  funded: number;
  accepted: number;
  paid: bigint;
  /** due(periods) on funded lots: principal plus every coupon. */
  totalDue: bigint;
  principal: bigint;
  coupons: bigint;
  fee: bigint;
  /** What Repay may still add: due(periods) - paid, never negative. */
  cap: bigint;
  status: LoanStatus;
  /** First overdue, underpaid step whose grace has passed (a default can be triggered), or null. */
  overdue: number | null;
  /** When the earliest underpaid step's grace ends, or null when nothing is underpaid. */
  graceEnds: number | null;
  /** Latest due step whose date has passed (0 before the first). */
  stepsDue: number;
  collateralPhase: "Locked" | "Defaulted" | "Released" | null;
  /** Live (unrecovered) certificates after a default. */
  live: number;
  defaultedAt: number | null;
}

export type Loan = { auction: AuctionRead; vault?: VaultRead; collateral?: CollateralRead };

/** Null while the auction has not settled (there is no loan yet). */
export function loanModel(l: Loan, now: number): LoanModel | null {
  const a = l.auction.datum;
  const p = a.phase;
  if (p.kind !== "Settled") return null;
  const t = a.terms;
  const cp = l.collateral?.datum.phase ?? null;
  const funded = cp ? (cp.kind === "Locked" ? cp.funded : cp.kind === "Defaulted" ? cp.live : p.accepted) : p.accepted;
  const paid = l.vault?.datum.paid ?? 0n;
  const totalDue = due(t.periods, t.periods, funded, p.coupon, t.lot);
  const principal = BigInt(funded) * t.lot;
  const dueAt = (k: number) => p.loanStart + k * t.intervalMs;
  const overdue = cp?.kind === "Locked" && now > 0 ? overdueStep(a, p, funded, paid, now) : null;
  let graceEnds: number | null = null;
  let stepsDue = 0;
  for (let k = 1; k <= t.periods; k++) {
    if (now >= dueAt(k)) stepsDue = k;
    if (graceEnds === null && paid < due(k, t.periods, funded, p.coupon, t.lot)) graceEnds = dueAt(k) + t.graceMs;
  }
  const underpaidNow = now > 0 && stepsDue > 0 && paid < due(stepsDue, t.periods, funded, p.coupon, t.lot);
  let status: LoanStatus = "onSchedule";
  if (cp?.kind === "Released") status = "released";
  else if (cp?.kind === "Defaulted") status = "defaulted";
  else if (paid >= totalDue) status = "repaid";
  else if (underpaidNow) status = "late";
  return {
    loanStart: p.loanStart,
    periods: t.periods,
    intervalMs: t.intervalMs,
    graceMs: t.graceMs,
    lot: t.lot,
    coupon: p.coupon,
    rateBps: p.rateBps,
    funded,
    accepted: p.accepted,
    paid,
    totalDue,
    principal,
    coupons: totalDue - principal,
    fee: BigInt(funded) * fee(t.lot, t.feeBps),
    cap: totalDue > paid ? totalDue - paid : 0n,
    status,
    overdue,
    graceEnds: paid >= totalDue ? null : graceEnds,
    stepsDue,
    collateralPhase: cp?.kind ?? null,
    live: cp?.kind === "Defaulted" ? cp.live : funded,
    defaultedAt: cp?.kind === "Defaulted" ? cp.defaultedAt : null,
  };
}

export type RepayGate = { ok: true; cap: bigint } | { ok: false; reason: string };

/** Whether Repay can build, and the most it may add. */
export function repayGate(m: LoanModel): RepayGate {
  if (m.collateralPhase === "Released") return { ok: false, reason: "The collateral was released, so this loan is closed and nothing is left to repay." };
  if (m.collateralPhase === "Defaulted") return { ok: false, reason: "This loan defaulted. Paying now only adds to the vault for certificate holders." };
  if (m.cap === 0n) return { ok: false, reason: "The loan is fully repaid. Release the collateral on the Collateral tab." };
  return { ok: true, cap: m.cap };
}

export interface PaidDueRow {
  step: number;
  /** POSIX ms the step falls due. */
  date: number;
  dueMs: number;
  /** Cumulative amount due after this step, funded lots, in ADA for the chart. */
  due: number;
  dueLovelace: bigint;
  /** Cumulative paid, capped at this step's due. */
  paid: number;
  paidLovelace: bigint;
  graceEnd: number;
  /** True when the grace window is open or already passed with the step underpaid. */
  grace: boolean;
}

const ada = (v: bigint) => Number(v / 1_000_000n) + Number(v % 1_000_000n) / 1_000_000;

/** One row per step, with due computed from funded lots, for the Paid vs due chart. */
export function paidVsDueRows(m: LoanModel, now: number): PaidDueRow[] {
  return Array.from({ length: m.periods }, (_, i) => {
    const k = i + 1;
    const dueLovelace = due(k, m.periods, m.funded, m.coupon, m.lot);
    const date = m.loanStart + k * m.intervalMs;
    const paidLovelace = m.paid < dueLovelace ? m.paid : dueLovelace;
    return {
      step: k,
      date,
      dueMs: m.intervalMs,
      due: ada(dueLovelace),
      dueLovelace,
      paid: ada(paidLovelace),
      paidLovelace,
      graceEnd: date + m.graceMs,
      grace: now > 0 && now >= date && m.paid < dueLovelace,
    };
  });
}

export type TriggerGate = { ok: true } | { ok: false; reason: string };

/** A default may be triggered by anyone once a step is underpaid past its grace, measured on chain time. */
export function triggerGate(m: LoanModel, now: number): TriggerGate {
  if (m.collateralPhase === "Defaulted") return { ok: false, reason: "This loan has already defaulted." };
  if (m.collateralPhase === "Released") return { ok: false, reason: "The collateral was released, so this loan is closed." };
  if (now <= 0) return { ok: false, reason: "Reading chain time." };
  if (m.overdue !== null) return { ok: true };
  if (m.status === "late" && m.graceEnds !== null) return { ok: false, reason: "A payment is late but still inside its grace period. A default can be triggered after the grace ends." };
  return { ok: false, reason: "No payment is overdue, so there is nothing to trigger." };
}

export type ReleaseGate = { ok: true } | { ok: false; reason: string };

export function releaseGate(m: LoanModel, isBorrower: boolean): ReleaseGate {
  if (m.collateralPhase === "Released") return { ok: false, reason: "The collateral was already released." };
  if (m.collateralPhase === "Defaulted") return { ok: false, reason: "This loan defaulted. Certificate holders recover the collateral." };
  if (m.paid < m.totalDue) return { ok: false, reason: "Release opens once the loan is fully repaid." };
  if (!isBorrower) return { ok: false, reason: "Only the borrower can release the collateral." };
  return { ok: true };
}

/** What one live certificate recovers from the collateral still held: remaining units split among live certificates. */
export function recoverShare(remaining: bigint, live: number): bigint {
  return live < 1 ? 0n : share(remaining, live);
}

/** Collateral units the Collateral UTxO still holds. */
export function collateralHeld(l: Loan): bigint {
  const t = l.auction.datum.terms.collateral;
  const unit = t.policy + t.name;
  const a = l.collateral?.utxo.output.amount.find((x) => x.unit === unit);
  return a ? BigInt(a.quantity) : 0n;
}

export interface CouponStep {
  step: number;
  dueAt: number;
  state: "claimed" | "claimable" | "waiting" | "frozen";
}

/** Coupon steps for a certificate that has claimed `claimed` of them. */
export function couponSteps(m: LoanModel, claimed: number, now: number): CouponStep[] {
  return Array.from({ length: m.periods }, (_, i) => {
    const k = i + 1;
    const dueAt = m.loanStart + k * m.intervalMs;
    const state: CouponStep["state"] =
      k <= claimed ? "claimed" : m.defaultedAt !== null && dueAt > m.defaultedAt ? "frozen" : now > 0 && now >= dueAt ? "claimable" : "waiting";
    return { step: k, dueAt, state };
  });
}

/** Whole ADA or decimals up to six places, as typed; null when it is not an amount above zero. */
export function parseAda(text: string): bigint | null {
  const m = /^\s*(\d[\d,]*)(?:\.(\d{1,6}))?\s*$/.exec(text.replace(/^₳\s*/, ""));
  if (!m) return null;
  const whole = BigInt(m[1]!.replace(/,/g, ""));
  const frac = BigInt((m[2] ?? "").padEnd(6, "0") || "0");
  const v = whole * 1_000_000n + frac;
  return v > 0n ? v : null;
}

/** An integer quantity with thousands separators: `2,500`. */
export const formatQty = (n: bigint): string => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** The collateral asset as people read it: ASCII when the name is text, else the hash. */
export function collateralLabel(name: string, policy: string): string {
  const bytes = name.match(/../g)?.map((h) => parseInt(h, 16)) ?? [];
  if (bytes.length > 0 && bytes.every((b) => b >= 0x20 && b < 0x7f)) return String.fromCharCode(...bytes);
  return `asset ${policy.slice(0, 6)}…`;
}
