// Fixture worlds: the same `GiltQuery` interface served from example data, so
// every page renders without a deployment. All worlds share one universe of
// ten loans and one chain tip; a world differs by the loan it focuses.

import type { AuctionSummary, GiltQuery } from "gilt-off-chain/browser";
import { type FixtureLoan, type FixtureName, loanByName, loans } from "./loans";
import { TIP_TIME } from "./phases";

export { TIP_TIME } from "./phases";
export type { FixtureLoan, FixtureName } from "./loans";

export interface FixtureWorld {
  name: FixtureName;
  /** Plain-language label for the example badge and screenshots. */
  label: string;
  tipTime: number;
  loans: FixtureLoan[];
  focusLoanId: string;
}

export const FIXTURE_LABELS: Record<FixtureName, string> = {
  bidding: "An auction taking sealed bids",
  revealing: "An auction in its reveal window",
  cleared: "A cleared auction, funding open",
  failed: "An auction that failed to fill",
  cancelled: "A cancelled auction",
  onSchedule: "A loan on schedule",
  late: "A loan past a due date, in grace",
  defaulted: "A defaulted loan",
  repaid: "A repaid loan",
  released: "A loan with collateral released",
};

const world = (name: FixtureName): FixtureWorld => ({ name, label: FIXTURE_LABELS[name], tipTime: TIP_TIME, loans, focusLoanId: loanByName(name).loanId });

export const fixtures: Record<FixtureName, FixtureWorld> = {
  bidding: world("bidding"),
  revealing: world("revealing"),
  cleared: world("cleared"),
  failed: world("failed"),
  cancelled: world("cancelled"),
  onSchedule: world("onSchedule"),
  late: world("late"),
  defaulted: world("defaulted"),
  repaid: world("repaid"),
  released: world("released"),
};

export function fixtureQuery(w: FixtureWorld): GiltQuery {
  const find = (id: string) => {
    const l = w.loans.find((x) => x.loanId === id);
    if (!l) throw new Error(`auction ${id} not found`);
    return l;
  };
  const sameCred = (a: { kind: string; hash: string }, b: { kind: string; hash: string }) => a.kind === b.kind && a.hash === b.hash;
  return {
    async listAuctions(): Promise<AuctionSummary[]> {
      return w.loans.map((l) => ({ loanId: l.loanId, auction: l.auction, display: l.display, borrower: l.auction.datum.terms.borrower }));
    },
    async readLoan(loanId) {
      const l = find(loanId);
      return { auction: l.auction, ...(l.vault ? { vault: l.vault } : {}), ...(l.collateral ? { collateral: l.collateral } : {}) };
    },
    async bidsOf(loanId) {
      return find(loanId).bids;
    },
    async bidsByOwner(owner) {
      return w.loans.flatMap((l) => l.bids).filter((b) => sameCred(b.datum.owner, owner));
    },
    async certsByHolder(stake) {
      return w.loans.flatMap((l) => l.certs).filter((c) => sameCred(c.holder, stake));
    },
    async couponsOf() {
      return [];
    },
    async loanActivity(loanId) {
      return find(loanId).activity;
    },
    async tipTime() {
      return w.tipTime;
    },
  };
}
