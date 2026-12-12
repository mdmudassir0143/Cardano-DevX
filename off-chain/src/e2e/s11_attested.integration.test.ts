// Scenario 11 (Midnight add-on): Settings `require_attestation = true` with a
// key attestor. The attestor sees a verified proof event from a mocked Midnight
// indexer (no Midnight network in the devnet run) and mints the eligibility
// token on the devnet with its own key; scenario 1's happy path then runs on
// an auction created with that token.
// Refusals, each also hand-built past the builder's pre-check (spoofed Settings
// datum in the builder's view) and rejected by the node (auction policy):
//   - CreateAuction without the token;
//   - CreateAuction with a look-alike token the borrower minted under its own key.

import { mint, output, serializeData } from "@meshsdk/core";
import { settingsDatumToData } from "@contracts-library/meshjs";
import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { createAuction, type TermsInput } from "../gilt/auction.js";
import { attestationUnit, attestorPass, type AttestorState, checkSettingsAttestor, midnightIndexer, mintedFromChain } from "../gilt/attestor.js";
import { type GiltParams, protocolSettingsToData } from "../gilt/datum.js";
import { blake2b256 } from "../gilt/hash.js";
import { fee } from "../gilt/math.js";
import { buildTx } from "../gilt/tx.js";
import { close, commitAndReveal, createLoan, crankUntilIdle, phaseOf } from "./flow.js";
import {
  type Devnet,
  type E2EWallet,
  fundedWallet,
  LOT,
  lovelace,
  mintTestToken,
  nodeRejects,
  now,
  quantity,
  rejects,
  SCENARIO_TIMEOUT_MS,
  SCRIPT_FAILURE,
  send,
  setupDevnet,
  spoofedEnv,
  T,
  utxosAt,
} from "./harness.js";

const CONTRACT = "c0".repeat(32);

/** A Midnight indexer double whose latest `attest` call marks `credentials` eligible. */
function mockedMidnight(credentials: string[]) {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        data: {
          contractAction: {
            __typename: "ContractCall",
            address: CONTRACT,
            state: "5ea7",
            entryPoint: "attest",
            transaction: { __typename: "RegularTransaction", hash: "77".repeat(32), block: { height: 7 }, transactionResult: { status: "SUCCESS" } },
          },
        },
      }),
      { status: 200 },
    )) as unknown as typeof fetch;
  return {
    indexer: midnightIndexer("https://midnight.mock/api/v4/graphql", fetchImpl),
    decode: () => credentials.map((hash) => ({ hash, kind: "key" as const })),
  };
}

