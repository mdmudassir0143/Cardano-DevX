// Scenario 1: happy path (clearing, marginal tie, funding) and 1b
// (undersubscribed: every revealed lot wins at the highest rate).
// Refusals: none asserted here (positive paths only).

import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { fee } from "../gilt/math.js";
import { readCollateral } from "../gilt/loan.js";
import { close, commitAndReveal, createLoan, crankUntilIdle, bidsOf, phaseOf } from "./flow.js";
import { type Devnet, LOT, lovelace, SCENARIO_TIMEOUT_MS, setupDevnet, utxosAt } from "./harness.js";

describeDevnet("e2e 1: happy path", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  beforeAll(async () => {
    dv = await setupDevnet();
  }, SCENARIO_TIMEOUT_MS);

  it.concurrent("1: clears {800, 4, 1}; the first-revealed 800 of l2 wins, its second refunds; funded = 4", async () => {
    const { borrower, l1, l2, l3, keeper } = dv.wallets;
    const loan = await createLoan(dv, borrower);
    // l1's three lots sit below 800, so the marginal take at 800 is one lot:
    // l2's two 800 bids tie and only the first in outref order wins.
    await commitAndReveal(dv, loan, [
      [l1, [500, 600, 700]],
      [l2, [800, 800]],
      [l3, [1500]],
    ]);
    const before = lovelace(await utxosAt(borrower.address));
    const l2Before = lovelace(await utxosAt(l2.address));

    const clearing = await close(dv, keeper, loan);
    expect(clearing).toEqual({ kind: "clear", rateBps: 800, accepted: 4, takeAtRate: 1 });
    const revealed = await bidsOf(dv, loan.loanId);
    const l2Bids = revealed.filter((b) => b.datum.owner.hash === l2.keyHash);
    expect(l2Bids.map((b) => (b.datum.state.kind === "Revealed" ? b.datum.state.seq : -1)).sort()).toEqual([0, 1]);
    const l2Loser = l2Bids.find((b) => b.datum.state.kind === "Revealed" && b.datum.state.seq === 1)!;

    const passes = await crankUntilIdle(dv, keeper, loan);
    const funded = passes.flatMap((p) => p.funded);
    const refunded = passes.flatMap((p) => p.refunded);
    expect(funded).toHaveLength(4);
    // Budget record for the report: size and execution units of every crank transaction.
    for (const t of passes.flatMap((p) => p.txs)) {
      console.log(`[budget] crank tx ${t.txHash}: ${t.txHex.length / 2} bytes, exUnits ${JSON.stringify(t.built.exUnits, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}`);
    }
    expect(refunded).toContain(`${l2Loser.ref.txHash}#${l2Loser.ref.outputIndex}`);
    expect(refunded).toHaveLength(2); // l2's second 800 and l3's 1500

    const coll = await readCollateral(dv.d, dv.env, loan.loanId);
    expect(coll.datum.phase).toEqual({ kind: "Locked", funded: 4 });
    const after = lovelace(await utxosAt(borrower.address));
    expect(after - before).toBe(4n * (LOT - fee(LOT, dv.params.feeBps)));
    // l2 got its losing bid back in full (lot + the 2 ADA bid margin).
    expect(lovelace(await utxosAt(l2.address)) - l2Before).toBe(LOT + 2_000_000n);
    expect(await bidsOf(dv, loan.loanId)).toHaveLength(0);
  });

  it.concurrent("1b: undersubscribed: 3 lots revealed, target 4 -> all win at the highest rate", async () => {
    const { c1: borrower, c2, c3 } = dv.wallets;
    const loan = await createLoan(dv, borrower);
    await commitAndReveal(dv, loan, [
      [c2, [500, 800]],
      [c3, [1000]],
    ]);
    const clearing = await close(dv, c3, loan);
    expect(clearing).toEqual({ kind: "clear", rateBps: 1000, accepted: 3, takeAtRate: 1 });
    const phase = await phaseOf(dv, loan.loanId);
    expect(phase.kind).toBe("Settled");
    const passes = await crankUntilIdle(dv, c3, loan);
    expect(passes.flatMap((p) => p.funded)).toHaveLength(3);
    expect(passes.flatMap((p) => p.refunded)).toHaveLength(0);
    const coll = await readCollateral(dv.d, dv.env, loan.loanId);
    expect(coll.datum.phase).toEqual({ kind: "Locked", funded: 3 });
  });
});
