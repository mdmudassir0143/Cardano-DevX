// Scenario 7: a certificate changes hands mid-loan. The new holder claims
// step 2; the old holder can no longer claim: the builder refuses (holder
// pre-check), and a hand-built claim that bypasses it is rejected by the
// node in phase 2 (the CIP-113 transfer path requires the holder's stake key).

import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { certAddress, claimCoupon, transferCert } from "../gilt/loan.js";
import { certsOf, couponsOf, fundedLoan } from "./flow.js";
import { type Devnet, nodeRejects, rejects, SCRIPT_FAILURE, spoofedEnv, SCENARIO_TIMEOUT_MS, send, setupDevnet, T, waitUntil } from "./harness.js";

describeDevnet("e2e 7: transfer", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  beforeAll(async () => {
    dv = await setupDevnet();
  }, SCENARIO_TIMEOUT_MS);

  it("the new holder claims k=2; the old holder's claim fails", async () => {
    const { borrower, l1, l2, l3, keeper } = dv.wallets;
    const loan = await fundedLoan(dv, borrower, keeper, [[l1, [500]], [l2, [600]]]);
    expect(loan.funded).toBe(2);

    await waitUntil(loan.loanStart + T.interval);
    const [c0] = await certsOf(dv, l1, loan.loanId);
    await send(() => claimCoupon(dv.d, l1, c0.ref, dv.env), l1);
    const [c1] = await certsOf(dv, l1, loan.loanId);
    expect(c1.step).toBe(1);
    const { hash } = await send(() => transferCert(dv.d, l1, c1.ref, l3.keyHash, dv.env), l1);
    expect(await certsOf(dv, l1, loan.loanId)).toHaveLength(0);
    const [moved] = await certsOf(dv, l3, loan.loanId);
    expect(moved).toEqual({ ref: { txHash: hash, outputIndex: moved.ref.outputIndex }, step: 1 });

    await waitUntil(loan.loanStart + 2 * T.interval);
    expect(await rejects(claimCoupon(dv.d, l1, moved.ref, dv.env))).toMatch(/not by this wallet/);
    // Bypass the pre-check: build the claim against a view in which the
    // certificate still sits at l1's stake (continuation to l1, l1 signs).
    // The node validates the real input, held by l3, and rejects the scripts.
    const l1CertAddr = certAddress(dv.d, { kind: "key", hash: l1.keyHash }, 0);
    const spoof = spoofedEnv(dv.env, (u) =>
      u.input.txHash === moved.ref.txHash && u.input.outputIndex === moved.ref.outputIndex
        ? { ...u, output: { ...u.output, address: l1CertAddr } }
        : u,
    );
    const forged = await claimCoupon(dv.d, l1, moved.ref, spoof);
    const rejection = await nodeRejects(forged, l1);
    console.log(`[node] ${rejection.slice(0, 400)}`);
    expect(rejection).toMatch(SCRIPT_FAILURE);
    await send(() => claimCoupon(dv.d, l3, moved.ref, dv.env), l3);
    expect((await certsOf(dv, l3, loan.loanId))[0].step).toBe(2);
    expect(await couponsOf(dv, l3, loan.loanId)).toHaveLength(1);
    expect(await couponsOf(dv, l1, loan.loanId)).toHaveLength(1); // its step-1 coupon
  });
});
