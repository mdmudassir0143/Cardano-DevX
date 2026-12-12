import type { ClearingInput } from "../../art/ClearingStage";
import type { FixtureLoan } from "../../fixtures";

export type HomeLoan = Pick<FixtureLoan, "loanId" | "display" | "auction" | "bids">;

/** Ascending histogram of what a loan's bids revealed. Sealed bids stay out. */
export function revealedHistogram(l: HomeLoan): [number, number][] {
  const d = l.auction.datum.phase;
  if (d.kind === "Revealing") return d.histogram;
  const counts = new Map<number, number>();
  for (const b of l.bids) if (b.datum.state.kind === "Revealed") counts.set(b.datum.state.rateBps, (counts.get(b.datum.state.rateBps) ?? 0) + 1);
  return [...counts].sort((a, b) => a[0] - b[0]);
}

/** The first settled loan, as the hero's clearing replay. */
export function heroLoan(loans: HomeLoan[]): { loanId: string; name?: string; input: ClearingInput } | null {
  const l = loans.find((x) => x.auction.datum.phase.kind === "Settled");
  if (!l) return null;
  const p = l.auction.datum.phase;
  if (p.kind !== "Settled") return null;
  const t = l.auction.datum.terms;
  return { loanId: l.loanId, name: l.display?.name, input: { histogram: revealedHistogram(l), targetLots: t.targetLots, minFillLots: t.minFillLots, clearing: { rateBps: p.rateBps, accepted: p.accepted, takeAtRate: p.takeAtRate } } };
}

/** The example shown when no loan has cleared yet. */
export const EXAMPLE: { loanId: string; name?: string; input: ClearingInput } = {
  loanId: "a1f3c0de11223344556677889900aabbccddeeff00112233445566ff9c02",
  name: "Northgate treasury",
  input: { histogram: [[500, 1], [650, 1], [800, 3], [950, 2], [1100, 1], [1250, 1]], targetLots: 4, minFillLots: 3 },
};

/** Auctions still taking bids or revealing, plus loans that cleared in the last week. */
export function openAuctions(loans: HomeLoan[], now: number): HomeLoan[] {
  return loans.filter((l) => {
    const p = l.auction.datum.phase;
    return p.kind === "Bidding" || p.kind === "Revealing" || (p.kind === "Settled" && p.loanStart > now - 7 * 86_400_000);
  });
}
