import { type AuctionDatum, type BidView, type CertView, wins } from "gilt-off-chain/browser";

export type BidOutcome = "sealed" | "revealed" | "won" | "lost" | "unrevealed" | "refundable";

export const OUTCOME_LABEL: Record<BidOutcome, string> = {
  sealed: "Sealed",
  revealed: "Revealed",
  won: "Won",
  lost: "Lost",
  unrevealed: "Not revealed",
  refundable: "Refundable",
};

/** Where one bid stands, from its own state and its auction's phase. */
export function bidOutcome(bid: BidView, a: AuctionDatum): BidOutcome {
  const s = bid.datum.state;
  const p = a.phase;
  if (p.kind === "Cancelled" || p.kind === "Failed") return "refundable";
  if (p.kind === "Settled") {
    if (s.kind === "Sealed") return "unrevealed";
    return wins(s.rateBps, s.seq, { kind: "clear", rateBps: p.rateBps, accepted: p.accepted, takeAtRate: p.takeAtRate }) ? "won" : "lost";
  }
  return s.kind === "Sealed" ? "sealed" : "revealed";
}

export interface Exposure {
  loanId: string;
  name: string;
  certs: number;
  /** Lovelace of principal this wallet's certificates cover. */
  held: bigint;
  /** Lovelace of principal the whole loan funded. */
  total: bigint;
}

/** Principal held per loan: one lot per certificate, against what the loan funded. */
export function exposureByLoan(certs: CertView[], loans: { loanId: string; name: string; lot: bigint; funded: number }[]): Exposure[] {
  const out: Exposure[] = [];
  for (const l of loans) {
    const n = certs.filter((c) => c.datum.loanId === l.loanId).length;
    if (n > 0) out.push({ loanId: l.loanId, name: l.name, certs: n, held: BigInt(n) * l.lot, total: BigInt(Math.max(l.funded, n)) * l.lot });
  }
  return out.sort((a, b) => (b.held > a.held ? 1 : b.held < a.held ? -1 : 0));
}
