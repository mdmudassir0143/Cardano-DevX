// Scenario 8: a smart-wallet borrower (spec §4.17 Demo 1). The library smart
// wallet's M-of-N is a 2-of-3 council; `borrower = Script(wallet_auth)`.
// Create and Release run through `wallet_auth` (the wallet UTxO spent with
// the library `Spend`, two members signing). Principal lands at the
// council's native 2-of-3 address and `sweepToWallet` moves it into the
// wallet with a library `Deposit`; part of the repayment leaves the wallet
// through its M-of-N `Spend`.
// Refusals: none asserted here (positive paths only).

import {
  launchParts,
  SETTINGS_TOKEN_NAME,
  type SettingsParams,
  settingsScript,
  settingsScriptAddress,
  smartWalletScript,
  smartWalletScriptAddress,
  walletConfigToData,
  walletMintParts,
  type WalletParams,
} from "@contracts-library/meshjs";
import { type PlutusScript, resolveScriptHash, type UTxO } from "@meshsdk/core";
import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { type SmartWalletAuth } from "../gilt/auction.js";
import { fee, coupon as couponOf, due } from "../gilt/math.js";
import { readCollateral, readVault, releaseCollateral, repay } from "../gilt/loan.js";
import { buildTx, readAuction } from "../gilt/tx.js";
import { councilAddress, councilScript, sweepToWallet } from "../gilt/wallet.js";
import { close, commitAndReveal, createLoan, crankUntilIdle } from "./flow.js";
import {
  type Devnet,
  LOT,
  lovelace,
  quantity,
  SCENARIO_TIMEOUT_MS,
  send,
  setupDevnet,
  T,
  utxosAt,
} from "./harness.js";

const WALLET_TOKEN_NAME = Buffer.from("GILT-WALLET").toString("hex");

