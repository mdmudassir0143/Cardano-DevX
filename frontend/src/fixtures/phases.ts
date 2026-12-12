// Time and phase building blocks for the fixture worlds. Every world shares one
// chain tip, so loans in different phases coexist; each loan's deadlines are
// placed relative to it.

import type { Phase } from "gilt-off-chain/browser";

export const SECOND = 1000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;
/** The fixtures' chain tip: 12 Dec 2026, 12:00 UTC. */
export const TIP_TIME = Date.UTC(2026, 11, 12, 12, 0, 0);

/** A deterministic hex string, so fixture ids are stable across runs and screenshots. */
export function fakeHex(seed: string, chars: number): string {
  let h = 0x811c9dc5;
  let out = "";
  let n = 0;
  while (out.length < chars) {
    for (const c of `${seed}:${n++}`) {
      h ^= c.charCodeAt(0);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out += h.toString(16).padStart(8, "0");
  }
  return out.slice(0, chars);
}

/** Rate ladder in basis points to lots, as `Revealing.histogram` stores it (ascending rate). */
export type Histogram = [rateBps: number, lots: number][];

export const revealingHistogram: Histogram = [
  [650, 1],
  [700, 2],
  [725, 1],
  [800, 2],
  [850, 1],
];

export const settledPhase = (rateBps: number, accepted: number, takeAtRate: number, coupon: bigint, loanStart: number): Phase => ({
  kind: "Settled",
  rateBps,
  accepted,
  takeAtRate,
  coupon,
  loanStart,
});

/** Coupon per lot per interval at an annual rate, for a 30-day interval (12 a year), in whole lovelace. */
export const couponFor = (lot: bigint, rateBps: number): bigint => (lot * BigInt(rateBps)) / 120_000n;
