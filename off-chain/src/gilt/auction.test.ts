// Shape tests for the auction builders. Everything runs offline: a mocked UTxO
// set (test-support/chain.ts), an injected slot config and clock, and Mesh's
// local evaluator, which runs the real auction and bid validators against the
// mocked manifest / Settings / auction state. A build that returns therefore
// also passed the on-chain checks (up to ledger rules the evaluator skips,
// e.g. stake registration of withdraw-0 scripts).

import { scriptAddressOf } from "@contracts-library/meshjs";
import {
  type BuiltOutput,
  guard,
  output,
  referenceInput,
  resolveScriptHash,
  serializeData,
  spend,
} from "@meshsdk/core";
import { beforeEach, describe, expect, it } from "vitest";

import {
  envFor,
  fakeDeployment,
  fundedWallet,
  keyAddress,
  MockChain,
  type Clock,
} from "../test-support/chain.js";
import {
  type BorrowerAuth,
  borrowerAuthParts,
  cancelAuction,
  closeAuction,
  commitBids,
  createAuction,
  revealBids,
  type TermsInput,
} from "./auction.js";
import {
  auctionActionToData,
  auctionDatumToData,
  bidActionToData,
  outRefToData,
  parseAuctionDatum,
  parseBidDatum,
  payoutTagToData,
  parseCollateralDatum,
  parseVaultDatum,
} from "./datum.js";
import type { GiltDeployment } from "./deploy.js";
import { giltActionEffect } from "./dao.js";
import { clear, coupon } from "./math.js";
import { auctionName, collateralName, vaultName } from "./names.js";
import {
  buildTx,
  type ChainEnv,
  lovelaceOf,
  publishRefScripts,
  scriptOf,
  slotWindow,
  validityPart,
  type Wallet,
} from "./tx.js";

const COLL_POLICY = "c0".repeat(28);
const COLL_NAME = "636f6c6c"; // "coll"
const COLL_UNIT = COLL_POLICY + COLL_NAME;
const LOT = 100_000_000n;
const T0 = 1_700_000_100_000;
// Mesh's documented always-succeeds script, standing in for library scripts in part-shape tests.
const FAKE_SCRIPT = "4e4d01000033222220051200120011";
const salt = (n: number) => n.toString(16).padStart(2, "0").repeat(32);

function terms(commitDeadline: number, over: Partial<TermsInput> = {}): TermsInput {
  return {
    lot: LOT,
    targetLots: 4,
    minFillLots: 2,
    maxRateBps: 2000,
    intervalMs: 60_000,
    periods: 3,
    graceMs: 30_000,
    fundingWindowMs: 60_000,
    commitDeadline,
    revealDeadline: commitDeadline + 120_000,
    collateral: { policy: COLL_POLICY, name: COLL_NAME, quantity: 10_003n },
    ...over,
  };
}

const datumOf = (o: BuiltOutput): string => {
  if (o.datum?.type !== "inline") throw new Error("no inline datum");
  return o.datum.data.content;
};
const units = (o: BuiltOutput) => Object.keys(o.value).filter((u) => u !== "lovelace").sort();
const auctionAddr = (d: GiltDeployment) => scriptAddressOf(d.scripts.hashes.auction, 0);
const bidAddr = (d: GiltDeployment) => scriptAddressOf(d.scripts.hashes.bid, 0);

interface World {
  chain: MockChain;
  clock: Clock;
  env: ChainEnv;
  d: GiltDeployment;
  borrower: Wallet;
  l1: Wallet;
  l2: Wallet;
  l3: Wallet;
}

async function world(): Promise<World> {
  const chain = new MockChain();
  const clock = { now: T0 };
  const env = envFor(chain, clock);
  let d = fakeDeployment(chain);
  const borrower = fundedWallet(chain, "b0".repeat(28), { [COLL_UNIT]: 10_003n });
  const l1 = fundedWallet(chain, "11".repeat(28));
  const l2 = fundedWallet(chain, "12".repeat(28));
  const l3 = fundedWallet(chain, "13".repeat(28));
  const pub = await publishRefScripts(d, borrower, env);
  for (const tx of pub.txs) chain.apply(tx);
  d = { ...d, refScripts: pub.refScripts };
  return { chain, clock, env, d, borrower, l1, l2, l3 };
}

