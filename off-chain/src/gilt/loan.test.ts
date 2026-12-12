// Shape tests for the loan lifecycle builders and the keeper crank. Like the
// auction tests, everything runs offline over a mocked UTxO set, and Mesh's
// local evaluator runs the real validators: the Gilt bid / collateral /
// vault / coupon / issuance / transfer scripts and the CIP-113 core (PLB,
// PLG, core transfer, issuance logic, issuance_mint) against a mocked
// protocol-params UTxO and registry node (test-support/chain.ts
// `withCoreState`). A build that returns therefore passed every script.

import { scriptAddressOf } from "@contracts-library/meshjs";
import { applyCborEncoding, type BuiltOutput, output, type PartEntry, resolveScriptHash, serializeData, type UTxO } from "@meshsdk/core";
import { beforeEach, describe, expect, it } from "vitest";

import { envFor, fakeDeployment, fundedWallet, MockChain, type Clock, withCoreState } from "../test-support/chain.js";
import { cancelAuction, closeAuction, commitBids, createAuction, type OneShot, revealBids, type TermsInput } from "./auction.js";
import {
  certificateDatumToData,
  parseAuctionDatum,
  parseCertificateDatum,
  parseCollateralDatum,
  parseVaultDatum,
  payoutTagToData,
} from "./datum.js";
import type { GiltDeployment } from "./deploy.js";
import { crank } from "./keeper.js";
import {
  certAddress,
  certMint,
  claimCoupon,
  fundWinner,
  fundWinnersParts,
  recoverParts,
  redeemCouponsParts,
  graduate,
  recover,
  redeemCoupons,
  refundBid,
  releaseCollateral,
  repay,
  settleUnrevealed,
  sweepLeftover,
  transferCert,
  triggerDefault,
} from "./loan.js";
import { coupon as couponOf, due, fee, penalty, share } from "./math.js";
import { collateralName, couponName, vaultName } from "./names.js";
import { councilAddress, councilScript, sweepToWallet } from "./wallet.js";
import { ALL_REF_SCRIPTS, buildTx, type ChainEnv, lovelaceOf, publishRefScripts, type Wallet } from "./tx.js";

const COLL_POLICY = "c0".repeat(28);
const COLL_NAME = "636f6c6c";
const COLL_UNIT = COLL_POLICY + COLL_NAME;
const COLL_QTY = 10_003n;
const LOT = 100_000_000n;
const T0 = 1_700_000_100_000;
const DAY = 86_400_000;
const COMMIT = T0 + 120_000;
const REVEAL = COMMIT + 120_000;
const LOAN_START = REVEAL + 60_000;
const salt = (n: number) => n.toString(16).padStart(2, "0").repeat(32);
const key = (r: OneShot) => `${r.txHash}#${r.outputIndex}`;

const terms = (over: Partial<TermsInput> = {}): TermsInput => ({
  lot: LOT,
  targetLots: 2,
  minFillLots: 1,
  maxRateBps: 2000,
  intervalMs: DAY,
  periods: 2,
  graceMs: 3_600_000,
  fundingWindowMs: 60_000,
  commitDeadline: COMMIT,
  revealDeadline: REVEAL,
  collateral: { policy: COLL_POLICY, name: COLL_NAME, quantity: COLL_QTY },
  ...over,
});

const datumOf = (o: BuiltOutput): string => {
  if (o.datum?.type !== "inline") throw new Error("no inline datum");
  return o.datum.data.content;
};
const tagOf = (source: OneShot) => serializeData(payoutTagToData({ source }));
const units = (o: BuiltOutput) => Object.keys(o.value).filter((u) => u !== "lovelace").sort();

/** The transaction's mint, by policy then name: Σ outputs − Σ inputs of every token. */
function mintOf(built: { inputs: { value: Record<string, bigint> }[]; outputs: { value: Record<string, bigint> }[] }) {
  const net = new Map<string, bigint>();
  for (const o of built.outputs) for (const [u, q] of Object.entries(o.value)) if (u !== "lovelace") net.set(u, (net.get(u) ?? 0n) + q);
  for (const i of built.inputs) for (const [u, q] of Object.entries(i.value)) if (u !== "lovelace") net.set(u, (net.get(u) ?? 0n) - q);
  const out: Record<string, Record<string, bigint>> = {};
  for (const [u, q] of net) if (q !== 0n) (out[u.slice(0, 56)] ??= {})[u.slice(56)] = q;
  return out;
}

interface World {
  chain: MockChain;
  clock: Clock;
  env: ChainEnv;
  d: GiltDeployment;
  borrower: Wallet;
  l1: Wallet;
  l2: Wallet;
  l3: Wallet;
  keeper: Wallet;
}

async function world(): Promise<World> {
  const chain = new MockChain();
  const clock = { now: T0 };
  const env = envFor(chain, clock);
  let d = withCoreState(chain, fakeDeployment(chain));
  const borrower = fundedWallet(chain, "b0".repeat(28), { [COLL_UNIT]: COLL_QTY });
  const l1 = fundedWallet(chain, "11".repeat(28));
  const l2 = fundedWallet(chain, "12".repeat(28));
  const l3 = fundedWallet(chain, "13".repeat(28));
  const keeper = fundedWallet(chain, "4b".repeat(28));
  const pub = await publishRefScripts(d, keeper, env, ALL_REF_SCRIPTS);
  for (const tx of pub.txs) chain.apply(tx);
  d = { ...d, refScripts: pub.refScripts };
  return { chain, clock, env, d, borrower, l1, l2, l3, keeper };
}

interface Loan {
  loanId: string;
  /** l1 @ 500 and l2 @ 800 win (target 2), l3 @ 1500 loses. */
  bids: { l1: OneShot; l2: OneShot; l3: OneShot };
}

