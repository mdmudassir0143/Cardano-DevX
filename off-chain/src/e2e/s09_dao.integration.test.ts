// Scenario 9: a DAO borrower (spec §4.17 Demo 2). A library DAO proposal
// whose single option is the Gilt effect for `GiltAction { None, cbor(seed) }`
// wins a vote; the create transaction ends the proposal (EndProposal, NFT
// burned), runs the effect's native withdraw-0 and the `dao_treasury`
// adapter, and mints the auction whose borrower is `Script(dao_treasury)`.
// The DAO lifecycle follows the library's own devnet e2e (contracts-library
// offchain/meshjs/e2e/test/dao.e2e.test.ts).
// Refusals: none asserted here (positive paths only).

import {
  acceptDraftParts,
  createProposalParts,
  createStakePositionParts,
  type DaoSettings,
  daoSettingsToData,
  endVotingStageParts,
  mintRedeemer,
  nftNameFromRef,
  type ProposalDatum,
  type ProposalThresholds,
  type ProposalTimingConfig,
  proposalScript,
  proposalScriptAddress,
  SETTINGS_TOKEN_NAME,
  settingsDatumToData,
  settingsScript,
  settingsScriptAddress,
  type StakePositionDatum,
  stakeScript,
  stakeScriptAddress,
  tallyParts,
  voteParts,
  voteScript,
  voteScriptAddress,
} from "@contracts-library/meshjs";
import { guard, mint, output, type PartEntry, type PlutusScript, resolveScriptHash, serializeData, spend, type UTxO } from "@meshsdk/core";
import { beforeAll, expect, it } from "vitest";

import { describeDevnet } from "./suite.js";

import { effectRegistrationParts, giltActionEffect } from "../gilt/dao.js";
import { outRefToData } from "../gilt/datum.js";
import { loanId as loanIdOf } from "../gilt/math.js";
import { buildTx, readAuction } from "../gilt/tx.js";
import { createLoan } from "./flow.js";
import {
  type Devnet,
  type E2EWallet,
  mintTestToken,
  now,
  outputsOf,
  quantity,
  SCENARIO_TIMEOUT_MS,
  send,
  setupDevnet,
  TEST_POLICY,
  utxosAt,
  waitUntil,
} from "./harness.js";

const STAKE_NAME = "stake";
const THRESHOLDS: ProposalThresholds = { create: 100_000n, cosign: 50_000n, accept: 100_000n, vote: 10_000n, execute: 200_000n };
const TIMINGS: ProposalTimingConfig = { draftLength: 10_000, votingLength: 10_000, tallyLength: 10_000 };
const CREATE_WINDOW_MS = 10_000;
const SLACK_MS = 2_000;

interface Dao {
  settingsUtxo: UTxO;
  stake: PlutusScript;
  proposal: PlutusScript;
  vote: PlutusScript;
}

const built = (b: Awaited<ReturnType<typeof buildTx>>) => ({ txHex: b.tx, txHash: b.txHash, built: b });

