import type { AuctionDatum } from "gilt-off-chain/browser";

export type Stage = "bidding" | "reveal" | "clearing" | "funding" | "failed" | "cancelled";

export const STAGES: { id: "bidding" | "reveal" | "clearing" | "funding"; label: string }[] = [
  { id: "bidding", label: "Bidding" },
  { id: "reveal", label: "Reveal" },
  { id: "clearing", label: "Clearing" },
  { id: "funding", label: "Funding" },
];

/**
 * The stage a reader sees. The datum stays `Bidding` until the first reveal
 * lands, so the stage also reads the deadlines against chain time (never the
 * browser clock). `now` is 0 until the first tip time arrives.
 */
export function stageOf(datum: AuctionDatum, now: number): Stage {
  const p = datum.phase.kind;
  if (p === "Cancelled") return "cancelled";
  if (p === "Failed") return "failed";
  if (p === "Settled") return "funding";
  const t = datum.terms;
  if (p === "Bidding" && now <= t.commitDeadline) return "bidding";
  return now <= t.revealDeadline ? "reveal" : "clearing";
}

/** The deadline the header counts down to, with what happens there. */
export function nextDeadline(datum: AuctionDatum, stage: Stage): { at: number; what: string } | null {
  const t = datum.terms;
  if (stage === "bidding") return { at: t.commitDeadline, what: "Commits close" };
  if (stage === "reveal") return { at: t.revealDeadline, what: "Reveals close" };
  if (stage === "funding" && datum.phase.kind === "Settled") return { at: datum.phase.loanStart, what: "Funding closes" };
  return null;
}

export const STAGE_ANNOUNCE: Record<Stage, string> = {
  bidding: "Bidding is open. Bids are sealed.",
  reveal: "Reveal is open. Bidders reveal their rates.",
  clearing: "Reveal has ended. The auction can be closed.",
  funding: "The auction cleared. Winning bids can be funded.",
  failed: "The auction failed to fill. Revealed bids can be refunded.",
  cancelled: "The borrower cancelled the auction. All bids can be refunded.",
};