async function created(w: World, over: Partial<TermsInput> = {}) {
  const res = await createAuction(w.d, w.borrower, terms(T0 + 120_000, over), { kind: "key" }, w.env);
  w.chain.apply(res.built);
  return res;
}

describe("slotWindow", () => {
  const sc = { zeroTime: 1000, zeroSlot: 0, slotLength: 1000, startEpoch: 0, epochLength: 100 };
  it("maps 'after X' to the first slot starting strictly after X", () => {
    expect(slotWindow(sc, 10_500, { after: 5000 }).invalidBefore).toBe(5);
    expect(slotWindow(sc, 10_500, { after: 5500 }).invalidBefore).toBe(5);
  });
  it("maps 'at or before X' to the slot containing X and 'before X' strictly", () => {
    expect(slotWindow(sc, 1000, { atOrBefore: 5000, ttlMs: 60_000 }).invalidHereafter).toBe(4);
    expect(slotWindow(sc, 1000, { before: 5000, ttlMs: 60_000 }).invalidHereafter).toBe(3);
    expect(slotWindow(sc, 1000, { before: 5500, ttlMs: 60_000 }).invalidHereafter).toBe(4);
  });
  it("caps the upper bound at now + ttl and refuses empty windows", () => {
    expect(slotWindow(sc, 1000, { ttlMs: 3000 }).invalidHereafter).toBe(3);
    expect(() => slotWindow(sc, 10_000, { atOrBefore: 9000 })).toThrow(/too late/);
    expect(() => slotWindow(sc, 4000, { after: 5000 })).toThrow(/too early/);
  });
});

