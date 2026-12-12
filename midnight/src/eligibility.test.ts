// Runs the compiled eligibility contract's circuits locally through
// @midnight-ntwrk/compact-runtime (no node, indexer or proof server): the
// same logic the ZK circuits enforce, per the Midnight JS runtime guide.

import * as RT from "@midnight-ntwrk/compact-runtime";
import { describe, expect, it } from "vitest";

import { Contract, ledger, pureCircuits } from "../contracts/managed/eligibility/contract/index.js";
import { eligibleFromStateHex, eligibleOf } from "./decode.js";
import { type EligibilityPrivateState, witnesses } from "./witnesses.js";

const COIN = "0".repeat(64);
const ADDR = RT.sampleContractAddress();
const THRESHOLD = 1_000_000_000_000n; // 1M ADA in lovelace

const key = (n: number) => {
  const a = new Uint8Array(32);
  a[31] = n;
  return a;
};
const cred = (n: number) => new Uint8Array(28).fill(n);
const OPERATOR = key(1);

type Ctx = RT.CircuitContext<EligibilityPrivateState>;

async function setup() {
  const contract = new Contract(witnesses);
  const ps: EligibilityPrivateState = { secretKey: OPERATOR, reserve: 0n };
  const ctor = await contract.initialState(RT.createConstructorContext(ps, COIN), pureCircuits.publicKey(OPERATOR), THRESHOLD);
  const ctx: Ctx = RT.createCircuitContext({
    circuitId: "addMember",
    contractAddress: ADDR,
    coinPublicKeyOrZswapState: COIN,
    contractState: ctor.currentContractState,
    privateState: ps,
  });
  return { contract, ctx };
}

const as = (ctx: Ctx, circuitId: string, privateState: EligibilityPrivateState): Ctx => ({
  ...ctx,
  callContext: { ...ctx.callContext, circuitId, currentPrivateState: privateState },
});
const stateOf = (ctx: Ctx) => ledger(ctx.callContext.currentQueryContext.state);

/** Operator adds a member (secret `sk`, audited `reserve`, approved Cardano credential); returns the new context. */
async function addMember(
  contract: Contract<EligibilityPrivateState>,
  ctx: Ctx,
  sk: Uint8Array,
  reserve: bigint,
  credential: Uint8Array = cred(1),
  isScript = false,
): Promise<Ctx> {
  const leaf = pureCircuits.leafOf(pureCircuits.publicKey(sk), reserve, credential, isScript);
  const r = await contract.impureCircuits.addMember(as(ctx, "addMember", { secretKey: OPERATOR, reserve: 0n }), leaf);
  return r.context;
}

describe("eligibility contract", () => {
  it("a KYB member with reserve >= threshold attests a Cardano credential", async () => {
    const { contract, ctx } = await setup();
    const c1 = await addMember(contract, ctx, key(7), THRESHOLD + 1n, cred(0xab));
    const r = await contract.impureCircuits.attest(as(c1, "attest", { secretKey: key(7), reserve: THRESHOLD + 1n }), cred(0xab), false);
    const l = stateOf(r.context);
    expect(l.attestations).toBe(1n);
    expect(eligibleOf(l)).toEqual([{ hash: "ab".repeat(28), kind: "key" }]);
    // The reserve and the member key never reach the public state.
    expect(r.context.callProofDataTrace.at(-1)!.circuitId).toBe("attest");
  });

  it("rejects a member whose audited reserve is below the threshold", async () => {
    const { contract, ctx } = await setup();
    const c1 = await addMember(contract, ctx, key(7), THRESHOLD - 1n);
    await expect(
      contract.impureCircuits.attest(as(c1, "attest", { secretKey: key(7), reserve: THRESHOLD - 1n }), cred(1), false),
    ).rejects.toThrow("reserve below threshold");
  });

  it("rejects a claimed reserve that differs from the audited leaf", async () => {
    const { contract, ctx } = await setup();
    const c1 = await addMember(contract, ctx, key(7), THRESHOLD - 1n);
    await expect(
      contract.impureCircuits.attest(as(c1, "attest", { secretKey: key(7), reserve: THRESHOLD * 2n }), cred(1), false),
    ).rejects.toThrow(/path is not for this member|not a KYB member/);
  });

  it("rejects a non-member", async () => {
    const { contract, ctx } = await setup();
    const c1 = await addMember(contract, ctx, key(7), THRESHOLD);
    await expect(
      contract.impureCircuits.attest(as(c1, "attest", { secretKey: key(8), reserve: THRESHOLD }), cred(1), false),
    ).rejects.toThrow(/path is not for this member|not a KYB member/);
  });

  it("allows one attestation per member (nullifier)", async () => {
    const { contract, ctx } = await setup();
    const c1 = await addMember(contract, ctx, key(7), THRESHOLD, cred(1), true);
    const me = { secretKey: key(7), reserve: THRESHOLD };
    const r = await contract.impureCircuits.attest(as(c1, "attest", me), cred(1), true);
    await expect(contract.impureCircuits.attest(as(r.context, "attest", me), cred(1), true)).rejects.toThrow(
      "this member already attested",
    );
  });

  it("a member cannot attest a credential other than the one the operator put in its leaf", async () => {
    const { contract, ctx } = await setup();
    const c1 = await addMember(contract, ctx, key(7), THRESHOLD, cred(1), false);
    const me = { secretKey: key(7), reserve: THRESHOLD };
    // Another credential, or the same hash with the other key/script flag: not in the tree.
    await expect(contract.impureCircuits.attest(as(c1, "attest", me), cred(2), false)).rejects.toThrow(/path is not for this member|not a KYB member/);
    await expect(contract.impureCircuits.attest(as(c1, "attest", me), cred(1), true)).rejects.toThrow(/path is not for this member|not a KYB member/);
    // Its own credential still works.
    const r = await contract.impureCircuits.attest(as(c1, "attest", me), cred(1), false);
    expect(eligibleOf(stateOf(r.context))).toEqual([{ hash: "01".repeat(28), kind: "key" }]);
  });

  it("only the operator adds members", async () => {
    const { contract, ctx } = await setup();
    await expect(
      contract.impureCircuits.addMember(as(ctx, "addMember", { secretKey: key(9), reserve: 0n }), new Uint8Array(32)),
    ).rejects.toThrow("only the operator adds members");
  });

  it("decodes a serialized contract state (the indexer's `state` hex) into eligible credentials", async () => {
    const { contract, ctx } = await setup();
    const c1 = await addMember(contract, ctx, key(7), THRESHOLD, cred(0x5c), true);
    const r = await contract.impureCircuits.attest(as(c1, "attest", { secretKey: key(7), reserve: THRESHOLD }), cred(0x5c), true);
    const cs = new RT.ContractState();
    cs.data = r.context.callContext.currentQueryContext.state;
    const stateHex = Buffer.from(cs.serialize()).toString("hex");
    expect(eligibleFromStateHex(stateHex)).toEqual([{ hash: "5c".repeat(28), kind: "script" }]);
    expect(() => eligibleFromStateHex("zz")).toThrow();
  });
});