/** Create, commit (one bid each), reveal; with `close`, also close (Settled at 800). */
async function revealed(w: World, over: Partial<TermsInput> = {}): Promise<Loan> {
  const c = await createAuction(w.d, w.borrower, terms(over), { kind: "key" }, w.env);
  w.chain.apply(c.built);
  const loanId = c.loanId;
  w.clock.now = T0 + 10_000;
  const refs: OneShot[] = [];
  const plan: [Wallet, number, number][] = [
    [w.l1, 500, 1],
    [w.l2, 800, 2],
    [w.l3, 1500, 3],
  ];
  for (const [wal, rateBps, n] of plan) {
    const r = await commitBids(w.d, wal, loanId, [{ rateBps, salt: salt(n) }], w.env);
    w.chain.apply(r.built);
    refs.push(r.outRefs[0]);
  }
  w.clock.now = COMMIT + 10_000;
  // A reveal recreates the bid: its RevealedBid continuation is a new outref.
  const revealedRefs: OneShot[] = [];
  const bidAddr = scriptAddressOf(w.d.scripts.hashes.bid, 0);
  for (const [i, [wal, rateBps, n]] of plan.entries()) {
    const r = await revealBids(w.d, wal, loanId, [{ outRef: refs[i], rateBps, salt: salt(n) }], w.env);
    w.chain.apply(r.built);
    const o = r.built.outputs.find((x) => x.address === bidAddr)!;
    revealedRefs.push({ txHash: o.txHash, outputIndex: o.outputIndex });
  }
  return { loanId, bids: { l1: revealedRefs[0], l2: revealedRefs[1], l3: revealedRefs[2] } };
}

async function settled(w: World, over: Partial<TermsInput> = {}): Promise<Loan> {
  const loan = await revealed(w, over);
  w.clock.now = REVEAL + 10_000;
  const r = await closeAuction(w.d, w.keeper, loan.loanId, w.env);
  w.chain.apply(r.built);
  return loan;
}

/** The certificate UTxO a Fund minted (the output at the PLB). */
function certIn(w: World, res: { built: { outputs: BuiltOutput[] } }): UTxO {
  const o = res.built.outputs.find((x) => Object.keys(x.value).some((u) => u.startsWith(w.d.scripts.hashes.cipPolicy)));
  if (!o) throw new Error("no cert output");
  const u = w.chain.utxos.get(`${o.txHash}#${o.outputIndex}`);
  if (!u) throw new Error("cert not applied");
  return u;
}

/** Fund both winners; returns their certificate UTxOs. */
async function funded(w: World, loan: Loan): Promise<{ c1: UTxO; c2: UTxO }> {
  const f1 = await fundWinner(w.d, w.keeper, loan.bids.l1, w.env);
  w.chain.apply(f1.built);
  const f2 = await fundWinner(w.d, w.keeper, loan.bids.l2, w.env);
  w.chain.apply(f2.built);
  return { c1: certIn(w, f1), c2: certIn(w, f2) };
}

const vaultUtxo = (w: World, loanId: string) =>
  w.chain.at(scriptAddressOf(w.d.scripts.hashes.vault, 0)).find((u) =>
    u.output.amount.some((a) => a.unit === w.d.scripts.hashes.auction + vaultName(loanId)),
  )!;
const collateralUtxo = (w: World, loanId: string) =>
  w.chain.at(scriptAddressOf(w.d.scripts.hashes.collateral, 0)).find((u) =>
    u.output.amount.some((a) => a.unit === w.d.scripts.hashes.auction + collateralName(loanId)),
  )!;

