// Scenario 6: the borrower misses step 2. Step 1 is claimed and redeemed;
// after step 2's grace the keeper triggers the default. Step 2 fell due at
// or before defaulted_at, so its claim succeeds (spec §4.11) and the coupon
// redeems against whatever the vault holds; step 3 fell due after the
// default and its claim fails. Four recovers split 10_003 collateral tokens 2500, 2501,
// 2501, 2501, and the leftover sweep pays the borrower.
// Refusals (builder-side): default while step 1 is covered, claim k=3 after the
// default. Validator side: Aiken collateral.test.ak default_fails_when_paid_up /
// default_fails_within_grace, gilt_coupon_vault.test.ak claim_due_after_default_fails.

import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { parsePayoutTag } from "../gilt/datum.js";
import { claimCoupon, readCollateral, readVault, recover, redeemCoupons, repay, sweepLeftover, triggerDefault } from "../gilt/loan.js";
import { coupon as couponOf, due } from "../gilt/math.js";
import { certsOf, couponsOf, fundedLoan } from "./flow.js";
import {
  type Devnet,
  type E2EWallet,
  LOT,
  lovelace,
  outputsOf,
  quantity,
  rejects,
  SCENARIO_TIMEOUT_MS,
  send,
  setupDevnet,
  T,
  waitUntil,
} from "./harness.js";

describeDevnet("e2e 6: default", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  beforeAll(async () => {
    dv = await setupDevnet();
  }, SCENARIO_TIMEOUT_MS);

  it("claim k=1 works; default after grace; claim k=2 works and redeems from the vault; claim k=3 fails; 4 recovers", async () => {
    const { borrower, l1, l2, l3, keeper } = dv.wallets;
    const loan = await fundedLoan(dv, borrower, keeper, [
      [l1, [500, 500]],
      [l2, [600]],
      [l3, [600]],
    ], { collateralQty: 10_003n });
    expect(loan.funded).toBe(4);
    const coupon = couponOf(LOT, 600, BigInt(T.interval));
    await send(() => repay(dv.d, borrower, loan.loanId, due(1, T.periods, 4, coupon, LOT), { kind: "key" }, dv.env), borrower);
    // Step 1 is covered: nothing is overdue yet.
    expect(await rejects(triggerDefault(dv.d, keeper, loan.loanId, dv.env))).toMatch(/no step is overdue/);

    const holders: E2EWallet[] = [l1, l2, l3];
    await waitUntil(loan.loanStart + T.interval);
    await Promise.all(holders.map(async (w) => {
      for (const c of await certsOf(dv, w, loan.loanId)) await send(() => claimCoupon(dv.d, w, c.ref, dv.env), w);
      await send(async () => redeemCoupons(dv.d, w, loan.loanId, await couponsOf(dv, w, loan.loanId), dv.env), w);
    }));

    // Step 2 unpaid: default becomes possible after its grace.
    const eligible = loan.loanStart + 2 * T.interval + T.grace;
    await waitUntil(eligible);
    await send(() => triggerDefault(dv.d, keeper, loan.loanId, dv.env), keeper);
    const coll = (await readCollateral(dv.d, dv.env, loan.loanId)).datum.phase;
    expect(coll.kind).toBe("Defaulted");
    if (coll.kind !== "Defaulted") return;
    expect(coll.live).toBe(4);
    expect(coll.defaultedAt).toBeGreaterThanOrEqual(eligible);

    // Step 2 fell due before defaulted_at: the claim succeeds.
    const [l2Cert] = await certsOf(dv, l2, loan.loanId);
    await send(() => claimCoupon(dv.d, l2, l2Cert.ref, dv.env), l2);
    const [l2Step2] = await certsOf(dv, l2, loan.loanId);
    expect(l2Step2.step).toBe(2);
    // Redemption is first come, first served against what the vault holds
    // (spec §4.12/§4.15: it is not capped by `paid`). Step 1 was fully paid
    // out, so this coupon is paid from the vault's own min-ADA headroom.
    const v0 = lovelace([(await readVault(dv.d, dv.env, loan.loanId)).utxo]);
    await send(async () => redeemCoupons(dv.d, l2, loan.loanId, await couponsOf(dv, l2, loan.loanId), dv.env), l2);
    expect(v0 - lovelace([(await readVault(dv.d, dv.env, loan.loanId)).utxo])).toBe(coupon);
    // Step 3 falls due after defaulted_at: frozen.
    await waitUntil(loan.loanStart + 3 * T.interval);
    expect(await rejects(claimCoupon(dv.d, l2, l2Step2.ref, dv.env))).toMatch(/after the default/);

    // Recover: floor shares, the last takes the remainder.
    const shares: bigint[] = [];
    for (const w of [l1, l1, l2, l3]) {
      const [c] = await certsOf(dv, w, loan.loanId);
      const { hash } = await send(() => recover(dv.d, w, c.ref, dv.env), w);
      shares.push(quantity(await outputsOf(hash, w.address), loan.collateralUnit));
    }
    expect(shares).toEqual([2500n, 2501n, 2501n, 2501n]);
    expect((await readCollateral(dv.d, dv.env, loan.loanId)).datum.phase).toMatchObject({ kind: "Defaulted", live: 0 });

    // The leftover sweep pays the borrower, tagged with the vault input.
    const vault = await readVault(dv.d, dv.env, loan.loanId);
    await waitUntil(loan.loanStart + T.periods * T.interval + dv.params.sweepDelayMs);
    const { hash } = await send(() => sweepLeftover(dv.d, keeper, loan.loanId, dv.env), keeper);
    const paid = (await outputsOf(hash, borrower.address)).filter(
      (u) => u.output.plutusData && parsePayoutTag(u.output.plutusData).source.txHash === vault.utxo.input.txHash,
    );
    expect(lovelace(paid)).toBe(lovelace([vault.utxo]));
    expect(await rejects(readVault(dv.d, dv.env, loan.loanId))).toMatch(/not found/);
  });
});
