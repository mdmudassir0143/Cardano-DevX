// Scenario 5: full repayment. The borrower repays due(N) on the funded lots,
// holders claim and redeem every coupon (k = 1..3), graduate for the
// principal and redeem it; the borrower releases the collateral. Per spec
// §4.16 there is no leftover sweep for a Released loan: the sweep is refused.
// Refusals: the sweep of a Released loan is a builder refusal; validator side: Aiken
// gilt_coupon_vault.test.ak sweep_fails_when_released.

import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { claimCoupon, graduate, readCollateral, readVault, redeemCoupons, releaseCollateral, repay, sweepLeftover } from "../gilt/loan.js";
import { coupon as couponOf, due } from "../gilt/math.js";
import { certsOf, couponsOf, fundedLoan } from "./flow.js";
import {
  type Devnet,
  type E2EWallet,
  LOT,
  lovelace,
  quantity,
  rejects,
  SCENARIO_TIMEOUT_MS,
  send,
  setupDevnet,
  T,
  utxosAt,
  waitUntil,
} from "./harness.js";

describeDevnet("e2e 5: full repay", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  beforeAll(async () => {
    dv = await setupDevnet();
  }, SCENARIO_TIMEOUT_MS);

  it("coupons k=1..3 claimed and redeemed, graduation pays the lot, release returns the collateral", async () => {
    const { borrower, l1, l2, keeper } = dv.wallets;
    const loan = await fundedLoan(dv, borrower, keeper, [
      [l1, [500, 500]],
      [l2, [600, 600]],
    ], { collateralQty: 4_000n });
    expect(loan.clearing).toEqual({ kind: "clear", rateBps: 600, accepted: 4, takeAtRate: 2 });
    expect(loan.funded).toBe(4);
    const vault0 = await readVault(dv.d, dv.env, loan.loanId);
    const coupon = couponOf(LOT, 600, BigInt(T.interval));
    const owed = due(T.periods, T.periods, 4, coupon, LOT);

    await send(() => repay(dv.d, borrower, loan.loanId, owed, { kind: "key" }, dv.env), borrower);
    expect((await readVault(dv.d, dv.env, loan.loanId)).datum.paid).toBe(owed);
    // The vault already holds everything owed: release before maturity.
    await send(() => releaseCollateral(dv.d, borrower, loan.loanId, { kind: "key" }, dv.env), borrower);
    expect((await readCollateral(dv.d, dv.env, loan.loanId)).datum.phase).toEqual({ kind: "Released" });
    expect(quantity(await utxosAt(borrower.address), loan.collateralUnit)).toBe(4_000n);

    const vaultFull = lovelace([(await readVault(dv.d, dv.env, loan.loanId)).utxo]);
    const redeemedSoFar = async () => vaultFull - lovelace([(await readVault(dv.d, dv.env, loan.loanId)).utxo]);
    const claimAll = async (w: E2EWallet) => {
      for (const c of await certsOf(dv, w, loan.loanId)) await send(() => claimCoupon(dv.d, w, c.ref, dv.env), w);
    };
    const redeemAll = async (w: E2EWallet) => {
      // Both holders redeem in parallel against the one vault: rebuild on contention.
      await send(async () => redeemCoupons(dv.d, w, loan.loanId, await couponsOf(dv, w, loan.loanId), dv.env), w);
      expect(await couponsOf(dv, w, loan.loanId)).toHaveLength(0);
    };
    for (let k = 1; k <= T.periods; k++) {
      await waitUntil(loan.loanStart + k * T.interval);
      await Promise.all([l1, l2].map(async (w) => {
        await claimAll(w);
        expect((await certsOf(dv, w, loan.loanId)).map((c) => c.step)).toEqual([k, k]);
        await redeemAll(w);
      }));
      expect(await redeemedSoFar()).toBe(BigInt(k) * 4n * coupon);
    }
    // Graduation: each step-N certificate is retired for a principal coupon.
    await Promise.all([l1, l2].map(async (w) => {
      for (const c of await certsOf(dv, w, loan.loanId)) await send(() => graduate(dv.d, w, c.ref, dv.env), w);
      expect(await certsOf(dv, w, loan.loanId)).toHaveLength(0);
      await redeemAll(w);
    }));
    expect(await redeemedSoFar()).toBe(owed);
    // Everything paid in was paid out; the vault keeps its Close-time ADA.
    expect(lovelace([(await readVault(dv.d, dv.env, loan.loanId)).utxo])).toBe(lovelace([vault0.utxo]));
    expect(await rejects(sweepLeftover(dv.d, keeper, loan.loanId, dv.env))).toMatch(/not Defaulted/);
  });
});