describe("loan builders (offline, validators and CIP-113 core evaluated)", () => {
  let w: World;
  beforeEach(async () => {
    w = await world();
  });

  it("fundWinner mints cert to owner stake at PLB with loan_start", async () => {
    const loan = await settled(w);
    const res = await fundWinner(w.d, w.keeper, loan.bids.l1, w.env);
    const h = w.d.scripts.hashes;
    const certUnit = h.cipPolicy + "00";
    const certs = res.built.outputs.filter((o) => o.value[certUnit] !== undefined);
    expect(certs).toHaveLength(1);
    expect(certs[0].address).toBe(certAddress(w.d, { kind: "key", hash: w.l1.keyHash }, 0));
    expect(units(certs[0])).toEqual([certUnit]);
    expect(certs[0].value[certUnit]).toBe(1n);
    expect(certs[0].script).toBeUndefined();
    expect(parseCertificateDatum(datumOf(certs[0]))).toEqual({
      start: LOAN_START,
      commit: null,
      cntPolicy: h.couponPolicy,
      loanId: loan.loanId,
    });
    // Principal and fee, each tagged with the bid.
    const f = fee(LOT, 100);
    const tagged = res.built.outputs.filter((o) => o.datum?.type === "inline" && datumOf(o) === tagOf(loan.bids.l1));
    const toBorrower = tagged.filter((o) => o.address === w.borrower.address);
    expect(toBorrower.reduce((s, o) => s + o.value.lovelace, 0n)).toBeGreaterThanOrEqual(LOT - f);
    const feeAddr = parseAuctionDatum(w.chain.at(scriptAddressOf(h.auction, 0))[0].output.plutusData!).terms.feeAddress;
    expect(tagged.filter((o) => o.address === feeAddr).reduce((s, o) => s + o.value.lovelace, 0n)).toBeGreaterThanOrEqual(f);
    // Collateral counts the funding; value unchanged.
    const coll = res.built.outputs.find((o) => o.value[h.auction + collateralName(loan.loanId)] === 1n)!;
    expect(parseCollateralDatum(datumOf(coll))).toEqual({ loanId: loan.loanId, phase: { kind: "Locked", funded: 1 } });
    expect(coll.value[COLL_UNIT]).toBe(COLL_QTY);
    expect(mintOf(res.built)).toEqual(
      expect.objectContaining({ [h.bid]: { [loan.loanId]: -1n }, [h.cipPolicy]: { "00": 1n } }),
    );
    expect(res.built.validity?.until).toBeLessThanOrEqual(LOAN_START);
    // Every script ran.
    expect(res.built.redeemers.length).toBeGreaterThanOrEqual(5);
    for (const r of res.built.redeemers) expect(Number(r.exUnits.steps)).toBeGreaterThan(0);
  });

  it("fundWinner refuses a loser and a funding after loan_start", async () => {
    const loan = await settled(w);
    await expect(fundWinner(w.d, w.keeper, loan.bids.l3, w.env)).rejects.toThrow(/does not win/);
    w.clock.now = LOAN_START + 1_000;
    await expect(fundWinner(w.d, w.keeper, loan.bids.l1, w.env)).rejects.toThrow(/too late/);
  });

  it("refundBid pays a loser its lot, tagged; a winner only after loan_start", async () => {
    const loan = await settled(w);
    const r = await refundBid(w.d, w.keeper, loan.bids.l3, w.env);
    const out = r.built.outputs.filter((o) => o.address === w.l3.address && o.datum?.type === "inline");
    expect(out).toHaveLength(1);
    expect(datumOf(out[0])).toBe(tagOf(loan.bids.l3));
    expect(out[0].value.lovelace).toBeGreaterThanOrEqual(LOT);
    // A winner cannot be refunded before loan_start.
    await expect(refundBid(w.d, w.keeper, loan.bids.l1, w.env)).rejects.toThrow(/winning bid/);
    // After loan_start an unfunded winner is refunded (no penalty).
    w.clock.now = LOAN_START + 5_000;
    const late = await refundBid(w.d, w.keeper, loan.bids.l1, w.env);
    expect(late.built.validity?.from).toBeGreaterThan(LOAN_START);
  });

  it("settleUnrevealed pays refund lot - penalty and payout the penalty", async () => {
    const c = await createAuction(w.d, w.borrower, terms(), { kind: "key" }, w.env);
    w.chain.apply(c.built);
    w.clock.now = T0 + 10_000;
    const b = await commitBids(w.d, w.l1, c.loanId, [{ rateBps: 500, salt: salt(9) }], w.env);
    w.chain.apply(b.built);
    w.clock.now = REVEAL + 10_000;
    const cl = await closeAuction(w.d, w.keeper, c.loanId, w.env);
    w.chain.apply(cl.built);
    expect(cl.clearing.kind).toBe("fail");
    const r = await settleUnrevealed(w.d, w.keeper, b.outRefs[0], w.env);
    const pen = penalty(LOT, 200);
    const tagged = r.built.outputs.filter((o) => o.datum?.type === "inline" && datumOf(o) === tagOf(b.outRefs[0]));
    // borrower == payout here is a different key from l1, so two tagged outputs.
    const toRefund = tagged.filter((o) => o.address === w.l1.address);
    const toPayout = tagged.filter((o) => o.address === w.borrower.address);
    expect(toRefund[0].value.lovelace).toBeGreaterThanOrEqual(LOT - pen);
    expect(toPayout[0].value.lovelace).toBeGreaterThanOrEqual(pen);
    expect(mintOf(r.built)).toEqual(expect.objectContaining({ [w.d.scripts.hashes.bid]: { [c.loanId]: -1n } }));
  });

  it("repay continues the vault exactly and refuses over the due(N) cap on FUNDED lots", async () => {
    const loan = await settled(w);
    await funded(w, { ...loan, bids: { ...loan.bids } });
    const a = parseAuctionDatum(w.chain.at(scriptAddressOf(w.d.scripts.hashes.auction, 0))[0].output.plutusData!);
    if (a.phase.kind !== "Settled") throw new Error("not settled");
    const cap = due(2, 2, 2, a.phase.coupon, LOT);
    await expect(repay(w.d, w.borrower, loan.loanId, cap + 1n, undefined, w.env)).rejects.toThrow(/cap/);
    const before = vaultUtxo(w, loan.loanId);
    const r = await repay(w.d, w.borrower, loan.loanId, 1_000_000n, undefined, w.env);
    const v = r.built.outputs.find((o) => o.value[w.d.scripts.hashes.auction + vaultName(loan.loanId)] === 1n)!;
    expect(v.value.lovelace).toBe(lovelaceOf(before) + 1_000_000n);
    expect(units(v)).toEqual([w.d.scripts.hashes.auction + vaultName(loan.loanId)]);
    expect(parseVaultDatum(datumOf(v))).toEqual({ loanId: loan.loanId, paid: 1_000_000n });
  });

  it("repay caps at FUNDED, not accepted: one funded winner of two", async () => {
    const loan = await settled(w);
    const f1 = await fundWinner(w.d, w.keeper, loan.bids.l1, w.env);
    w.chain.apply(f1.built);
    const a = parseAuctionDatum(w.chain.at(scriptAddressOf(w.d.scripts.hashes.auction, 0))[0].output.plutusData!);
    if (a.phase.kind !== "Settled") throw new Error("not settled");
    const capFunded = due(2, 2, 1, a.phase.coupon, LOT);
    await expect(repay(w.d, w.borrower, loan.loanId, capFunded + 1n, undefined, w.env)).rejects.toThrow(/cap/);
    const r = await repay(w.d, w.borrower, loan.loanId, capFunded, undefined, w.env);
    expect(r.txHex.length).toBeGreaterThan(0);
  });

  it("redeemCoupons pays exact sum", async () => {
    const loan = await settled(w);
    const { c1 } = await funded(w, loan);
    const a = parseAuctionDatum(w.chain.at(scriptAddressOf(w.d.scripts.hashes.auction, 0))[0].output.plutusData!);
    if (a.phase.kind !== "Settled") throw new Error("not settled");
    const c = a.phase.coupon;
    expect(c).toBe(couponOf(LOT, 800, BigInt(DAY)));
    const rp = await repay(w.d, w.borrower, loan.loanId, due(2, 2, 2, c, LOT), undefined, w.env);
    w.chain.apply(rp.built);
    // Too early for step 1.
    await expect(claimCoupon(w.d, w.l1, c1.input, w.env)).rejects.toThrow(/too early/);
    // Claim steps 1 and 2.
    w.clock.now = LOAN_START + 2 * DAY + 1_000;
    const k1 = await claimCoupon(w.d, w.l1, c1.input, w.env);
    w.chain.apply(k1.built);
    const cip = w.d.scripts.hashes.cipPolicy;
    const cont1 = k1.built.outputs.find((o) => o.value[cip + "01"] === 1n)!;
    expect(datumOf(cont1)).toBe(c1.output.plutusData);
    expect(mintOf(k1.built)[cip]).toEqual({ "00": -1n, "01": 1n });
    const cname = couponName(loan.loanId, c);
    expect(mintOf(k1.built)[w.d.scripts.hashes.couponPolicy]).toEqual({ [cname]: 1n });
    const k2 = await claimCoupon(w.d, w.l1, { txHash: cont1.txHash, outputIndex: cont1.outputIndex }, w.env);
    w.chain.apply(k2.built);
    const couponUnit = w.d.scripts.hashes.couponPolicy + cname;
    const coupons = w.chain.at(w.l1.address).filter((u) => u.output.amount.some((x) => x.unit === couponUnit));
    expect(coupons).toHaveLength(2);
    const vaultBefore = vaultUtxo(w, loan.loanId);
    const r = await redeemCoupons(w.d, w.l1, loan.loanId, coupons, w.env);
    const v = r.built.outputs.find((o) => o.value[w.d.scripts.hashes.auction + vaultName(loan.loanId)] === 1n)!;
    // The vault loses exactly the burned value, paid out tagged with the vault input.
    expect(lovelaceOf(vaultBefore) - v.value.lovelace).toBe(2n * c);
    expect(datumOf(v)).toBe(vaultBefore.output.plutusData);
    const pay = r.built.outputs.filter((o) => o.address === w.l1.address && o.datum?.type === "inline");
    expect(pay).toHaveLength(1);
    expect(datumOf(pay[0])).toBe(tagOf(vaultBefore.input));
    expect(pay[0].value.lovelace).toBeGreaterThanOrEqual(2n * c);
    expect(mintOf(r.built)[w.d.scripts.hashes.couponPolicy]).toEqual({ [cname]: -2n });
  });

  it("graduate burns the final certificate for the principal coupon; release returns the collateral", async () => {
    const loan = await settled(w);
    const { c2 } = await funded(w, loan);
    const a = parseAuctionDatum(w.chain.at(scriptAddressOf(w.d.scripts.hashes.auction, 0))[0].output.plutusData!);
    if (a.phase.kind !== "Settled") throw new Error("not settled");
    // Before full repayment, graduation and release are refused off-chain.
    w.clock.now = LOAN_START + 2 * DAY + 1_000;
    let cert = c2;
    for (let k = 0; k < 2; k++) {
      const r = await claimCoupon(w.d, w.l2, cert.input, w.env);
      w.chain.apply(r.built);
      const o = r.built.outputs.find((x) => Object.keys(x.value).some((u) => u.startsWith(w.d.scripts.hashes.cipPolicy)))!;
      cert = w.chain.utxos.get(`${o.txHash}#${o.outputIndex}`)!;
    }
    await expect(graduate(w.d, w.l2, cert.input, w.env)).rejects.toThrow(/not fully repaid/);
    await expect(releaseCollateral(w.d, w.borrower, loan.loanId, { kind: "key" }, w.env)).rejects.toThrow(/not fully repaid/);
    const rp = await repay(w.d, w.borrower, loan.loanId, due(2, 2, 2, a.phase.coupon, LOT), undefined, w.env);
    w.chain.apply(rp.built);
    const g = await graduate(w.d, w.l2, cert.input, w.env);
    const h = w.d.scripts.hashes;
    expect(mintOf(g.built)[h.cipPolicy]).toEqual({ "02": -1n });
    expect(mintOf(g.built)[h.couponPolicy]).toEqual({ [couponName(loan.loanId, LOT)]: 1n });
    expect(g.built.outputs.some((o) => Object.keys(o.value).some((u) => u.startsWith(h.cipPolicy)))).toBe(false);
    const rel = await releaseCollateral(w.d, w.borrower, loan.loanId, { kind: "key" }, w.env);
    const collIn = collateralUtxo(w, loan.loanId);
    const pay = rel.built.outputs.filter((o) => o.address === w.borrower.address && o.datum?.type === "inline");
    expect(datumOf(pay[0])).toBe(tagOf(collIn.input));
    expect(pay[0].value[COLL_UNIT]).toBe(COLL_QTY);
    const cont = rel.built.outputs.find((o) => o.value[h.auction + collateralName(loan.loanId)] === 1n)!;
    expect(parseCollateralDatum(datumOf(cont)).phase).toEqual({ kind: "Released" });
    expect(units(cont)).toEqual([h.auction + collateralName(loan.loanId)]);
    expect(cont.value.lovelace).toBe(lovelaceOf(collIn));
  });

  it("recover pays share", async () => {
    const loan = await settled(w);
    const { c1, c2 } = await funded(w, loan);
    // Nothing repaid: step 1 is overdue once its grace has passed.
    w.clock.now = LOAN_START + DAY + 1_000;
    await expect(triggerDefault(w.d, w.keeper, loan.loanId, w.env)).rejects.toThrow(/no step is overdue/);
    w.clock.now = LOAN_START + DAY + 3_600_000 + 5_000;
    const td = await triggerDefault(w.d, w.keeper, loan.loanId, w.env);
    w.chain.apply(td.built);
    const h = w.d.scripts.hashes;
    const collNft = h.auction + collateralName(loan.loanId);
    const dflt = parseCollateralDatum(datumOf(td.built.outputs.find((o) => o.value[collNft] === 1n)!)).phase;
    expect(dflt.kind).toBe("Defaulted");
    if (dflt.kind !== "Defaulted") return;
    expect(dflt.live).toBe(2);
    expect(dflt.defaultedAt).toBe(td.built.validity?.from);

    const in1 = collateralUtxo(w, loan.loanId);
    const r1 = await recover(w.d, w.l1, c1.input, w.env);
    const s1 = share(COLL_QTY, 2);
    expect(s1).toBe(5001n);
    const pay1 = r1.built.outputs.filter((o) => o.datum?.type === "inline" && datumOf(o) === tagOf(in1.input));
    expect(pay1.reduce((s, o) => s + (o.value[COLL_UNIT] ?? 0n), 0n)).toBe(s1);
    expect(mintOf(r1.built)[h.cipPolicy]).toEqual({ "00": -1n });
    expect(mintOf(r1.built)[h.couponPolicy]).toBeUndefined();
    const cont1 = r1.built.outputs.find((o) => o.value[collNft] === 1n)!;
    expect(cont1.value[COLL_UNIT]).toBe(COLL_QTY - s1);
    expect(parseCollateralDatum(datumOf(cont1)).phase).toEqual({ kind: "Defaulted", live: 1, defaultedAt: dflt.defaultedAt });
    w.chain.apply(r1.built);

    // The last holder takes the remainder; then the leftover vault is swept.
    const in2 = collateralUtxo(w, loan.loanId);
    const r2 = await recover(w.d, w.l2, c2.input, w.env);
    const pay2 = r2.built.outputs.filter((o) => o.datum?.type === "inline" && datumOf(o) === tagOf(in2.input));
    expect(pay2.reduce((s, o) => s + (o.value[COLL_UNIT] ?? 0n), 0n)).toBe(COLL_QTY - s1);
    w.chain.apply(r2.built);

    await expect(sweepLeftover(w.d, w.keeper, loan.loanId, w.env)).rejects.toThrow(/too early/);
    w.clock.now = LOAN_START + 2 * DAY + 60_000 + 5_000;
    const vIn = vaultUtxo(w, loan.loanId);
    const sw = await sweepLeftover(w.d, w.keeper, loan.loanId, w.env);
    expect(mintOf(sw.built)[h.auction]).toEqual({ [vaultName(loan.loanId)]: -1n });
    const pay = sw.built.outputs.filter((o) => o.address === w.borrower.address && o.datum?.type === "inline");
    expect(datumOf(pay[0])).toBe(tagOf(vIn.input));
    expect(pay[0].value.lovelace).toBeGreaterThanOrEqual(lovelaceOf(vIn));
  });

  it("refuses a repay once the collateral is Released, and certificate actions by a non-holder", async () => {
    const loan = await settled(w);
    const { c1 } = await funded(w, loan);
    w.clock.now = LOAN_START + DAY + 1_000;
    await expect(claimCoupon(w.d, w.l2, c1.input, w.env)).rejects.toThrow(/held by key:1111.*not by this wallet/);
    await expect(recover(w.d, w.l2, c1.input, w.env)).rejects.toThrow(/not by this wallet/);
    await expect(transferCert(w.d, w.l2, c1.input, "99".repeat(28), w.env)).rejects.toThrow(/not by this wallet/);
    const a = parseAuctionDatum(w.chain.at(scriptAddressOf(w.d.scripts.hashes.auction, 0))[0].output.plutusData!);
    if (a.phase.kind !== "Settled") throw new Error("not settled");
    const rp = await repay(w.d, w.borrower, loan.loanId, due(2, 2, 2, a.phase.coupon, LOT), undefined, w.env);
    w.chain.apply(rp.built);
    const rel = await releaseCollateral(w.d, w.borrower, loan.loanId, { kind: "key" }, w.env);
    w.chain.apply(rel.built);
    await expect(repay(w.d, w.borrower, loan.loanId, 1n, undefined, w.env)).rejects.toThrow(/closed \(collateral Released\)/);
  });

  it("transferCert moves the certificate to a new stake, datum byte-for-byte", async () => {
    const loan = await settled(w);
    const { c1 } = await funded(w, loan);
    const to = "99".repeat(28);
    const r = await transferCert(w.d, w.l1, c1.input, to, w.env);
    const cip = w.d.scripts.hashes.cipPolicy;
    const out = r.built.outputs.filter((o) => o.value[cip + "00"] === 1n);
    expect(out).toHaveLength(1);
    expect(out[0].address).toBe(certAddress(w.d, { kind: "key", hash: to }, 0));
    expect(datumOf(out[0])).toBe(c1.output.plutusData);
    expect(r.built.signers.keys.map((k) => k.keyHash)).toContain(w.l1.keyHash);
  });
});