describeDevnet("e2e 8: smart-wallet borrower", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  let walletScript: PlutusScript;
  let walletAddr: string;
  let walletUnit: string;
  let walletSettings: UTxO;

  beforeAll(async () => {
    dv = await setupDevnet({
      // The wallet policy must be known before the deploy (wallet_auth is
      // parameterized by it, and the manifest pins nothing per loan).
      beforeDeploy: async ({ env, wallets: w }) => {
        const { borrower, c1, c2, c3 } = w;
        const pure = (await borrower.wallet.getUtxos()).filter((u) => u.output.amount.length === 1);
        const settingsSeed = pure[0];
        const sp: SettingsParams = {
          seedUtxo: settingsSeed.input,
          proposeAuth: { kind: "key", hash: borrower.keyHash },
          applyAuth: { kind: "key", hash: borrower.keyHash },
          applyDelay: 0,
          settingsTokenName: SETTINGS_TOKEN_NAME,
        };
        const settings = settingsScript(sp);
        await send(async () => {
          const built = await buildTx(env, borrower, launchParts({
            script: settings,
            seedUtxo: settingsSeed,
            datum: { current: walletConfigToData({ members: [c1.keyHash, c2.keyHash, c3.keyHash], threshold: 2 }), next: null, nextApply: null },
            applyAuth: sp.applyAuth,
            networkId: 0,
            minUtxoLovelace: 5_000_000n,
          }));
          return { txHex: built.tx, txHash: built.txHash, built };
        }, borrower);
        const settingsAddr = settingsScriptAddress(settings, 0);
        walletSettings = (await utxosAt(settingsAddr))[0];

        const walletSeed = (await borrower.wallet.getUtxos()).filter((u) => u.output.amount.length === 1)[0];
        const wp: WalletParams = {
          seedUtxo: walletSeed.input,
          settingsPolicy: resolveScriptHash(settings.code, settings.version),
          settingsTokenName: SETTINGS_TOKEN_NAME,
          walletTokenName: WALLET_TOKEN_NAME,
          admin: { kind: "key", hash: borrower.keyHash },
        };
        walletScript = smartWalletScript(wp);
        walletAddr = smartWalletScriptAddress(walletScript, 0);
        const policy = resolveScriptHash(walletScript.code, walletScript.version);
        walletUnit = policy + WALLET_TOKEN_NAME;
        await send(async () => {
          const built = await buildTx(env, borrower, walletMintParts({
            script: walletScript,
            walletTokenName: WALLET_TOKEN_NAME,
            seedUtxo: walletSeed,
            datum: { spenders: [], depositors: [] },
            admin: { kind: "key", hash: borrower.keyHash },
            networkId: 0,
          }));
          return { txHex: built.tx, txHash: built.txHash, built };
        }, borrower);
        return { walletPolicy: policy };
      },
    });
  }, SCENARIO_TIMEOUT_MS);

  const walletUtxo = async () => {
    const u = (await utxosAt(walletAddr)).find((x) => x.output.amount.some((a) => a.unit === walletUnit));
    if (!u) throw new Error("wallet UTxO not found");
    return u;
  };
  const auth = async (): Promise<SmartWalletAuth> => ({
    kind: "smartWallet",
    walletUtxo: await walletUtxo(),
    members: [dv.wallets.c1.keyHash, dv.wallets.c2.keyHash],
    script: walletScript,
    settingsUtxo: walletSettings,
  });

  it("create and release through wallet_auth; principal at the council address, then swept into the wallet", async () => {
    const { borrower, l1, keeper, c1, c2, c3 } = dv.wallets;
    const council = councilScript([c1.keyHash, c2.keyHash, c3.keyHash], 2);
    const councilAddr = councilAddress(council, 0);
    const walletAuthHash = resolveScriptHash(dv.d.scripts.walletAuth(dv.d.adapters.walletPolicy!).code, "V3");

    const loan = await createLoan(dv, borrower, {
      auth: await auth(),
      signers: [c1, c2],
      collateralQty: 2_000n,
      over: { payout: councilAddr },
    });
    // The borrower credential is the adapter; the wallet is unchanged.
    const a = await readAuction(dv.d, dv.env, loan.loanId);
    expect(a.datum.terms.borrower).toEqual({ kind: "script", hash: walletAuthHash });
    expect(lovelace([await walletUtxo()])).toBeGreaterThan(0n);

    await commitAndReveal(dv, loan, [[l1, [500, 500]]]);
    const clearing = await close(dv, keeper, loan);
    expect(clearing).toEqual({ kind: "clear", rateBps: 500, accepted: 2, takeAtRate: 2 });
    const passes = await crankUntilIdle(dv, keeper, loan);
    expect(passes.flatMap((p) => p.funded)).toHaveLength(2);

    // Principal sits at the council's native-script address.
    const principal = await utxosAt(councilAddr);
    expect(principal).toHaveLength(2);
    expect(lovelace(principal)).toBe(2n * (LOT - fee(LOT, dv.params.feeBps)));

    // Sweep it into the smart wallet (library Deposit, 2 of 3 sign).
    const before = lovelace([await walletUtxo()]);
    await send(async () => sweepToWallet(dv.d, [c1, c2, c3], await walletUtxo(), await utxosAt(councilAddr), { walletScript }, dv.env), c1, c2);
    expect(await utxosAt(councilAddr)).toHaveLength(0);
    expect(lovelace([await walletUtxo()]) - before).toBe(lovelace(principal));

    // Repay: 10 ADA out of the wallet through its M-of-N Spend, the rest from the borrower key.
    const owed = due(T.periods, T.periods, 2, couponOf(LOT, 500, BigInt(T.interval)), LOT);
    const fromWallet = 10_000_000n;
    const w0 = lovelace([await walletUtxo()]);
    await send(async () => repay(dv.d, c1, loan.loanId, fromWallet, await auth(), dv.env), c1, c2);
    expect(w0 - lovelace([await walletUtxo()])).toBe(fromWallet);
    await send(() => repay(dv.d, borrower, loan.loanId, owed - fromWallet, undefined, dv.env), borrower);
    expect((await readVault(dv.d, dv.env, loan.loanId)).datum.paid).toBe(owed);

    // Release through wallet_auth: the collateral goes to the council payout.
    await send(async () => releaseCollateral(dv.d, c1, loan.loanId, await auth(), dv.env), c1, c2);
    expect((await readCollateral(dv.d, dv.env, loan.loanId)).datum.phase).toEqual({ kind: "Released" });
    expect(quantity(await utxosAt(councilAddr), loan.collateralUnit)).toBe(2_000n);
    await send(async () => sweepToWallet(dv.d, [c1, c2, c3], await walletUtxo(), await utxosAt(councilAddr), { walletScript }, dv.env), c1, c2);
    expect(quantity([await walletUtxo()], loan.collateralUnit)).toBe(2_000n);
  });
});
