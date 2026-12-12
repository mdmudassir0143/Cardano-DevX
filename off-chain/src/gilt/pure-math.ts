// Mesh-free arithmetic of gilt/math.ak (histogram, clearing, coupons, fees).
// Importable as `gilt-off-chain/math` so the landing page never loads Mesh.

export const YEAR_MS = 31_536_000_000n;

/**
 * Add one lot at `rate` to the ascending histogram. Returns the new histogram
 * and this bid's sequence number among bids at the same rate (0-based).
 */
export function record(h: [number, number][], rate: number): { histogram: [number, number][]; seq: number } {
  const out: [number, number][] = [];
  let seq = 0;
  let placed = false;
  for (const [r, n] of h) {
    if (!placed && rate === r) {
      out.push([r, n + 1]);
      seq = n;
      placed = true;
    } else if (!placed && rate < r) {
      out.push([rate, 1], [r, n]);
      placed = true;
    } else {
      out.push([r, n]);
    }
  }
  if (!placed) out.push([rate, 1]);
  return { histogram: out, seq };
}

export type Clearing = { kind: "fail" } | { kind: "clear"; rateBps: number; accepted: number; takeAtRate: number };

/**
 * Uniform-price clearing: the first rate (ascending) where cumulative lots
 * reach `target`; if demand never does, everything at the highest revealed
 * rate, provided the total reaches `minFill`.
 */
export function clear(h: [number, number][], target: number, minFill: number): Clearing {
  let cumulative = 0;
  for (let i = 0; i < h.length; i++) {
    const [rate, n] = h[i];
    if (cumulative + n >= target) {
      return { kind: "clear", rateBps: rate, accepted: target, takeAtRate: target - cumulative };
    }
    if (i === h.length - 1) {
      return cumulative + n >= minFill
        ? { kind: "clear", rateBps: rate, accepted: cumulative + n, takeAtRate: n }
        : { kind: "fail" };
    }
    cumulative += n;
  }
  return { kind: "fail" };
}

/** Does the bid at (`rate`, `seq`) win under clearing `c`? */
export function wins(rate: number, seq: number, c: Clearing): boolean {
  if (c.kind === "fail") return false;
  return rate < c.rateBps || (rate === c.rateBps && seq < c.takeAtRate);
}

/** Per-lot coupon per interval: `lot * rate_bps * interval_ms / (10_000 * year_ms)`, floor. */
export function coupon(lot: bigint, rateBps: number, intervalMs: bigint): bigint {
  return (lot * BigInt(rateBps) * intervalMs) / (10_000n * YEAR_MS);
}

/**
 * Cumulative amount due after `k` of `periods` intervals:
 * `accepted * coupon * k + (k == periods ? accepted * lot : 0)`.
 *
 * Callers pass the FUNDED certificate count (the Collateral's `funded`) as
 * `accepted` for borrower obligations (Release, TriggerDefault, graduation):
 * unfunded winners were refunded, so nothing is owed on them. The vault's
 * Repay cap is the one place that passes the auction's `accepted`.
 */
export function due(k: number, periods: number, accepted: number, coupon: bigint, lot: bigint): bigint {
  const a = BigInt(accepted);
  return a * coupon * BigInt(k) + (k === periods ? a * lot : 0n);
}

/** `floor(lot * fee_bps / 10_000)`. */
export function fee(lot: bigint, feeBps: number): bigint {
  return (lot * BigInt(feeBps)) / 10_000n;
}

/** `floor(lot * penalty_bps / 10_000)`. */
export function penalty(lot: bigint, penaltyBps: number): bigint {
  return (lot * BigInt(penaltyBps)) / 10_000n;
}

/** Equal share of `remaining` among `live` claimants; the last takes the rest. */
export function share(remaining: bigint, live: number): bigint {
  return live === 1 ? remaining : remaining / BigInt(live);
}