describe("keeper crank", () => {
  let w: World;
  beforeEach(async () => {
    w = await world();
  });

  const submitTo = (w: World) => async (r: { built: Parameters<MockChain["apply"]>[0] }) => {
    w.chain.apply(r.built);
  };

  it("closes, then funds winners and refunds the loser, then idles", async () => {
    const loan = await revealed(w);
    w.clock.now = REVEAL + 10_000;
    const first = await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    expect(first.closed).toEqual([loan.loanId]);
    expect(first.funded).toEqual([]);
    const second = await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    expect(second.funded.sort()).toEqual([key(loan.bids.l1), key(loan.bids.l2)].sort());
    expect(second.refunded).toEqual([key(loan.bids.l3)]);
    expect(second.errors).toEqual([]);
    const coll = parseCollateralDatum(collateralUtxo(w, loan.loanId).output.plutusData!);
    expect(coll.phase).toEqual({ kind: "Locked", funded: 2 });
  });

  it("crank is idempotent on a settled-and-funded loan (no-op)", async () => {
    const loan = await settled(w);
    await funded(w, loan);
    const rf = await refundBid(w.d, w.keeper, loan.bids.l3, w.env);
    w.chain.apply(rf.built);
    const before = [...w.chain.utxos.keys()].sort();
    const r = await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    expect(r).toEqual({ closed: [], funded: [], refunded: [], settled: [], defaulted: [], txs: [], errors: [] });
    expect([...w.chain.utxos.keys()].sort()).toEqual(before);
  });

  it("crank with loanIds leaves other loans alone", async () => {
    const loan = await settled(w);
    await funded(w, loan);
    const rf = await refundBid(w.d, w.keeper, loan.bids.l3, w.env);
    w.chain.apply(rf.built);
    w.clock.now = LOAN_START + DAY + 3_600_000 + 5_000;
    const other = await crank(w.d, w.keeper, w.env, { submit: submitTo(w), loanIds: ["00".repeat(28)] });
    expect(other.defaulted).toEqual([]);
    expect(other.txs).toHaveLength(0);
    const mine = await crank(w.d, w.keeper, w.env, { submit: submitTo(w), loanIds: [loan.loanId] });
    expect(mine.defaulted).toEqual([loan.loanId]);
  });

  it("triggers a default once a step is past grace and underpaid", async () => {
    const loan = await settled(w);
    await funded(w, loan);
    const rf = await refundBid(w.d, w.keeper, loan.bids.l3, w.env);
    w.chain.apply(rf.built);
    w.clock.now = LOAN_START + DAY + 3_600_000 + 5_000;
    const r = await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    expect(r.defaulted).toEqual([loan.loanId]);
    const again = await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    expect(again.defaulted).toEqual([]);
  });

  it("refunds every bid of a Cancelled loan, Sealed included, in full", async () => {
    const c = await createAuction(w.d, w.borrower, terms(), { kind: "key" }, w.env);
    w.chain.apply(c.built);
    w.clock.now = T0 + 10_000;
    const b1 = await commitBids(w.d, w.l1, c.loanId, [{ rateBps: 500, salt: salt(1) }], w.env);
    w.chain.apply(b1.built);
    const b2 = await commitBids(w.d, w.l2, c.loanId, [{ rateBps: 800, salt: salt(2) }], w.env);
    w.chain.apply(b2.built);
    const x = await cancelAuction(w.d, w.borrower, c.loanId, { kind: "key" }, w.env);
    w.chain.apply(x.built);
    const r = await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    expect(r.refunded.sort()).toEqual([key(b1.outRefs[0]), key(b2.outRefs[0])].sort());
    expect(r.settled).toEqual([]);
    expect(r.errors).toEqual([]);
    for (const [wal, ref] of [[w.l1, b1.outRefs[0]], [w.l2, b2.outRefs[0]]] as const) {
      const paid = w.chain.at(wal.address).filter((u) => u.output.plutusData === tagOf(ref));
      expect(paid.reduce((s, u) => s + lovelaceOf(u), 0n)).toBeGreaterThanOrEqual(LOT);
    }
  });

  it("on a Failed loan refunds the Revealed bid and settles the Sealed one with the penalty", async () => {
    // min fill 2: one revealed lot fails the auction.
    const c = await createAuction(w.d, w.borrower, terms({ minFillLots: 2 }), { kind: "key" }, w.env);
    w.chain.apply(c.built);
    w.clock.now = T0 + 10_000;
    const b1 = await commitBids(w.d, w.l1, c.loanId, [{ rateBps: 500, salt: salt(1) }], w.env);
    w.chain.apply(b1.built);
    const b2 = await commitBids(w.d, w.l2, c.loanId, [{ rateBps: 800, salt: salt(2) }], w.env);
    w.chain.apply(b2.built);
    w.clock.now = COMMIT + 10_000;
    const rv = await revealBids(w.d, w.l1, c.loanId, [{ outRef: b1.outRefs[0], rateBps: 500, salt: salt(1) }], w.env);
    w.chain.apply(rv.built);
    const revealedRef = rv.built.outputs.find((o) => o.address === scriptAddressOf(w.d.scripts.hashes.bid, 0))!;
    w.clock.now = REVEAL + 10_000;
    const first = await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    expect(first.closed).toEqual([c.loanId]);
    const second = await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    expect(second.refunded).toEqual([key(revealedRef)]);
    expect(second.settled).toEqual([key(b2.outRefs[0])]);
    expect(second.errors).toEqual([]);
    const pen = w.chain.at(w.borrower.address).filter((u) => u.output.plutusData === tagOf(b2.outRefs[0]));
    expect(pen.reduce((s, u) => s + lovelaceOf(u), 0n)).toBeGreaterThanOrEqual(penalty(LOT, 200));
    const third = await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    expect(third.txs).toEqual([]);
  });

  it("isolates failures: a failing submit and a broken loan do not stop the rest", async () => {
    // Loan A: settled, funded, loser refunded, then its vault vanishes (a
    // broken read). Loan B: revealed and past its reveal deadline.
    const a = await settled(w);
    await funded(w, a);
    const rf = await refundBid(w.d, w.keeper, a.bids.l3, w.env);
    w.chain.apply(rf.built);
    w.clock.now = LOAN_START + DAY + 3_600_000 + 5_000;
    const v = vaultUtxo(w, a.loanId);
    w.chain.utxos.delete(`${v.input.txHash}#${v.input.outputIndex}`);
    // Loan B, created later with its own collateral.
    w.chain.mint(w.borrower.address, { lovelace: 5_000_000n, [COLL_UNIT]: COLL_QTY });
    const t0 = w.clock.now;
    const cb = await createAuction(
      w.d,
      w.borrower,
      terms({ commitDeadline: t0 + 120_000, revealDeadline: t0 + 240_000 }),
      { kind: "key" },
      w.env,
    );
    w.chain.apply(cb.built);
    w.clock.now = t0 + 10_000;
    const s1 = await commitBids(w.d, w.l1, cb.loanId, [{ rateBps: 500, salt: salt(5) }], w.env);
    w.chain.apply(s1.built);
    const s2 = await commitBids(w.d, w.l2, cb.loanId, [{ rateBps: 500, salt: salt(6) }], w.env);
    w.chain.apply(s2.built);
    const x = await cancelAuction(w.d, w.borrower, cb.loanId, { kind: "key" }, w.env);
    w.chain.apply(x.built);
    // The first submit of the pass fails; everything else goes through.
    let calls = 0;
    const flaky = async (r: { built: Parameters<MockChain["apply"]>[0] }) => {
      calls += 1;
      if (calls === 1) throw new Error("submit: node unreachable");
      w.chain.apply(r.built);
    };
    const r = await crank(w.d, w.keeper, w.env, { submit: flaky });
    expect(r.refunded).toHaveLength(1);
    expect(r.errors.some((m) => /node unreachable/.test(m))).toBe(true);
    expect(r.errors.some((m) => m.startsWith(`loan ${a.loanId}:`) && /vault/.test(m))).toBe(true);
    expect(r.errors).toHaveLength(2);
  });

  it("falls back to single Funds when the batch fails", async () => {
    const loan = await revealed(w);
    w.clock.now = REVEAL + 10_000;
    await crank(w.d, w.keeper, w.env, { submit: submitTo(w) });
    let calls = 0;
    const rejectBatch = async (r: { built: Parameters<MockChain["apply"]>[0] & { outputs: BuiltOutput[] } }) => {
      calls += 1;
      const certs = r.built.outputs.filter((o) => o.value[w.d.scripts.hashes.cipPolicy + "00"] !== undefined);
      if (certs.length > 1) throw new Error("submit: ExUnitsTooBigUTxO");
      w.chain.apply(r.built);
    };
    const r = await crank(w.d, w.keeper, w.env, { submit: rejectBatch });
    expect(r.funded.sort()).toEqual([key(loan.bids.l1), key(loan.bids.l2)].sort());
    expect(r.errors).toEqual([expect.stringMatching(/^fund batch .*ExUnitsTooBigUTxO/)]);
    const coll = parseCollateralDatum(collateralUtxo(w, loan.loanId).output.plutusData!);
    expect(coll.phase).toEqual({ kind: "Locked", funded: 2 });
  });
});

