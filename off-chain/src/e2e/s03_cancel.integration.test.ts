// Scenario 3: the borrower cancels during the commit window; sealed bids
// are refunded in full (no penalty) and the collateral returns.
// Refusals: none asserted here (positive paths only).

import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { cancelAuction } from "../gilt/auction.js";
import { commit, createLoan, crankUntilIdle, bidsOf, phaseOf } from "./flow.js";
import { type Devnet, LOT, lovelace, quantity, SCENARIO_TIMEOUT_MS, send, setupDevnet, utxosAt } from "./harness.js";

describeDevnet("e2e 3: cancel", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  beforeAll(async () => {
    dv = await setupDevnet();
  }, SCENARIO_TIMEOUT_MS);

  it("Cancelled; sealed bids refunded without penalty", async () => {
    const { borrower, l1, l2, keeper } = dv.wallets;
    const loan = await createLoan(dv, borrower, { collateralQty: 500n });
    await Promise.all([commit(dv, l1, loan, [500, 900]), commit(dv, l2, loan, [700])]);
    const before = { l1: lovelace(await utxosAt(l1.address)), l2: lovelace(await utxosAt(l2.address)) };

    await send(() => cancelAuction(dv.d, borrower, loan.loanId, { kind: "key" }, dv.env), borrower);
    expect((await phaseOf(dv, loan.loanId)).kind).toBe("Cancelled");
    expect(quantity(await utxosAt(borrower.address), loan.collateralUnit)).toBe(500n);

    const passes = await crankUntilIdle(dv, keeper, loan);
    expect(passes.flatMap((p) => p.refunded)).toHaveLength(3);
    expect(passes.flatMap((p) => p.settled)).toHaveLength(0);
    expect(lovelace(await utxosAt(l1.address)) - before.l1).toBe(2n * (LOT + 2_000_000n));
    expect(lovelace(await utxosAt(l2.address)) - before.l2).toBe(LOT + 2_000_000n);
    expect(await bidsOf(dv, loan.loanId)).toHaveLength(0);
  });
});