describe("auction builders (offline, validators evaluated)", () => {
  let w: World;
  beforeEach(async () => {
    w = await world();
  });

  it("createAuction mints the auction NFT into an exact, stake-less Bidding output", async () => {
    const res = await created(w);
    const out = res.built.outputs.filter((o) => o.address === auctionAddr(w.d));
    expect(out).toHaveLength(1);
    const nft = w.d.scripts.hashes.auction + auctionName(res.loanId);
    expect(units(out[0])).toEqual([COLL_UNIT, nft].sort());
    expect(out[0].value[nft]).toBe(1n);
    expect(out[0].value[COLL_UNIT]).toBe(10_003n);
    expect(out[0].script).toBeUndefined();
    const a = parseAuctionDatum(datumOf(out[0]));
    expect(a.loanId).toBe(res.loanId);
    expect(a.phase).toEqual({ kind: "Bidding" });
    expect(a.terms.borrower).toEqual({ kind: "key", hash: w.borrower.keyHash });
    expect(a.terms.tickBps).toBe(50);
    const mintR = res.built.redeemers.find((r) => r.tag === "MINT");
    const seed = res.seed;
    expect(mintR?.data).toBe(serializeData(auctionActionToData({ kind: "CreateAuction", seed })));
    expect(res.built.signers.keys.map((k) => k.keyHash)).toContain(w.borrower.keyHash);
  });

  it("commitBids builds one output per bid with lot+2 ADA and bid token", async () => {
    const { loanId } = await created(w);
    w.clock.now = T0 + 10_000;
    const res = await commitBids(w.d, w.l1, loanId, [
      { rateBps: 500, salt: salt(1) },
      { rateBps: 800, salt: salt(2) },
      { rateBps: 1000, salt: salt(3) },
    ], w.env);
    const bids = res.built.outputs.filter((o) => o.address === bidAddr(w.d));
    expect(bids).toHaveLength(3);
    const token = w.d.scripts.hashes.bid + loanId;
    for (const b of bids) {
      expect(b.value.lovelace).toBe(LOT + 2_000_000n);
      expect(units(b)).toEqual([token]);
      expect(b.value[token]).toBe(1n);
      const bd = parseBidDatum(datumOf(b));
      expect(bd.state.kind).toBe("Sealed");
      expect(bd.owner).toEqual({ kind: "key", hash: w.l1.keyHash });
    }
    expect(res.built.validity?.until).toBeLessThanOrEqual(T0 + 120_000);
    expect(res.outRefs).toHaveLength(3);
  });

  it("revealBids sorts by outref and sets seq", async () => {
    const { loanId } = await created(w);
    w.clock.now = T0 + 10_000;
    const c1 = await commitBids(w.d, w.l1, loanId, [{ rateBps: 800, salt: salt(1) }], w.env);
    w.chain.apply(c1.built);
    const c2 = await commitBids(w.d, w.l2, loanId, [
      { rateBps: 800, salt: salt(2) },
      { rateBps: 800, salt: salt(3) },
      { rateBps: 500, salt: salt(4) },
    ], w.env);
    w.chain.apply(c2.built);
    expect(c1.built.txHash).not.toBe(c2.built.txHash);
    w.clock.now = T0 + 130_000;
    // First batch: one 500 bid, moving Bidding -> Revealing{[500,1]}.
    const r1 = await revealBids(w.d, w.l2, loanId, [{ outRef: c2.outRefs[2], rateBps: 500, salt: salt(4) }], w.env);
    w.chain.apply(r1.built);
    // Second batch: three same-rate bids from two commit txs (two tx ids),
    // handed over shuffled; seq must follow (tx id bytes, index).
    const given = [
      { outRef: c2.outRefs[1], rateBps: 800, salt: salt(3) },
      { outRef: c1.outRefs[0], rateBps: 800, salt: salt(1) },
      { outRef: c2.outRefs[0], rateBps: 800, salt: salt(2) },
    ];
    const r2 = await revealBids(w.d, w.l1, loanId, given, w.env);
    const key = (r: { txHash: string; outputIndex: number }) => `${r.txHash}#${r.outputIndex}`;
    const sorted = [...given].sort((x, y) =>
      x.outRef.txHash === y.outRef.txHash
        ? x.outRef.outputIndex - y.outRef.outputIndex
        : x.outRef.txHash < y.outRef.txHash ? -1 : 1,
    );
    // Same-rate reveals in one batch get 0, 1, 2 in sorted-outref order.
    const expected = new Map(sorted.map((b, i) => [key(b.outRef), i]));
    // Each bid input is matched to its continuation through its spend
    // redeemer (index = position among the sorted inputs) and the outputs,
    // which follow the inputs' sorted order.
    const bidOuts = r2.built.outputs.filter((o) => o.address === bidAddr(w.d));
    expect(bidOuts).toHaveLength(3);
    const bidInputs = r2.built.inputs.filter((i) => i.address === bidAddr(w.d));
    expect(bidInputs.map((i) => key(i))).toEqual(sorted.map((b) => key(b.outRef)));
    bidInputs.forEach((input, k) => {
      const st = parseBidDatum(datumOf(bidOuts[k])).state;
      expect(st).toEqual({ kind: "Revealed", rateBps: 800, seq: expected.get(key(input)) });
      expect(bidOuts[k].value).toEqual(input.value);
      const redeemer = r2.built.redeemers.find(
        (r) => r.tag === "SPEND" && r.index === r2.built.inputs.findIndex((i) => key(i) === key(input)),
      );
      const b = given.find((g) => key(g.outRef) === key(input))!;
      expect(redeemer?.data).toBe(serializeData(bidActionToData({ kind: "Reveal", rateBps: 800, salt: b.salt })));
    });
    const a = parseAuctionDatum(datumOf(r2.built.outputs.find((o) => o.address === auctionAddr(w.d))!));
    expect(a.phase).toEqual({ kind: "Revealing", histogram: [[500, 1], [800, 3]] });
    expect(r2.built.validity?.from).toBeGreaterThan(T0 + 120_000);
    const signers = r2.built.signers.keys.map((k) => k.keyHash);
    expect(signers).toEqual(expect.arrayContaining([w.l1.keyHash, w.l2.keyHash]));
  });

  it("revealBids rebuilds and resubmits once on BadInputsUTxO", async () => {
    const { loanId } = await created(w);
    w.clock.now = T0 + 10_000;
    const c = await commitBids(w.d, w.l1, loanId, [{ rateBps: 500, salt: salt(7) }], w.env);
    w.chain.apply(c.built);
    w.clock.now = T0 + 130_000;
    const sent: string[] = [];
    const submit = async (tx: string) => {
      sent.push(tx);
      if (sent.length === 1) throw new Error("submitTx rejected: ConwayUtxoFailure (BadInputsUTxO ...)");
      return "ok-hash";
    };
    const bids = [{ outRef: c.outRefs[0], rateBps: 500, salt: salt(7) }];
    const r = await revealBids(w.d, w.l1, loanId, bids, { ...w.env, submit });
    expect(sent).toHaveLength(2);
    expect(r.submitted).toBe("ok-hash");
    expect(r.txHex).toBe(sent[1]);
    // Any other submit error is not retried.
    let calls = 0;
    const failing = async () => {
      calls += 1;
      throw new Error("submitTx rejected: ValueNotConservedUTxO");
    };
    await expect(revealBids(w.d, w.l1, loanId, bids, { ...w.env, submit: failing })).rejects.toThrow(/ValueNotConserved/);
    expect(calls).toBe(1);
  });

  it("closeAuction datum equals math.clear result", async () => {
    const { loanId } = await created(w);
    w.clock.now = T0 + 10_000;
    const plan: [Wallet, number[]][] = [
      [w.l1, [500, 800, 1000]],
      [w.l2, [800, 800]],
      [w.l3, [1500]],
    ];
    const commits = [];
    let n = 0;
    for (const [wal, rates] of plan) {
      const bids = rates.map((rateBps) => ({ rateBps, salt: salt(++n) }));
      const c = await commitBids(w.d, wal, loanId, bids, w.env);
      w.chain.apply(c.built);
      commits.push({ wal, reveals: bids.map((b, i) => ({ ...b, outRef: c.outRefs[i] })) });
    }
    w.clock.now = T0 + 130_000;
    for (const c of commits) {
      const r = await revealBids(w.d, c.wal, loanId, c.reveals, w.env);
      w.chain.apply(r.built);
    }
    w.clock.now = T0 + 250_000;
    const res = await closeAuction(w.d, w.l3, loanId, w.env);
    const expected = clear([[500, 1], [800, 3], [1000, 1], [1500, 1]], 4, 2);
    expect(res.clearing).toEqual(expected);
    expect(expected).toEqual({ kind: "clear", rateBps: 800, accepted: 4, takeAtRate: 3 });
    const a = parseAuctionDatum(datumOf(res.built.outputs.find((o) => o.address === auctionAddr(w.d))!));
    expect(a.phase).toEqual({
      kind: "Settled",
      rateBps: 800,
      accepted: 4,
      takeAtRate: 3,
      coupon: coupon(LOT, 800, 60_000n),
      loanStart: T0 + 120_000 + 120_000 + 60_000,
    });
    const h = w.d.scripts.hashes;
    const vault = res.built.outputs.filter((o) => o.address === scriptAddressOf(h.vault, 0));
    const coll = res.built.outputs.filter((o) => o.address === scriptAddressOf(h.collateral, 0));
    expect(vault).toHaveLength(1);
    expect(coll).toHaveLength(1);
    expect(units(vault[0])).toEqual([h.auction + vaultName(loanId)]);
    expect(units(coll[0])).toEqual([COLL_UNIT, h.auction + collateralName(loanId)].sort());
    expect(parseVaultDatum(datumOf(vault[0]))).toEqual({ loanId, paid: 0n });
    expect(parseCollateralDatum(datumOf(coll[0]))).toEqual({ loanId, phase: { kind: "Locked", funded: 0 } });
    expect(res.built.validity?.from).toBeGreaterThan(T0 + 240_000);
  });

  describe("every payout output is tagged", () => {
    const tagged = (o: BuiltOutput, source: { txHash: string; outputIndex: number }) =>
      datumOf(o) === serializeData(payoutTagToData({ source }));

    it("cancel returns the collateral to payout, tagged with the auction input", async () => {
      const { loanId } = await created(w);
      const auction = w.chain.at(auctionAddr(w.d))[0];
      w.clock.now = T0 + 5_000;
      const res = await cancelAuction(w.d, w.borrower, loanId, { kind: "key" }, w.env);
      const payout = res.built.outputs.filter((o) => (o.value[COLL_UNIT] ?? 0n) > 0n);
      expect(payout).toHaveLength(1);
      expect(payout[0].address).toBe(w.borrower.address);
      expect(tagged(payout[0], auction.input)).toBe(true);
      const cont = res.built.outputs.find((o) => o.address === auctionAddr(w.d))!;
      expect(parseAuctionDatum(datumOf(cont)).phase).toEqual({ kind: "Cancelled" });
      expect(units(cont)).toEqual([w.d.scripts.hashes.auction + auctionName(loanId)]);
      expect(cont.value.lovelace).toBe(BigInt(auction.output.amount.find((a) => a.unit === "lovelace")!.quantity));
      expect(res.built.validity?.until).toBeLessThan(T0 + 120_000);
    });

    it("a failed close returns the collateral to payout, tagged", async () => {
      const { loanId } = await created(w);
      w.clock.now = T0 + 10_000;
      const c = await commitBids(w.d, w.l1, loanId, [{ rateBps: 500, salt: salt(9) }], w.env);
      w.chain.apply(c.built);
      w.clock.now = T0 + 130_000;
      const r = await revealBids(w.d, w.l1, loanId, [{ outRef: c.outRefs[0], rateBps: 500, salt: salt(9) }], w.env);
      w.chain.apply(r.built);
      const auction = w.chain.at(auctionAddr(w.d))[0];
      w.clock.now = T0 + 250_000;
      const res = await closeAuction(w.d, w.l2, loanId, w.env);
      expect(res.clearing).toEqual({ kind: "fail" });
      const payout = res.built.outputs.filter((o) => (o.value[COLL_UNIT] ?? 0n) > 0n);
      expect(payout).toHaveLength(1);
      expect(payout[0].address).toBe(w.borrower.address);
      expect(tagged(payout[0], auction.input)).toBe(true);
      expect(res.built.prototype.body.mint ?? []).toHaveLength(0);
    });
  });

  it("really evaluates the validators: a cancel with a mistagged or untagged payout is rejected", async () => {
    const res = await created(w);
    expect(res.built.redeemers.every((r) => r.exUnits.steps > 0n)).toBe(true);
    const auction = w.chain.at(auctionAddr(w.d))[0];
    const datum = parseAuctionDatum(auction.output.plutusData!);
    w.clock.now = T0 + 5_000;
    // A hand-built cancel, correct in everything but the payout's tag.
    const cancelWith = async (tag: { txHash: string; outputIndex: number } | null) => [
      referenceInput({ utxo: w.d.manifestRef }),
      spend.plutus({
        utxo: auction,
        script: scriptOf(w.d, "auction"),
        redeemer: { data: auctionActionToData({ kind: "CancelAuction" }) },
      }),
      output({
        address: auction.output.address,
        value: { lovelace: lovelaceOf(auction), [w.d.scripts.hashes.auction + auctionName(res.loanId)]: 1n },
        datum: { type: "inline", data: auctionDatumToData({ ...datum, phase: { kind: "Cancelled" } }) },
      }),
      output({
        address: datum.terms.payout,
        value: { [COLL_UNIT]: 10_003n },
        ...(tag ? { datum: { type: "inline" as const, data: payoutTagToData({ source: tag }) } } : {}),
      }),
      guard.pubKey({ keyHash: w.borrower.keyHash }),
      await validityPart(w.env, { before: T0 + 120_000 }),
    ];
    // Control: the identical build with the correct tag passes.
    const ok = await buildTx(w.env, w.borrower, await cancelWith(auction.input));
    expect(ok.redeemers.some((r) => r.tag === "SPEND")).toBe(true);
    // Tag naming another outref (the manifest UTxO): rejected.
    await expect(buildTx(w.env, w.borrower, await cancelWith(w.d.manifestRef.input))).rejects.toThrow(
      /script evaluation failed/,
    );
    // No tag at all: rejected.
    await expect(buildTx(w.env, w.borrower, await cancelWith(null))).rejects.toThrow(/script evaluation failed/);
  });

  it("refuses a commit after the deadline and a close before the reveal deadline", async () => {
    const { loanId } = await created(w);
    w.clock.now = T0 + 121_000;
    await expect(commitBids(w.d, w.l1, loanId, [{ rateBps: 500, salt: salt(1) }], w.env)).rejects.toThrow(/too late/);
    await expect(closeAuction(w.d, w.l1, loanId, w.env)).rejects.toThrow(/too early/);
    w.clock.now = T0 + 10_000;
    await expect(commitBids(w.d, w.l1, loanId, [{ rateBps: 500, salt: "ab".repeat(31) }], w.env)).rejects.toThrow(
      /exactly 32 bytes/,
    );
  });
});

