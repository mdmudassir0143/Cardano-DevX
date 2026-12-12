// Attestor (Midnight add-on) tests. The Midnight indexer is mocked at the
// HTTP level (a fake `fetch` answering the v4 GraphQL `contractAction`
// query), the Cardano side is the offline mock chain. The attestor must mint
// an eligibility token only for a successful (proof-verified) call of the
// configured eligibility contract, and never for anything else.

import { type UTxO } from "@meshsdk/core";
import { beforeEach, describe, expect, it } from "vitest";

import { envFor, fakeDeployment, fundedWallet, giltParams, keyAddress, MockChain, type Clock } from "../test-support/chain.js";
import { createAuction, type TermsInput } from "./auction.js";
import {
  attestationUnit,
  attestorPass,
  attestorPolicyId,
  type AttestorConfig,
  type AttestorPassResult,
  type AttestorState,
  assertIndexerUrl,
  checkSettingsAttestor,
  midnightIndexer,
  mintAttestation,
  mintedFromChain,
  runAttestor,
} from "./attestor.js";
import type { BuiltResult } from "./auction.js";
import type { ChainEnv } from "./tx.js";

const CONTRACT = "c0".repeat(32);
const ATTESTOR_KEY = "a7".repeat(28);
const BORROWER = "b0".repeat(28);
const OTHER = "b1".repeat(28);

