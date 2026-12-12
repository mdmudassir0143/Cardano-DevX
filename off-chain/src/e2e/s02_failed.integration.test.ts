// Scenario 2: under the minimum fill. One lot revealed against min_fill 2:
// Close fails the auction, the collateral and every lot go back in full.
// Refusals: none asserted here (positive paths only).

import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { close, commitAndReveal, createLoan, crankUntilIdle, bidsOf, phaseOf } from "./flow.js";
import { type Devnet, LOT, lovelace, quantity, SCENARIO_TIMEOUT_MS, setupDevnet, utxosAt } from "./harness.js";

describeDevnet("e2e 2: under min fill", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  beforeAll(async () => {
    dv = await setupDevnet();
  }, SCENARIO_TIMEOUT_MS);

  it("Failed; collateral and every lot refunded in full", async () => {
    const { borrower, l1, keeper } = dv.wallets;
    const loan = await createLoan(dv, borrower, { collateralQty: 777n });
    expect(quantity(await utxosAt(borrower.address), loan.collateralUnit)).toBe(0n);
    await commitAndReveal(dv, loan, [[l1, [500]]]);
    const l1Before = lovelace(await utxosAt(l1.address));

    const clearing = await close(dv, keeper, loan);
    expect(clearing).toEqual({ kind: "fail" });
    expect((await phaseOf(dv, loan.loanId)).kind).toBe("Failed");
    expect(quantity(await utxosAt(borrower.address), loan.collateralUnit)).toBe(777n);

    const passes = await crankUntilIdle(dv, keeper, loan);
    expect(passes.flatMap((p) => p.refunded)).toHaveLength(1);
    expect(passes.flatMap((p) => p.settled)).toHaveLength(0);
    expect(lovelace(await utxosAt(l1.address)) - l1Before).toBe(LOT + 2_000_000n);
    expect(await bidsOf(dv, loan.loanId)).toHaveLength(0);
  });
});