describeDevnet("e2e 9: DAO borrower", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let dv: Devnet;
  let dao: Dao;
  let stakeUnit: string;

  beforeAll(async () => {
    dv = await setupDevnet({
      // The proposal policy parameterizes dao_treasury, so the DAO exists first.
      beforeDeploy: async ({ env, wallets }) => {
        const { c1, c2, c3: admin } = wallets;
        stakeUnit = await mintTestToken(c1, STAKE_NAME, 1_000_000n, env);
        await mintTestToken(c2, STAKE_NAME, 1_000_000n, env);
        const seed = (await admin.wallet.getUtxos()).filter((u) => u.output.amount.length === 1)[0];
        const settings = settingsScript({
          seedUtxo: seed.input,
          proposeAuth: { kind: "key", hash: admin.keyHash },
          applyAuth: { kind: "key", hash: admin.keyHash },
          applyDelay: 0,
          settingsTokenName: SETTINGS_TOKEN_NAME,
        });
        const settingsPolicy = resolveScriptHash(settings.code, "V3");
        const params = { stakeTokenPolicy: TEST_POLICY, stakeTokenName: Buffer.from(STAKE_NAME).toString("hex"), settingsPolicy, settingsTokenName: SETTINGS_TOKEN_NAME };
        const stake = stakeScript(params);
        const proposal = proposalScript(params);
        const vote = voteScript(params);
        const daoSettings: DaoSettings = {
          thresholds: THRESHOLDS,
          timings: TIMINGS,
          stakeValidator: resolveScriptHash(stake.code, "V3"),
          proposalValidator: resolveScriptHash(proposal.code, "V3"),
          voteValidator: resolveScriptHash(vote.code, "V3"),
        };
        const { hash } = await send(async () =>
          built(await buildTx(env, admin, [
            spend.pubKey({ utxo: seed }),
            mint.plutus({ script: settings, redeemer: { data: mintRedeemer(0) }, assets: { [SETTINGS_TOKEN_NAME]: 1n } }),
            output({
              address: settingsScriptAddress(settings, 0),
              value: { lovelace: 5_000_000n, [settingsPolicy + SETTINGS_TOKEN_NAME]: 1n },
              datum: { type: "inline", data: settingsDatumToData({ current: daoSettingsToData(daoSettings), next: null, nextApply: null }) },
            }),
            guard.pubKey({ keyHash: admin.keyHash }),
          ])),
        admin);
        const [settingsUtxo] = await outputsOf(hash, settingsScriptAddress(settings, 0));
        dao = { settingsUtxo, stake, proposal, vote };
        return { proposalPolicy: resolveScriptHash(proposal.code, "V3") };
      },
    });
  }, SCENARIO_TIMEOUT_MS);

  const stakeDatum = (w: E2EWallet): StakePositionDatum => ({ owner: { kind: "key", hash: w.keyHash }, delegatee: null, locks: [] });
  const balance = (u: UTxO) => quantity([u], stakeUnit);

  async function stakePosition(w: E2EWallet, qty: bigint): Promise<UTxO> {
    const { hash } = await send(async () => {
      const utxos = await w.wallet.getUtxos();
      return built(await buildTx(dv.env, w, createStakePositionParts({
        script: dao.stake,
        seedUtxo: utxos.find((u) => u.output.amount.length === 1)!,
        owner: { keyHash: w.keyHash },
        datum: stakeDatum(w),
        stakedTokens: [{ unit: stakeUnit, quantity: qty.toString() }],
      }) as PartEntry[]));
    }, w);
    return (await outputsOf(hash, stakeScriptAddress(dao.stake, 0)))[0];
  }

  it("a proposal wins -> createAuction through dao_treasury", async () => {
    const { borrower, keeper, c1: owner, c2: voter } = dv.wallets;
    const policy = dv.d.adapters.proposalPolicy!;
    const adapterHash = resolveScriptHash(dv.d.scripts.daoTreasury(policy, null).code, "V3");

    // The borrower's seed UTxO, fixed before the vote: the vote binds cbor(seed).
    const collateral = await mintTestToken(borrower, "DAOCOLL", 1_000n, dv.env);
    const seed = (await borrower.wallet.getUtxos())
      .filter((u) => u.output.amount.length === 1)
      .sort((a, b) => (BigInt(a.output.amount[0].quantity) < BigInt(b.output.amount[0].quantity) ? 1 : -1))[0];
    const effect = giltActionEffect(adapterHash, { loanId: null, action: serializeData(outRefToData(seed.input)) });
    // The effect runs as a withdraw-0, so its reward account must exist.
    await send(async () => built(await buildTx(dv.env, keeper, [effectRegistrationParts(effect.hash, 0)])), keeper);

    // Stake, propose (single option: the Gilt effect), accept, vote, tally.
    const ownerStake = await stakePosition(owner, THRESHOLDS.create);
    const voterStake = await stakePosition(voter, THRESHOLDS.execute);
    const startTime = (await now()) + CREATE_WINDOW_MS;
    const tokenName = nftNameFromRef(ownerStake.input);
    const pd = (status: ProposalDatum["status"]): ProposalDatum => ({ thresholds: THRESHOLDS, timingConfig: TIMINGS, startTime, status, results: [effect.hash] });
    const proposalAddr = proposalScriptAddress(dao.proposal, 0);
    let { hash } = await send(async () => built(await buildTx(dv.env, owner, createProposalParts({
      proposalScript: dao.proposal,
      stakeScript: dao.stake,
      stakeUtxo: ownerStake,
      stakeDatum: { ...stakeDatum(owner), locks: [{ proposalId: tokenName, unlockTime: startTime + TIMINGS.draftLength, stake: balance(ownerStake) }] },
      settingsUtxo: dao.settingsUtxo,
      proposalDatum: pd({ kind: "Draft", cosigningStake: balance(ownerStake) }),
      validFrom: await now(),
      validUntil: startTime,
    }) as PartEntry[])), owner);
    let proposalUtxo = (await outputsOf(hash, proposalAddr))[0];

    ({ hash } = await send(async () => built(await buildTx(dv.env, owner, acceptDraftParts({
      script: dao.proposal,
      proposalUtxo,
      datum: pd({ kind: "Draft", cosigningStake: balance(ownerStake) }),
      validFrom: await now(),
      continuationDatum: pd({ kind: "Voting" }),
    }) as PartEntry[])), owner));
    proposalUtxo = (await outputsOf(hash, proposalAddr))[0];

    const votingEnd = startTime + TIMINGS.draftLength + TIMINGS.votingLength;
    ({ hash } = await send(async () => built(await buildTx(dv.env, voter, voteParts({
      voteScript: dao.vote,
      stakeScript: dao.stake,
      stakeUtxo: voterStake,
      stakeDatum: { ...stakeDatum(voter), locks: [{ proposalId: tokenName, unlockTime: votingEnd, stake: balance(voterStake) }] },
      proposalUtxo,
      proposalDatum: pd({ kind: "Voting" }),
      settingsUtxo: dao.settingsUtxo,
      voteDatum: { stakeOwner: { kind: "key", hash: voter.keyHash }, proposal: tokenName, votedOption: 0, stake: balance(voterStake) },
      validFrom: await now(),
    }) as PartEntry[])), voter));
    const voteUtxo = (await outputsOf(hash, voteScriptAddress(dao.vote, 0)))[0];

    await waitUntil(votingEnd + SLACK_MS);
    ({ hash } = await send(async () => built(await buildTx(dv.env, owner, endVotingStageParts({
      script: dao.proposal,
      proposalUtxo,
      datum: pd({ kind: "Voting" }),
      validFrom: await now(),
      continuationDatum: pd({ kind: "Tally", votes: [0n] }),
    }) as PartEntry[])), owner));
    proposalUtxo = (await outputsOf(hash, proposalAddr))[0];
    ({ hash } = await send(async () => built(await buildTx(dv.env, owner, tallyParts({
      script: dao.proposal,
      proposalUtxo,
      settingsUtxo: dao.settingsUtxo,
      datum: pd({ kind: "Tally", votes: [0n] }),
      validFrom: await now(),
      continuationDatum: pd({ kind: "Tally", votes: [balance(voterStake)] }),
      voteScript: dao.vote,
      votes: [{ voteUtxo, ownerAddress: voter.address }],
    }) as PartEntry[])), owner));
    proposalUtxo = (await outputsOf(hash, proposalAddr))[0];

    const tallyEnd = votingEnd + TIMINGS.tallyLength;
    await waitUntil(tallyEnd + SLACK_MS);
    const loan = await createLoan(dv, borrower, {
      auth: { kind: "dao", proposalRef: proposalUtxo, proposalScript: dao.proposal, validFrom: tallyEnd, seed },
      signers: [],
      collateralUnit: collateral,
    });
    expect(loan.loanId).toBe(loanIdOf(seed.input));
    const a = await readAuction(dv.d, dv.env, loan.loanId);
    expect(a.datum.terms.borrower).toEqual({ kind: "script", hash: adapterHash });
    expect(a.datum.phase.kind).toBe("Bidding");
    // The proposal closed: its NFT is burned and nothing is left at the proposal script.
    expect((await utxosAt(proposalAddr)).filter((u) => u.output.amount.some((x) => x.unit.endsWith(tokenName)))).toHaveLength(0);
  });
});
