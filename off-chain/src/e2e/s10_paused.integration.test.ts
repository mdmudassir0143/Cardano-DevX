// Scenario 10: the protocol is paused through Settings. Pause blocks only
// CreateAuction and bid commits (spec G19): every exit still works (cancel,
// refund, repay, claim, default, recover). Both refusals are asserted at the
// builder (pause pre-check); CreateAuction is also hand-built past the
// pre-check and rejected by the node (auction policy). The commit refusal's
// validator side is Aiken `bid.test.ak: mint_bid_fails_when_paused`.

import { applyParts, proposeParts, settingsDatumToData, settingsTypedScript } from "@contracts-library/meshjs";
import { deserializeDatum, type PartEntry, serializeData } from "@meshsdk/core";
import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { cancelAuction, commitBids, createAuction } from "../gilt/auction.js";
import { protocolSettingsToData } from "../gilt/datum.js";
import { blake2b256 } from "../gilt/hash.js";
import { claimCoupon, readCollateral, readVault, recover, repay, triggerDefault } from "../gilt/loan.js";
import { coupon as couponOf, due } from "../gilt/math.js";
import { buildTx, readSettings } from "../gilt/tx.js";
import { certsOf, commit, createLoan, crankUntilIdle, fundedLoan, salt } from "./flow.js";
import {
  type Devnet,
  LOT,
  lovelace,
  mintTestToken,
  nodeRejects,
  now,
  quantity,
  rejects,
  SCENARIO_TIMEOUT_MS,
  SCRIPT_FAILURE,
  spoofedEnv,
  send,
  setupDevnet,
  T,
  utxosAt,
  waitUntil,
} from "./harness.js";

describeDevnet("e2e 10: paused", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  beforeAll(async () => {
    dv = await setupDevnet();
  }, SCENARIO_TIMEOUT_MS);

  /** Propose and apply `paused = true` (keeper = Settings authority, apply delay 0). */
  async function pause(): Promise<void> {
    const { keeper } = dv.wallets;
    const script = settingsTypedScript(dv.d.settings);
    const auth = { kind: "key" as const, hash: keeper.keyHash };
    const cur = await readSettings(dv.d, dv.env);
    const current = protocolSettingsToData(cur.params);
    const next = protocolSettingsToData({ ...cur.params, paused: true });
    const built = (b: Awaited<ReturnType<typeof buildTx>>) => ({ txHex: b.tx, txHash: b.txHash, built: b });
    const validFrom = await now();
    await send(async () => built(await buildTx(dv.env, keeper, proposeParts({
      script,
      settingsUtxo: cur.utxo,
      datum: { current, next: null, nextApply: null },
      newValue: next,
      validFrom,
      proposeAuth: auth,
      applyDelay: 0,
      ttlMs: 10_000,
    }) as PartEntry[])), keeper);
    const proposed = await readSettings(dv.d, dv.env);
    const nextApply = validFrom + 10_000;
    await waitUntil(nextApply);
    const raw = deserializeDatum<{ fields: unknown[] }>(proposed.utxo.output.plutusData!);
    const na = (raw.fields[2] as { fields: { int: number }[] }).fields[0].int;
    await waitUntil(Number(na));
    await send(async () => built(await buildTx(dv.env, keeper, applyParts({
      script,
      settingsUtxo: proposed.utxo,
      datum: { current, next, nextApply: Number(na) },
      validFrom: await now(),
      applyAuth: auth,
    }) as PartEntry[])), keeper);
    expect((await readSettings(dv.d, dv.env)).params.paused).toBe(true);
  }

  it("createAuction and commitBids fail; refund, claim, repay and recover succeed", async () => {
    const { borrower, l1, l2, l3, keeper, c1, c2 } = dv.wallets;
    const loan = await fundedLoan(dv, borrower, keeper, [[l1, [500, 500]], [l2, [600]]], { collateralQty: 9n });
    expect(loan.funded).toBe(3);
    // A second auction still in its commit window when the pause lands.
    const open = await createLoan(dv, c1, { commitMs: 180_000 });
    await commit(dv, c2, open, [700, 800]);

    await pause();

    const t0 = await now();
    const fresh = { ...open.terms, payout: borrower.address, commitDeadline: t0 + T.commit, revealDeadline: t0 + T.commit + T.reveal };
    expect(await rejects(createAuction(dv.d, borrower, fresh, { kind: "key" }, dv.env))).toMatch(/paused/);
    // Bypass the pre-check: build against a view whose Settings datum says
    // unpaused. The node reads the real (paused) Settings and the auction
    // policy rejects the mint.
    const unit = await mintTestToken(borrower, "PAUSEDCOLL", 10n, dv.env);
    const settingsUnit = dv.d.settingsPolicy + dv.d.settings.settingsTokenName;
    const unpaused = serializeData(
      settingsDatumToData({ current: protocolSettingsToData({ ...dv.params, paused: false }), next: null, nextApply: null }),
    );
    const spoof = spoofedEnv(dv.env, (u) =>
      u.output.amount.some((a) => a.unit === settingsUnit) ? { ...u, output: { ...u.output, plutusData: unpaused, dataHash: blake2b256(unpaused) } } : u,
    );
    const forged = await createAuction(
      dv.d,
      borrower,
      { ...fresh, collateral: { policy: unit.slice(0, 56), name: unit.slice(56), quantity: 10n } },
      { kind: "key" },
      spoof,
    );
    const rejection = await nodeRejects(forged, borrower);
    console.log(`[node] ${rejection.slice(0, 400)}`);
    expect(rejection).toMatch(SCRIPT_FAILURE);
    expect(await rejects(commitBids(dv.d, l3, open.loanId, [{ rateBps: 500, salt: salt() }], dv.env))).toMatch(/paused/);

    // Exits: the borrower of the open auction cancels; its sealed bids refund in full.
    await send(() => cancelAuction(dv.d, c1, open.loanId, { kind: "key" }, dv.env), c1);
    const c2Before = lovelace(await utxosAt(c2.address));
    const passes = await crankUntilIdle(dv, keeper, open);
    expect(passes.flatMap((p) => p.refunded)).toHaveLength(2);
    expect(lovelace(await utxosAt(c2.address)) - c2Before).toBe(2n * (LOT + 2_000_000n));

    // Repay and claim on the running loan.
    const coupon = couponOf(LOT, 600, BigInt(T.interval));
    await send(() => repay(dv.d, borrower, loan.loanId, due(1, T.periods, 3, coupon, LOT), { kind: "key" }, dv.env), borrower);
    expect((await readVault(dv.d, dv.env, loan.loanId)).datum.paid).toBe(3n * coupon);
    await waitUntil(loan.loanStart + T.interval);
    const [c] = await certsOf(dv, l2, loan.loanId);
    await send(() => claimCoupon(dv.d, l2, c.ref, dv.env), l2);
    expect((await certsOf(dv, l2, loan.loanId))[0].step).toBe(1);

    // Default and recover.
    await waitUntil(loan.loanStart + 2 * T.interval + T.grace);
    await send(() => triggerDefault(dv.d, keeper, loan.loanId, dv.env), keeper);
    const [mine] = await certsOf(dv, l2, loan.loanId);
    await send(() => recover(dv.d, l2, mine.ref, dv.env), l2);
    expect(quantity(await utxosAt(l2.address), loan.collateralUnit)).toBe(3n);
    expect((await readCollateral(dv.d, dv.env, loan.loanId)).datum.phase).toMatchObject({ kind: "Defaulted", live: 2 });
    expect((await readSettings(dv.d, dv.env)).params.paused).toBe(true);
  });
});
