import { describe, expect, it } from "vitest";
import { fixtureQuery, fixtures, TIP_TIME } from "./index";

const names = ["bidding", "revealing", "cleared", "failed", "cancelled", "onSchedule", "late", "defaulted", "repaid", "released"] as const;

describe("fixtures", () => {
  it("has a world for every phase and loan status", () => {
    expect(Object.keys(fixtures).sort()).toEqual([...names].sort());
  });

  it("each world focuses a loan in the state it is named for", async () => {
    for (const name of names) {
      const w = fixtures[name];
      const q = fixtureQuery(w);
      const loan = await q.readLoan(w.focusLoanId);
      const phase = loan.auction.datum.phase.kind;
      const expectedPhase = { bidding: "Bidding", revealing: "Revealing", failed: "Failed", cancelled: "Cancelled" }[name as string] ?? "Settled";
      expect(phase, name).toBe(expectedPhase);
      if (name === "defaulted") expect(loan.collateral?.datum.phase.kind).toBe("Defaulted");
      if (name === "released") expect(loan.collateral?.datum.phase.kind).toBe("Released");
      if (["onSchedule", "late", "repaid"].includes(name)) expect(loan.vault).toBeDefined();
    }
  });

  it("lists every loan, answers bids, certificates and activity, and reports a tip time", async () => {
    const q = fixtureQuery(fixtures.bidding);
    expect((await q.listAuctions()).length).toBe(names.length);
    expect(await q.tipTime()).toBe(TIP_TIME);
    expect((await q.bidsOf(fixtures.revealing.focusLoanId)).length).toBeGreaterThan(2);
    const act = await q.loanActivity(fixtures.repaid.focusLoanId);
    expect(act.map((e) => e.kind)).toEqual(expect.arrayContaining(["create", "commit", "reveal", "close", "fund", "repay"]));
    await expect(q.readLoan("nope")).rejects.toThrow(/not found/);
  });

  it("bidding fixtures never expose revealed rates", async () => {
    const q = fixtureQuery(fixtures.bidding);
    for (const b of await q.bidsOf(fixtures.bidding.focusLoanId)) expect(b.datum.state.kind).toBe("Sealed");
  });
});
