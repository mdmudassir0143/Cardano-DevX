// Exact formatting of amounts, rates and hashes. Everything runs on bigint or
// integer arithmetic: lots reach 10^13 lovelace, past what a float rounds safely.

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** `₳ 100,000`; amounts below one ADA keep their decimals (`₳ 0.5`). */
export function formatAda(lovelace: bigint): string {
  const negative = lovelace < 0n;
  const abs = negative ? -lovelace : lovelace;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `₳ ${negative ? "-" : ""}${group(whole.toString())}${frac ? `.${frac}` : ""}`;
}

/** Basis points as a percentage with two decimals: 800 -> `8.00%`, 50 -> `0.50%`. */
export function formatRate(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const frac = Math.abs(bps % 100);
  return `${whole}.${String(frac).padStart(2, "0")}%`;
}

/** First and last four hex digits: `a1f3…9c02`. */
export function shortHash(hex: string): string {
  return hex.length <= 9 ? hex : `${hex.slice(0, 4)}…${hex.slice(-4)}`;
}

/** For tables: at most two decimals, whole ADA from `₳ 1,000` up. Rounds half up. */
export function formatAdaShort(lovelace: bigint): string {
  const negative = lovelace < 0n;
  const abs = negative ? -lovelace : lovelace;
  const sign = negative ? "-" : "";
  if (abs >= 1_000_000_000n) return `₳ ${sign}${group(((abs + 500_000n) / 1_000_000n).toString())}`;
  const cents = (abs + 5_000n) / 10_000n;
  const frac = (cents % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return `₳ ${sign}${group((cents / 100n).toString())}${frac ? `.${frac}` : ""}`;
}