describe("negative evaluations: the builders' own parts, one thing changed", () => {
  // Each control builds; each variant fails in the script it targets. The
  // failing redeemer is named in the error (`<Purpose>[<index>]`), and the
  // test checks that purpose so a failure elsewhere does not pass.
  let w: World;
  beforeEach(async () => {
    w = await world();
  });

  type Part = { kind?: string; label?: string };
  const flat = (ps: PartEntry[]): Part[] =>
    (ps as unknown[]).flat(Infinity as 1).filter((p): p is Part => !!p && typeof p === "object");
  /** `parts` with the part labelled `label` replaced by `by` (or removed). */
  const swap = (ps: PartEntry[], label: string, by: PartEntry | null): PartEntry[] => {
    const all = flat(ps);
    const i = all.findIndex((p) => p.label === label);
    if (i < 0) throw new Error(`no part labelled ${label}`);
    return [...all.slice(0, i), ...(by ? [by] : []), ...all.slice(i + 1)] as PartEntry[];
  };
  const failure = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
    } catch (err) {
      return err instanceof Error ? `${err.message} ${JSON.stringify((err as { details?: unknown }).details ?? "")}` : String(err);
    }
    throw new Error("expected the build to fail");
  };

  it("Fund: a certificate staked to someone other than the bid owner fails FundCert", async () => {
    const loan = await settled(w);
    const parts = await fundWinnersParts(w.d, [loan.bids.l1], w.env);
    await expect(buildTx(w.env, w.keeper, parts)).resolves.toBeDefined();
    const h = w.d.scripts.hashes;
    const datum = serializeData(
      certificateDatumToData({ start: LOAN_START, commit: null, cntPolicy: h.couponPolicy, loanId: loan.loanId }),
    );
    const wrong = output({
      address: certAddress(w.d, { kind: "key", hash: w.l3.keyHash }, 0),
      value: { lovelace: 2_000_000n, [h.cipPolicy + "00"]: 1n },
      datum: { type: "inline", data: { type: "CBOR", content: datum } },
    });
    const msg = (await failure(buildTx(w.env, w.keeper, swap(parts, `cert-${key(loan.bids.l1)}`, wrong))));
    // The Gilt issuance withdraw-0 (FundCert's match_certs) is the script that fails.
    expect(msg).toMatch(/withdrawal: script evaluation failed: Reward\[\d+\] failed/);
    expect(msg).toContain(`script: ${h.issuance}`);
  });

  it("Redeem: a payout without the vault's PayoutTag fails the vault", async () => {
    const loan = await settled(w);
    const { c1 } = await funded(w, loan);
    const a = parseAuctionDatum(w.chain.at(scriptAddressOf(w.d.scripts.hashes.auction, 0))[0].output.plutusData!);
    if (a.phase.kind !== "Settled") throw new Error("not settled");
    const rp = await repay(w.d, w.borrower, loan.loanId, due(2, 2, 2, a.phase.coupon, LOT), undefined, w.env);
    w.chain.apply(rp.built);
    w.clock.now = LOAN_START + DAY + 1_000;
    const k1 = await claimCoupon(w.d, w.l1, c1.input, w.env);
    w.chain.apply(k1.built);
    const unit = w.d.scripts.hashes.couponPolicy + couponName(loan.loanId, a.phase.coupon);
    const coupons = w.chain.at(w.l1.address).filter((u) => u.output.amount.some((x) => x.unit === unit));
    const parts = await redeemCouponsParts(w.d, w.l1, loan.loanId, coupons, w.env);
    await expect(buildTx(w.env, w.l1, parts)).resolves.toBeDefined();
    const untagged = output({ address: w.l1.address, value: { lovelace: 2_000_000n } });
    const msg = (await failure(buildTx(w.env, w.l1, swap(parts, "payout", untagged))));
    expect(msg).toMatch(/spend: script evaluation failed: Spend\[\d+\] failed/);
    expect(msg).toContain(`script: ${w.d.scripts.hashes.vault}`);
  });

  it("Recover: advancing the certificate instead of burning it is refused", async () => {
    const loan = await settled(w);
    const { c1 } = await funded(w, loan);
    w.clock.now = LOAN_START + DAY + 3_600_000 + 5_000;
    const td = await triggerDefault(w.d, w.keeper, loan.loanId, w.env);
    w.chain.apply(td.built);
    const plan = await recoverParts(w.d, w.l1, c1.input, w.env);
    await expect(buildTx(w.env, w.l1, plan.parts)).resolves.toBeDefined();
    const cip = w.d.scripts.hashes.cipPolicy;
    const advanced = [
      certMint(w.d, { "00": -1n, "01": 1n }),
      output({
        address: c1.output.address,
        value: { lovelace: lovelaceOf(c1), [cip + "01"]: 1n },
        datum: { type: "inline", data: { type: "CBOR", content: c1.output.plutusData! } },
      }),
    ];
    const msg = (await failure(buildTx(w.env, w.l1, swap(plan.parts, "certMint", advanced))));
    // The collateral validator's exact-burn rule (the first script to fail;
    // RecoverCert refuses the same mint).
    expect(msg).toMatch(/spend: script evaluation failed: Spend\[\d+\] failed/);
    expect(msg).toContain(`script: ${w.d.scripts.hashes.collateral}`);
  });
});

