// The borrow form's state and its rules. Pure: no Mesh, no network. Bounds come from
// the protocol Settings (live) or the example set (fixture mode).

import { formatRate } from "../../lib/format";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The Settings values a borrower's terms must respect. */
export interface Bounds {
  tickBps: number;
  maxTicks: number;
  minCommitMs: number;
  minRevealMs: number;
  minFundingMs: number;
  minGraceMs: number;
  paused: boolean;
}

/** Used when no deployment is loaded (fixture mode). */
export const EXAMPLE_BOUNDS: Bounds = {
  tickBps: 25,
  maxTicks: 400,
  minCommitMs: HOUR,
  minRevealMs: HOUR,
  minFundingMs: HOUR,
  minGraceMs: DAY,
  paused: false,
};

/** Everything the form holds as typed text. */
export interface Draft {
  name: string;
  lotAda: string;
  targetLots: string;
  minFillLots: string;
  maxRatePct: string;
  periods: string;
  intervalDays: string;
  graceDays: string;
  commitHours: string;
  revealHours: string;
  fundingHours: string;
  policy: string;
  assetName: string;
  quantity: string;
  priceAda: string;
  payout: string;
}

export const EMPTY_DRAFT: Draft = {
  name: "",
  lotAda: "100000",
  targetLots: "10",
  minFillLots: "5",
  maxRatePct: "8.00",
  periods: "3",
  intervalDays: "30",
  graceDays: "7",
  commitHours: "72",
  revealHours: "24",
  fundingHours: "24",
  policy: "",
  assetName: "",
  quantity: "",
  priceAda: "",
  payout: "",
};

export type Errors = Partial<Record<keyof Draft, string>>;

const INT = /^\d+$/;
const DEC = /^\d+(\.\d+)?$/;

