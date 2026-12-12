// Scripted happy path on a devnet (`just -f off-chain/Justfile demo devnet`):
// a fresh deployment and funded wallets (as the e2e scenarios), then
// scenario 1 (sealed bids, clearing with a marginal tie, funding) followed
// by scenario 5 (full repayment, coupons k = 1..N, graduation, release).
// Prints each step; takes a few minutes of chain time.

import { claimCoupon, graduate, readCollateral, readVault, redeemCoupons, releaseCollateral, repay } from "../gilt/loan.js";
import { coupon as couponOf, due } from "../gilt/math.js";
import { certsOf, close, commitAndReveal, couponsOf, createLoan, crankUntilIdle } from "./flow.js";
import { type E2EWallet, INDEXER_URL, LOT, lovelace, send, setupDevnet, T, utxosAt, waitUntil } from "./harness.js";

const ada = (l: bigint) => `${(Number(l) / 1e6).toFixed(6)} ADA`;

export async function runDemo(log: (s: string) => void = console.log): Promise<void> {
  if (!INDEXER_URL) throw new Error("demo needs a devnet: start one with `just -f devnet/Justfile dev` (writes INDEXER_URL)");
  log("deploying Gilt (CIP-113 core, Settings, manifest, registration, reference scripts) ...");
  const dv = await setupDevnet();
  const { borrower, l1, l2, l3, keeper } = dv.wallets;
  log(`deployed; cip_policy ${dv.d.scripts.hashes.cipPolicy}`);

  const loan = await createLoan(dv, borrower, { collateralQty: 1_000n });
  log(`auction ${loan.loanId}: lot ${ada(LOT)}, target 4, min fill 2, max 2000 bps, ${T.periods} periods of ${T.interval / 1000}s`);
  log("sealed bids: l1 500/600/700, l2 800/800, l3 1500; waiting for the commit deadline, then revealing ...");
  await commitAndReveal(dv, loan, [
    [l1, [500, 600, 700]],
    [l2, [800, 800]],
    [l3, [1500]],
  ]);
  const clearing = await close(dv, keeper, loan);
  log(`closed: ${JSON.stringify(clearing)}`);
  const passes = await crankUntilIdle(dv, keeper, loan);
  log(`keeper: funded ${passes.flatMap((p) => p.funded).length}, refunded ${passes.flatMap((p) => p.refunded).length}`);
  const coll = await readCollateral(dv.d, dv.env, loan.loanId);
  if (coll.datum.phase.kind !== "Locked" || clearing.kind !== "clear") throw new Error("the loan did not fund");
  const funded = coll.datum.phase.funded;

  const coupon = couponOf(LOT, clearing.rateBps, BigInt(T.interval));
  const owed = due(T.periods, T.periods, funded, coupon, LOT);
  await send(() => repay(dv.d, borrower, loan.loanId, owed, { kind: "key" }, dv.env), borrower);
  log(`borrower repaid due(${T.periods}) = ${owed} lovelace on ${funded} funded lots`);
  await send(() => releaseCollateral(dv.d, borrower, loan.loanId, { kind: "key" }, dv.env), borrower);
  log("collateral released to the borrower");

  const holders: E2EWallet[] = [l1, l2];
  const redeemAll = async (w: E2EWallet) => {
    const coupons = await couponsOf(dv, w, loan.loanId);
    if (coupons.length > 0) await send(() => redeemCoupons(dv.d, w, loan.loanId, coupons, dv.env), w);
  };
  for (let k = 1; k <= T.periods; k++) {
    await waitUntil(loan.loanStart + k * T.interval);
    for (const w of holders) {
      for (const c of await certsOf(dv, w, loan.loanId)) await send(() => claimCoupon(dv.d, w, c.ref, dv.env), w);
      await redeemAll(w);
    }
    log(`step ${k}: coupons claimed and redeemed (vault ${ada(lovelace([(await readVault(dv.d, dv.env, loan.loanId)).utxo]))})`);
  }
  for (const w of holders) {
    for (const c of await certsOf(dv, w, loan.loanId)) await send(() => graduate(dv.d, w, c.ref, dv.env), w);
    await redeemAll(w);
  }
  log(`graduated: principal redeemed; l1 now holds ${ada(lovelace(await utxosAt(l1.address)))}`);
  log("demo complete");
}