describe("sweepToWallet", () => {
  // Shape only: the library smart-wallet script is stood in for by an
  // always-succeeds Plutus V3 script (compiled with Aiken), so this checks the
  // parts (native council spends, Deposit, continuation), not the wallet's
  // own rules.
  const FAKE_SCRIPT = {
    code: applyCborEncoding(
      "585c01010029800aba2aba1aab9eaab9dab9a4888896600264653001300600198031803800cc0180092225980099b8748008c01cdd500144c8cc892898050009805180580098041baa0028a51401830060013003375400d149a26cac8009",
    ),
    version: "V3" as const,
  };

  it("moves the council payouts into the wallet UTxO with its datum unchanged", async () => {
    const chain = new MockChain();
    const clock = { now: T0 };
    const env = envFor(chain, clock);
    const d = fakeDeployment(chain);
    const council = [fundedWallet(chain, "a1".repeat(28)), fundedWallet(chain, "a2".repeat(28)), fundedWallet(chain, "a3".repeat(28))];
    const script = councilScript(council.map((c) => c.keyHash), 2);
    const addr = councilAddress(script, 0);
    const src = { txHash: "dd".repeat(32), outputIndex: 0 };
    const p1 = chain.mint(addr, { lovelace: 99_000_000n }, tagOf(src));
    const p2 = chain.mint(addr, { lovelace: 1_000_000n }, tagOf(src));
    const walletDatum = serializeData(certificateDatumToData({ start: 1, commit: null, cntPolicy: "", loanId: "" }));
    const walletAddr = scriptAddressOf(resolveScriptHash(FAKE_SCRIPT.code, "V3"), 0);
    const nft = "5a".repeat(28) + "77";
    const walletUtxo = chain.mint(walletAddr, { lovelace: 3_000_000n, [nft]: 1n }, walletDatum);
    const r = await sweepToWallet(d, council, walletUtxo, [p1, p2], { walletScript: FAKE_SCRIPT }, env);
    const out = r.built.outputs.filter((o) => o.address === walletAddr);
    expect(out).toHaveLength(1);
    expect(out[0].value.lovelace).toBe(103_000_000n);
    expect(out[0].value[nft]).toBe(1n);
    expect(datumOf(out[0])).toBe(walletDatum);
    const spent = r.built.inputs.map((i) => `${i.txHash}#${i.outputIndex}`);
    expect(spent).toEqual(expect.arrayContaining([key(p1.input), key(p2.input), key(walletUtxo.input)]));
    const signers = r.built.signers.keys.map((k) => k.keyHash);
    expect(signers).toEqual(expect.arrayContaining([council[0].keyHash, council[1].keyHash]));
    await expect(sweepToWallet(d, council, walletUtxo, [walletUtxo], { walletScript: FAKE_SCRIPT }, env)).rejects.toThrow(/council address/);
  });
});
