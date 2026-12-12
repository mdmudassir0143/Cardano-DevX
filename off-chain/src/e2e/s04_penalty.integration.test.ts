// Scenario 4: one bid is never revealed. After the reveal deadline it
// settles: the lender gets the bid back less the penalty, the borrower
// (payout) gets the penalty, each tagged with the bid.

import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { parsePayoutTag } from "../gilt/datum.js";
import { penalty } from "../gilt/math.js";
import { settleUnrevealed } from "../gilt/loan.js";
import { bidsOf, close, commit, createLoan, crankUntilIdle, forLoan, reveal } from "./flow.js";
import { type Devnet, LOT, lovelace, outputsOf, SCENARIO_TIMEOUT_MS, send, setupDevnet, utxosAt, waitUntil } from "./harness.js";

describeDevnet("e2e 4: unrevealed bid", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  beforeAll(async () => {
    dv = await setupDevnet();
  }, SCENARIO_TIMEOUT_MS);

  it("the lender gets lot - penalty, the borrower the penalty", async () => {
    const { borrower, l1, l2, keeper } = dv.wallets;
    const loan = await createLoan(dv, borrower);
    const [b1, b2] = await Promise.all([commit(dv, l1, loan, [500, 500]), commit(dv, l2, loan, [600])]);
    forLoan(loan.loanId, b1);
    await waitUntil(loan.commitDeadline);
    await reveal(dv, b1); // l2 never reveals
    const clearing = await close(dv, keeper, loan);
    expect(clearing).toEqual({ kind: "clear", rateBps: 500, accepted: 2, takeAtRate: 2 });

    const sealed = (await bidsOf(dv, loan.loanId)).find((b) => b.datum.state.kind === "Sealed")!;
    expect(sealed.ref).toEqual(b2[0].outRef);
    const l2Before = lovelace(await utxosAt(l2.address));
    const { hash } = await send(() => settleUnrevealed(dv.d, keeper, sealed.ref, dv.env), keeper);
    const pen = penalty(LOT, dv.params.penaltyBps);
    const bidLovelace = LOT + 2_000_000n;
    expect(lovelace(await utxosAt(l2.address)) - l2Before).toBe(bidLovelace - pen);
    expect(bidLovelace - pen).toBeGreaterThanOrEqual(LOT - pen);
    const toBorrower = (await outputsOf(hash, borrower.address)).filter(
      (u) => u.output.plutusData && parsePayoutTag(u.output.plutusData).source.txHash === sealed.ref.txHash,
    );
    expect(lovelace(toBorrower)).toBe(pen);

    const passes = await crankUntilIdle(dv, keeper, loan);
    expect(passes.flatMap((p) => p.funded)).toHaveLength(2);
    expect(await bidsOf(dv, loan.loanId)).toHaveLength(0);
  });
});