describeDevnet("e2e 11: attested borrower (Midnight add-on)", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  let attestor: E2EWallet;
  const params: Partial<GiltParams> = { requireAttestation: true };

  beforeAll(async () => {
    dv = await setupDevnet({
      params,
      beforeDeploy: async ({ provider }) => {
        attestor = await fundedWallet(provider, "attestor", [100]);
        params.attestor = { kind: "key", hash: attestor.keyHash };
      },
    });
  }, SCENARIO_TIMEOUT_MS);

  /** The builder's view with Settings replaced by `over` (the node still reads the real one). */
  function settingsSpoof(over: Partial<GiltParams>) {
    const settingsUnit = dv.d.settingsPolicy + dv.d.settings.settingsTokenName;
    const datum = serializeData(settingsDatumToData({ current: protocolSettingsToData({ ...dv.params, ...over }), next: null, nextApply: null }));
    return spoofedEnv(dv.env, (u) =>
      u.output.amount.some((a) => a.unit === settingsUnit) ? { ...u, output: { ...u.output, plutusData: datum, dataHash: blake2b256(datum) } } : u,
    );
  }

  async function freshTerms(w: E2EWallet): Promise<TermsInput> {
    const unit = await mintTestToken(w, `ATTCOLL${Math.floor(Math.random() * 1e6)}`, 10n, dv.env);
    const t0 = await now();
    return {
      payout: w.address,
      lot: LOT,
      targetLots: 4,
      minFillLots: 2,
      maxRateBps: 2000,
      intervalMs: T.interval,
      periods: T.periods,
      graceMs: T.grace,
      fundingWindowMs: T.funding,
      commitDeadline: t0 + T.commit,
      revealDeadline: t0 + T.commit + T.reveal,
      collateral: { policy: unit.slice(0, 56), name: unit.slice(56), quantity: 10n },
    };
  }

  it("11: create fails without the attestor's token; the attestor mints after a verified proof; scenario 1 runs", async () => {
    const { borrower, l1, l2, l3, keeper } = dv.wallets;
    expect(dv.params.requireAttestation).toBe(true);
    await checkSettingsAttestor(dv.d, attestor.keyHash, dv.env);

    // --- Without a token: refused by the builder, and by the node past it.
    const terms = await freshTerms(borrower);
    expect(await rejects(createAuction(dv.d, borrower, terms, { kind: "key" }, dv.env))).toMatch(/attestation/);
    const noToken = await createAuction(dv.d, borrower, terms, { kind: "key" }, settingsSpoof({ requireAttestation: false }));
    const r1 = await nodeRejects(noToken, borrower);
    console.log(`[node] no token: ${r1.slice(0, 300)}`);
    expect(r1).toMatch(SCRIPT_FAILURE);

    // --- A look-alike token under the borrower's own sig policy: refused by the builder and the node.
    const own = { kind: "key" as const, hash: borrower.keyHash };
    const fakeUnit = attestationUnit(own, own);
    await send(async () => {
      const built = await buildTx(dv.env, borrower, [
        mint.native({ script: { type: "sig", keyHash: borrower.keyHash }, assets: { [borrower.keyHash]: 1n } }),
        output({ address: borrower.address, value: { [fakeUnit]: 1n } }),
      ]);
      return { txHex: built.tx, txHash: built.txHash, built };
    }, borrower);
    const fakeUtxo = (await utxosAt(borrower.address)).find((u) => u.output.amount.some((a) => a.unit === fakeUnit))!;
    const fakeTerms = { ...terms, attestation: { policy: fakeUnit.slice(0, 56), name: fakeUnit.slice(56) }, attestationUtxo: fakeUtxo };
    expect(await rejects(createAuction(dv.d, borrower, fakeTerms, { kind: "key" }, dv.env))).toMatch(/Settings attestor policy/);
    const forged = await createAuction(dv.d, borrower, fakeTerms, { kind: "key" }, settingsSpoof({ attestor: own }));
    const r2 = await nodeRejects(forged, borrower);
    console.log(`[node] self-minted token: ${r2.slice(0, 300)}`);
    expect(r2).toMatch(SCRIPT_FAILURE);

    // --- The attestor: nothing eligible yet -> no mint; a verified proof for the borrower -> one token.
    const state: AttestorState = { minted: new Set() };
    const submit = async (r: { txHex: string; txHash: string }) => {
      const { hash } = await send(async () => r as never, attestor);
      return hash;
    };
    const none = mockedMidnight([]);
    expect((await attestorPass({ contractAddress: CONTRACT, ...none, env: dv.env, attestor, submit }, state)).minted).toEqual([]);
    const midnight = mockedMidnight([borrower.keyHash]);
    const pass = await attestorPass({ contractAddress: CONTRACT, ...midnight, env: dv.env, attestor, submit }, state);
    expect(pass.errors).toEqual([]);
    expect(pass.minted).toEqual([borrower.keyHash]);
    const unit = attestationUnit({ kind: "key", hash: attestor.keyHash }, own);
    const tokenUtxos = await utxosAt(borrower.enterpriseAddress);
    expect(quantity(tokenUtxos, unit)).toBe(1n);
    // A restarted attestor seeds its state from the chain (assets under its policy).
    const seeded = await mintedFromChain(dv.env, attestor);
    console.log(`[attestor] minted per chain: ${[...seeded].join(",") || "(none: provider lists no policy assets)"}`);
    expect([...seeded]).toEqual([borrower.keyHash]);
    // Idempotent: the same event again mints nothing.
    expect((await attestorPass({ contractAddress: CONTRACT, ...midnight, env: dv.env, attestor, submit }, state)).minted).toEqual([]);

    // --- Scenario 1 with the token.
    const tokenUtxo = tokenUtxos.find((u) => u.output.amount.some((a) => a.unit === unit))!;
    const loan = await createLoan(dv, borrower, {
      over: { attestation: { policy: unit.slice(0, 56), name: unit.slice(56) }, attestationUtxo: tokenUtxo },
    });
    expect((await phaseOf(dv, loan.loanId)).kind).toBe("Bidding");
    // The token is not consumed: it is back in the borrower's wallet, reusable.
    expect(quantity(await utxosAt(borrower.address), unit)).toBe(1n);

    await commitAndReveal(dv, loan, [
      [l1, [500, 600, 700]],
      [l2, [800, 800]],
      [l3, [1500]],
    ]);
    const before = lovelace(await utxosAt(borrower.address));
    expect(await close(dv, keeper, loan)).toEqual({ kind: "clear", rateBps: 800, accepted: 4, takeAtRate: 1 });
    const passes = await crankUntilIdle(dv, keeper, loan);
    expect(passes.flatMap((p) => p.funded)).toHaveLength(4);
    expect(passes.flatMap((p) => p.refunded)).toHaveLength(2);
    expect(lovelace(await utxosAt(borrower.address)) - before).toBe(4n * (LOT - fee(LOT, dv.params.feeBps)));
  });
});