describe("borrowerAuthParts", () => {
  it("dao: EndProposal on the proposal, effect + adapter withdraw-0, all in one tx", () => {
    const chain = new MockChain();
    const proposalScript = { code: FAKE_SCRIPT, version: "V3" as const };
    const proposalPolicy = resolveScriptHash(FAKE_SCRIPT, "V3");
    const d = fakeDeployment(chain, undefined, { proposalPolicy });
    const proposalRef = chain.mint(scriptAddressOf(proposalPolicy, 0), {
      lovelace: 2_000_000n,
      [proposalPolicy + "aa"]: 1n,
    });
    const seed = { txHash: "ab".repeat(32), outputIndex: 1 };
    const auth: BorrowerAuth = { kind: "dao", proposalRef, proposalScript, validFrom: T0 };
    const action = { loanId: null, action: serializeData(outRefToData(seed)) };
    const { parts, credential, effectHash, window } = borrowerAuthParts(d, "00".repeat(28), auth, action);
    const effect = giltActionEffect(credential.hash, action);
    expect(effectHash).toBe(effect.hash);
    expect(window).toEqual({ atOrAfter: T0 });
    const flat = (parts as unknown[]).flat(4) as { kind?: string; witness?: { type: string; redeemer?: unknown } }[];
    const kinds = flat.filter(Boolean).map((p) => p.kind);
    expect(kinds.filter((k) => k === "withdrawal")).toHaveLength(2);
    expect(kinds).toContain("spend");
    expect(kinds).toContain("mint");
    const spendP = flat.find((p) => p?.kind === "spend");
    expect(JSON.stringify(spendP?.witness?.redeemer)).toContain(effect.hash);
    const mintP = flat.find((p) => p?.kind === "mint") as unknown as { assets: Record<string, unknown> };
    expect(Object.values(mintP.assets).map(String)).toEqual(["-1"]);
  });

  it("smartWallet: wallet Spend + wallet_auth withdraw-0 + member signers", () => {
    const chain = new MockChain();
    const walletPolicy = resolveScriptHash(FAKE_SCRIPT, "V3");
    const d = fakeDeployment(chain, undefined, { walletPolicy });
    const walletUtxo = chain.mint(
      scriptAddressOf(walletPolicy, 0),
      { lovelace: 3_000_000n, [walletPolicy + "77"]: 1n },
      "d8799f8080ff",
    );
    const settingsUtxo = chain.mint(keyAddress("00".repeat(28)), { lovelace: 2_000_000n });
    const auth: BorrowerAuth = {
      kind: "smartWallet",
      walletUtxo,
      members: ["c1".repeat(28), "c2".repeat(28)],
      script: { code: FAKE_SCRIPT, version: "V3" },
      settingsUtxo,
    };
    const { parts, credential } = borrowerAuthParts(d, "00".repeat(28), auth, null);
    const flat = (parts as unknown[]).flat(4).filter(Boolean) as { kind: string }[];
    expect(flat.filter((p) => p.kind === "guard")).toHaveLength(2);
    expect(flat.filter((p) => p.kind === "withdrawal")).toHaveLength(1);
    expect(flat.filter((p) => p.kind === "spend")).toHaveLength(1);
    expect(flat.filter((p) => p.kind === "referenceInput")).toHaveLength(1);
    const cont = flat.find((p) => p.kind === "output") as unknown as { output: { address: string } };
    expect(cont.output.address).toBe(walletUtxo.output.address);
    expect(credential.kind).toBe("script");
  });
});