/** Decimal text to a scaled integer without floats: `scaled("8.25", 2)` is 825n. Null if it has more digits than `scale` or is not a number. */
export function scaled(text: string, scale: number): bigint | null {
  const t = text.trim();
  if (!DEC.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  if (frac.length > scale) return null;
  return BigInt(whole! + frac.padEnd(scale, "0"));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const hoursText = (ms: number) => (ms % DAY === 0 ? plural(ms / DAY, "day", "days") : plural(ms / HOUR, "hour", "hours"));

/** The rule shown under each bounded field. */
export const bound = {
  commit: (b: Bounds) => `Protocol minimum: ${hoursText(b.minCommitMs)}`,
  reveal: (b: Bounds) => `Protocol minimum: ${hoursText(b.minRevealMs)}`,
  funding: (b: Bounds) => `Protocol minimum: ${hoursText(b.minFundingMs)}`,
  grace: (b: Bounds) => `Protocol minimum: ${hoursText(b.minGraceMs)}`,
  rate: (b: Bounds) => `A multiple of ${formatRate(b.tickBps)}, up to ${formatRate(b.tickBps * b.maxTicks)}`,
};

export const maxRateBps = (d: Draft): number | null => {
  const v = scaled(d.maxRatePct, 2);
  return v === null || v > 100_000n ? null : Number(v);
};

/** `0.5` hours is allowed (30 minutes); the result is whole milliseconds. */
const hoursToMs = (t: string): number | null => {
  const v = scaled(t, 2);
  return v === null ? null : Number((v * BigInt(HOUR)) / 100n);
};

export function termsErrors(d: Draft, b: Bounds): Errors {
  const e: Errors = {};
  const lot = scaled(d.lotAda, 6);
  if (lot === null || lot < 1_000_000n) e.lotAda = "Enter a lot size of at least ₳ 1.";
  if (!INT.test(d.targetLots) || Number(d.targetLots) < 1 || Number(d.targetLots) > 10_000) e.targetLots = "Enter a whole number of lots from 1 to 10,000.";
  else if (!INT.test(d.minFillLots) || Number(d.minFillLots) < 1 || Number(d.minFillLots) > Number(d.targetLots)) e.minFillLots = "Enter a whole number from 1 up to the target lots.";
  if (!INT.test(d.minFillLots) && !e.minFillLots) e.minFillLots = "Enter a whole number from 1 up to the target lots.";
  const rate = maxRateBps(d);
  if (rate === null || rate === 0) e.maxRatePct = "Enter a maximum rate, such as 8.00.";
  else if (rate % b.tickBps !== 0) e.maxRatePct = `Round to a multiple of ${formatRate(b.tickBps)}, the protocol tick.`;
  else if (rate / b.tickBps > b.maxTicks) e.maxRatePct = `Above the protocol maximum of ${formatRate(b.tickBps * b.maxTicks)}.`;
  if (!INT.test(d.periods) || Number(d.periods) < 1 || Number(d.periods) > 60) e.periods = "Enter a whole number of periods from 1 to 60.";
  if (!INT.test(d.intervalDays) || Number(d.intervalDays) < 1) e.intervalDays = "Enter a whole number of days, at least 1.";
  const windows: [keyof Draft, number, string][] = [
    ["commitHours", b.minCommitMs, "commit window"],
    ["revealHours", b.minRevealMs, "reveal window"],
    ["fundingHours", b.minFundingMs, "funding window"],
  ];
  for (const [k, min] of windows) {
    const ms = hoursToMs(d[k]);
    if (ms === null) e[k] = "Enter a number of hours.";
    else if (ms < min) e[k] = `Below the protocol minimum of ${hoursText(min)}.`;
  }
  const grace = scaled(d.graceDays, 2);
  if (grace === null) e.graceDays = "Enter a number of days.";
  else if (Number((grace * BigInt(DAY)) / 100n) < b.minGraceMs) e.graceDays = `Below the protocol minimum of ${hoursText(b.minGraceMs)}.`;
  if (new TextEncoder().encode(`Gilt: ${d.name.trim()}`).length > 64) e.name = "Shorten the name to 58 bytes or fewer so it fits one metadata line.";
  return e;
}

const HEX = /^([0-9a-f]{2})*$/i;

export function collateralErrors(d: Draft): Errors {
  const e: Errors = {};
  if (!/^[0-9a-f]{56}$/i.test(d.policy.trim())) e.policy = "A policy id is 56 hexadecimal characters.";
  if (!HEX.test(d.assetName.trim()) || d.assetName.trim().length > 64) e.assetName = "An asset name is up to 32 bytes in hexadecimal; leave it empty for none.";
  if (!INT.test(d.quantity.trim()) || BigInt(d.quantity.trim()) < 1n) e.quantity = "Enter a whole number of units, at least 1.";
  if (d.priceAda.trim() !== "" && (scaled(d.priceAda, 6) ?? 0n) <= 0n) e.priceAda = "Enter a price above zero with up to 6 decimals, or leave it empty.";
  return e;
}

/** Collateral value over principal as a whole percent, from the price the borrower typed. Null until quantity, price and terms are valid. */
export function ratioPct(d: Draft): number | null {
  const qty = INT.test(d.quantity.trim()) ? BigInt(d.quantity.trim()) : null;
  const price = scaled(d.priceAda, 6);
  const lot = scaled(d.lotAda, 6);
  if (qty === null || price === null || price === 0n || lot === null || lot === 0n || !INT.test(d.targetLots) || Number(d.targetLots) < 1) return null;
  const principal = lot * BigInt(d.targetLots);
  // price is in micro-ADA per unit, principal in lovelace: both scale 1e6, so qty*price/principal is the ratio.
  return Number((qty * price * 100n * 2n + principal) / (principal * 2n));
}

export interface TermsNumbers {
  lot: bigint;
  targetLots: number;
  minFillLots: number;
  maxRateBps: number;
  periods: number;
  intervalMs: number;
  graceMs: number;
  commitMs: number;
  revealMs: number;
  fundingMs: number;
  collateral: { policy: string; name: string; quantity: bigint };
}

/** The draft as numbers; null if any field is invalid. */
export function toNumbers(d: Draft, b: Bounds): TermsNumbers | null {
  if (Object.keys(termsErrors(d, b)).length || Object.keys(collateralErrors(d)).length) return null;
  return {
    lot: scaled(d.lotAda, 6)!,
    targetLots: Number(d.targetLots),
    minFillLots: Number(d.minFillLots),
    maxRateBps: maxRateBps(d)!,
    periods: Number(d.periods),
    intervalMs: Number(d.intervalDays) * DAY,
    graceMs: Number((scaled(d.graceDays, 2)! * BigInt(DAY)) / 100n),
    commitMs: hoursToMs(d.commitHours)!,
    revealMs: hoursToMs(d.revealHours)!,
    fundingMs: hoursToMs(d.fundingHours)!,
    collateral: { policy: d.policy.trim().toLowerCase(), name: d.assetName.trim().toLowerCase(), quantity: BigInt(d.quantity.trim()) },
  };
}

/** The payout error for a smart wallet's own script hash, with the fix. Null when the payout is fine. */
export const SMART_WALLET_PAYOUT =
  "This address is the smart wallet's script hash, which cannot receive the principal or the returned collateral. Use the council address, then sweep to the wallet.";