/** A fake Midnight indexer: `latest` is what `contractAction(address)` returns. */
function fakeIndexer() {
  const calls: { query: string; variables: Record<string, unknown> }[] = [];
  const box: { latest: unknown; errors?: unknown[] } = { latest: null };
  const fetchImpl = (async (_url: string, init: { body: string }) => {
    const req = JSON.parse(init.body);
    calls.push(req);
    const body = box.errors ? { errors: box.errors } : { data: { contractAction: box.latest } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { calls, box, indexer: midnightIndexer("https://midnight.test/api/v4/graphql", fetchImpl) };
}

/** A `ContractCall` as the v4 indexer serves it. */
function call(over: { typename?: string; address?: string; entryPoint?: string; status?: string; state?: string; height?: number } = {}) {
  return {
    __typename: over.typename ?? "ContractCall",
    address: over.address ?? CONTRACT,
    state: over.state ?? "5ea7",
    entryPoint: over.entryPoint ?? "attest",
    transaction: {
      __typename: "RegularTransaction",
      hash: "77".repeat(32),
      block: { height: over.height ?? 42 },
      transactionResult: { status: over.status ?? "SUCCESS" },
    },
  };
}

describe("attestor policy", () => {
  it("a key attestor's policy is the native sig script hash (same golden vector as math.test.ak)", () => {
    expect(attestorPolicyId({ kind: "key", hash: "07" + "00".repeat(27) })).toBe("221a4a581c3c983ee2ffe95fd47c1c468f31d40a6454f6b3b2496db8");
  });
  it("a script attestor's policy is its hash; the token name is the borrower hash", () => {
    expect(attestorPolicyId({ kind: "script", hash: "ab".repeat(28) })).toBe("ab".repeat(28));
    expect(attestationUnit({ kind: "script", hash: "ab".repeat(28) }, { kind: "key", hash: BORROWER })).toBe("ab".repeat(28) + BORROWER);
  });
});

describe("indexer URL (the indexer is trusted)", () => {
  it("refuses redirects, so an https indexer cannot bounce to plain http", async () => {
    let init: RequestInit | undefined;
    const fetchImpl = (async (_u: string, i: RequestInit) => {
      init = i;
      return new Response(JSON.stringify({ data: { contractAction: null } }), { status: 200 });
    }) as unknown as typeof fetch;
    await midnightIndexer("https://midnight.test/api/v4/graphql", fetchImpl).latestAction(CONTRACT);
    expect(init?.redirect).toBe("error");
  });

  it("accepts https, and plain http only to a loopback host", () => {
    for (const ok of ["https://indexer.preprod.midnight.network/api/v4/graphql", "http://localhost:8088/api/v4/graphql", "http://127.0.0.1:8088/x", "http://[::1]:8088/x"]) {
      expect(() => assertIndexerUrl(ok)).not.toThrow();
    }
    for (const bad of ["http://indexer.preprod.midnight.network/api/v4/graphql", "http://10.0.0.5/x", "ws://localhost/x", "ftp://localhost/x", "not a url"]) {
      expect(() => assertIndexerUrl(bad)).toThrow();
    }
    expect(() => midnightIndexer("http://indexer.example.com/api/v4/graphql")).toThrow(/https/);
  });
});

describe("attestor", () => {
  let chain: MockChain;
  let env: ChainEnv;
  let submitted: BuiltResult[];
  let cfg: AttestorConfig;
  let state: AttestorState;
  let idx: ReturnType<typeof fakeIndexer>;
  let decoded: { hash: string; kind: "key" | "script" }[] | Error;

  beforeEach(() => {
    chain = new MockChain();
    const clock: Clock = { now: 1_700_000_100_000 };
    env = envFor(chain, clock);
    submitted = [];
    idx = fakeIndexer();
    decoded = [{ hash: BORROWER, kind: "key" }];
    cfg = {
      contractAddress: CONTRACT,
      indexer: idx.indexer,
      decode: (hex) => {
        if (hex !== "5ea7") throw new Error(`unexpected state ${hex}`);
        if (decoded instanceof Error) throw decoded;
        return decoded;
      },
      env,
      attestor: fundedWallet(chain, ATTESTOR_KEY),
      submit: async (r) => {
        submitted.push(r);
        chain.apply(r.built);
        return r.txHash;
      },
    };
    state = { minted: new Set() };
  });

  it("attestor mints only after verified proof event", async () => {
    // No action on the contract yet: nothing to mint.
    idx.box.latest = null;
    expect((await attestorPass(cfg, state)).minted).toEqual([]);
    expect(submitted).toHaveLength(0);

    // A successful `attest` call: one token, policy = sig(attestor key), name = borrower hash, sent to the borrower.
    idx.box.latest = call();
    const r = await attestorPass(cfg, state);
    expect(r.minted).toEqual([BORROWER]);
    expect(submitted).toHaveLength(1);
    const unit = attestationUnit({ kind: "key", hash: ATTESTOR_KEY }, { kind: "key", hash: BORROWER });
    // Nobody held the unit before: the output's token was minted by this transaction.
    const to = submitted[0].built.outputs.filter((o) => (o.value[unit] ?? 0n) > 0n);
    expect(to).toHaveLength(1);
    expect(to[0].address).toBe(keyAddress(BORROWER));
    expect(to[0].value[unit]).toBe(1n);
    // The query asked the indexer for this contract.
    expect(idx.calls.at(-1)!.variables).toEqual({ address: CONTRACT });

    // The same event again (or a later one with the same credential): no second mint.
    expect((await attestorPass(cfg, state)).minted).toEqual([]);
    expect(submitted).toHaveLength(1);

    // A second credential appears: only it is minted.
    decoded = [{ hash: BORROWER, kind: "key" }, { hash: OTHER, kind: "script" }];
    idx.box.latest = call({ height: 43 });
    expect((await attestorPass(cfg, state)).minted).toEqual([OTHER]);
    expect(submitted).toHaveLength(2);
  });

  it.each([
    ["a failed transaction", call({ status: "FAILURE" })],
    ["a partially failed transaction", call({ status: "PARTIAL_SUCCESS" })],
    ["another contract", call({ address: "c1".repeat(32) })],
    ["a contract update (maintenance authority may have swapped the verifier keys)", call({ typename: "ContractUpdate" })],
    ["a transaction without a result", { ...call(), transaction: { hash: "77".repeat(32), block: { height: 1 } } }],
    ["a malformed action", { __typename: "ContractCall", address: CONTRACT }],
  ])("does not mint on %s", async (_name, latest) => {
    idx.box.latest = latest;
    const r = await attestorPass(cfg, state);
    expect(r.minted).toEqual([]);
    expect(r.skipped.length).toBeGreaterThan(0);
    expect(submitted).toHaveLength(0);
  });

  it("does not mint when the state does not decode, or a credential is malformed", async () => {
    idx.box.latest = call();
    decoded = new Error("bad state");
    expect((await attestorPass(cfg, state)).minted).toEqual([]);
    decoded = [{ hash: "b0".repeat(20), kind: "key" }, { hash: "zz".repeat(28), kind: "key" }];
    const r = await attestorPass(cfg, state);
    expect(r.minted).toEqual([]);
    expect(r.skipped).toHaveLength(2);
    expect(submitted).toHaveLength(0);
  });

  it("does not mint when the indexer answers with GraphQL errors", async () => {
    idx.box.errors = [{ message: "boom" }];
    await expect(attestorPass(cfg, state)).rejects.toThrow(/boom/);
    expect(submitted).toHaveLength(0);
  });

  it("a failed submission is retried on the next pass", async () => {
    idx.box.latest = call();
    const ok = cfg.submit;
    cfg.submit = async () => {
      throw new Error("node down");
    };
    const r1 = await attestorPass(cfg, state);
    expect(r1.minted).toEqual([]);
    expect(r1.errors).toHaveLength(1);
    cfg.submit = ok;
    expect((await attestorPass(cfg, state)).minted).toEqual([BORROWER]);
  });

  it("seeds `minted` from the chain so a restart does not mint again", async () => {
    const policy = attestorPolicyId({ kind: "key", hash: ATTESTOR_KEY });
    const pages: Record<string, { assets: { unit: string; quantity: string }[]; next: number | null }> = {
      "1": { assets: [{ unit: policy + BORROWER, quantity: "1" }, { unit: policy + "abcd", quantity: "1" }], next: 2 },
      "2": { assets: [{ unit: policy + OTHER, quantity: "2" }], next: null },
    };
    const asked: unknown[] = [];
    const provider = Object.assign(Object.create(chain), {
      fetchCollectionAssets: async (p: string, cursor: number) => {
        asked.push([p, cursor]);
        return pages[String(cursor)];
      },
    });
    const seeded = await mintedFromChain({ ...env, provider }, cfg.attestor);
    expect([...seeded].sort()).toEqual([BORROWER, OTHER].sort());
    expect(asked).toEqual([[policy, 1], [policy, 2]]);
    idx.box.latest = call();
    expect((await attestorPass(cfg, { minted: seeded })).minted).toEqual([]);
    expect(submitted).toHaveLength(0);
    await expect(mintedFromChain({ ...env, provider: chain as never }, cfg.attestor)).rejects.toThrow(/fetchCollectionAssets/);
  });

  it("seeds `minted` from the attestor's transaction history when the provider has no policy listing", async () => {
    // A real mint on the mock chain, then a provider with address history only (like Yaci Store).
    const m = await mintAttestation(env, cfg.attestor, { kind: "key", hash: BORROWER });
    chain.apply(m.built);
    const provider = Object.assign(Object.create(chain), {
      fetchAddressTxs: async (addr: string) => (addr === cfg.attestor.address ? [{ hash: m.txHash }] : []),
      fetchUTxOs: async (hash: string) => (hash === m.txHash ? m.built.outputs.map((o, i) => ({ input: { txHash: hash, outputIndex: i }, output: { address: o.address, amount: Object.entries(o.value).map(([unit, q]) => ({ unit, quantity: String(q) })) } })) : []),
    });
    expect([...(await mintedFromChain({ ...env, provider }, cfg.attestor))]).toEqual([BORROWER]);
  });

  it("runAttestor seeds `minted` from the chain on start, so a restarted attestor does not mint again", async () => {
    const m = await mintAttestation(env, cfg.attestor, { kind: "key", hash: BORROWER });
    chain.apply(m.built);
    const provider = Object.assign(Object.create(chain), {
      fetchAddressTxs: async (addr: string) => (addr === cfg.attestor.address ? [{ hash: m.txHash }] : []),
      fetchUTxOs: async (hash: string) => (hash === m.txHash ? m.built.outputs.map((o, i) => ({ input: { txHash: hash, outputIndex: i }, output: { address: o.address, amount: Object.entries(o.value).map(([unit, q]) => ({ unit, quantity: String(q) })) } })) : []),
    });
    idx.box.latest = call();
    const ac = new AbortController();
    const passes: AttestorPassResult[] = [];
    const run = runAttestor({ ...cfg, env: { ...env, provider } }, state, { intervalMs: 60_000, signal: ac.signal, onPass: (r) => { passes.push(r); ac.abort(); } });
    await run;
    expect(passes).toHaveLength(1);
    expect(passes[0].minted).toEqual([]);
    expect(submitted).toHaveLength(0);
    expect(state.minted.has(BORROWER)).toBe(true);
  });

  it("runAttestor refuses to start when the provider cannot reveal what was minted", async () => {
    await expect(runAttestor(cfg, state, { signal: AbortSignal.abort() })).rejects.toThrow(/fetchCollectionAssets/);
  });

  it("runAttestor stops promptly when aborted mid-sleep", async () => {
    idx.box.latest = null;
    const ac = new AbortController();
    let passes = 0;
    const t0 = Date.now();
    const run = runAttestor(cfg, state, { intervalMs: 60_000, signal: ac.signal, onPass: () => passes++, seedFromChain: false });
    await new Promise((r) => setTimeout(r, 50));
    ac.abort();
    await run;
    expect(passes).toBe(1);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });

  it("refuses to run when Settings name a different attestor", async () => {
    const mine = fakeDeployment(chain, giltParams({ attestor: { kind: "key", hash: ATTESTOR_KEY }, requireAttestation: true }));
    await expect(checkSettingsAttestor(mine, ATTESTOR_KEY, env)).resolves.toBeUndefined();
    const otherChain = new MockChain();
    const other2 = fakeDeployment(otherChain, giltParams({ attestor: { kind: "key", hash: "99".repeat(28) }, requireAttestation: true }));
    await expect(checkSettingsAttestor(other2, ATTESTOR_KEY, envFor(otherChain, { now: 1_700_000_100_000 }))).rejects.toThrow(/attestor/);
  });
});

describe("CreateAuction with require_attestation (local evaluator runs the auction policy)", () => {
  let chain: MockChain;
  let env: ChainEnv;
  const COLL = "c011".repeat(14);

  beforeEach(() => {
    chain = new MockChain();
    env = envFor(chain, { now: 1_700_000_100_000 });
  });

  async function setup() {
    const d = fakeDeployment(chain, giltParams({ attestor: { kind: "key", hash: ATTESTOR_KEY }, requireAttestation: true }));
    const attestor = fundedWallet(chain, ATTESTOR_KEY);
    const borrower = fundedWallet(chain, BORROWER, { [COLL + "aa"]: 10n });
    const t0 = 1_700_000_100_000;
    const terms: TermsInput = {
      lot: 100_000_000n,
      targetLots: 2,
      minFillLots: 1,
      maxRateBps: 1000,
      intervalMs: 60_000,
      periods: 2,
      graceMs: 30_000,
      fundingWindowMs: 60_000,
      commitDeadline: t0 + 600_000,
      revealDeadline: t0 + 1_200_000,
      collateral: { policy: COLL, name: "aa", quantity: 10n },
    };
    return { d, attestor, borrower, terms };
  }

  it("succeeds with the attestor-minted token, spent from the borrower's wallet", async () => {
    const { d, attestor, borrower, terms } = await setup();
    const m = await mintAttestation(env, attestor, { kind: "key", hash: BORROWER });
    chain.apply(m.built);
    const unit = attestationUnit({ kind: "key", hash: ATTESTOR_KEY }, { kind: "key", hash: BORROWER });
    const tokenUtxo = chain.at(borrower.address).find((u: UTxO) => u.output.amount.some((a) => a.unit === unit))!;
    expect(tokenUtxo).toBeDefined();
    const r = await createAuction(
      d,
      borrower,
      { ...terms, attestation: { policy: unit.slice(0, 56), name: unit.slice(56) }, attestationUtxo: tokenUtxo },
      { kind: "key" },
      env,
    );
    // The token goes back to the borrower (change), not into the auction.
    expect(r.built.outputs.filter((o) => (o.value[unit] ?? 0n) > 0n).every((o) => o.address === borrower.address)).toBe(true);
  });

  it("fails with a token the borrower minted itself", async () => {
    const { d, borrower, terms } = await setup();
    // Same name, but under a sig policy of the borrower's own key.
    const self = await mintAttestation(env, borrower, { kind: "key", hash: BORROWER });
    chain.apply(self.built);
    const unit = attestationUnit({ kind: "key", hash: BORROWER }, { kind: "key", hash: BORROWER });
    const tokenUtxo = chain.at(borrower.address).find((u: UTxO) => u.output.amount.some((a) => a.unit === unit))!;
    await expect(
      createAuction(d, borrower, { ...terms, attestation: { policy: unit.slice(0, 56), name: unit.slice(56) }, attestationUtxo: tokenUtxo }, { kind: "key" }, env),
    ).rejects.toThrow(/Settings attestor policy/);
    // The validator side of this refusal: Aiken auction.test.ak
    // `create_fails_attestation_self_minted_policy` (and the devnet scenario 11).
  });

  it("fails without a token", async () => {
    const { d, borrower, terms } = await setup();
    await expect(createAuction(d, borrower, terms, { kind: "key" }, env)).rejects.toThrow(/attestation/);
    // Past the builder's pre-check: the Terms name the right asset but no input holds it.
    const unit = attestationUnit({ kind: "key", hash: ATTESTOR_KEY }, { kind: "key", hash: BORROWER });
    const plain = chain.at(borrower.address).find((u: UTxO) => u.output.amount.length === 1)!;
    await expect(
      createAuction(d, borrower, { ...terms, attestation: { policy: unit.slice(0, 56), name: unit.slice(56) }, attestationUtxo: plain }, { kind: "key" }, env),
    ).rejects.toThrow();
  });
});
