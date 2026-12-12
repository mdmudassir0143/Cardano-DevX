// Plutus Data codecs for every Gilt datum and redeemer. Field and constructor
// order mirror on-chain/lib/gilt/types.ak (exposed to off-chain as the
// blueprint's definitions); `serializeData` of the encoders below is
// byte-for-byte what Aiken's `cbor.serialise` produces (constructor fields as
// indefinite-length arrays), pinned by datum.test.ts against golden CBOR.
//
// Hashes, policy ids and asset names are hex strings. Addresses are bech32;
// parsing one back needs the network id (it is not part of the Plutus form).
// Lovelace amounts are bigint; counts, rates and POSIX-ms times are number.

import { type Credential, credentialToData } from "@contracts-library/meshjs";
import {
  type Data,
  deserializeDatum,
  mConStr,
  mConStr0,
  mConStr1,
  pubKeyAddress,
  scriptAddress,
  serializeAddressObj,
} from "@meshsdk/core";
import { addressToData } from "@contracts-library/meshjs";

export type { Credential };

/** An output reference (a UTxO id). */
export interface OutRef {
  txHash: string;
  outputIndex: number;
}

// ------------------------------------------------------------------- types

export interface GiltParams {
  feeBps: number;
  feeAddress: string;
  penaltyBps: number;
  tickBps: number;
  maxTicks: number;
  minCommitMs: number;
  minRevealMs: number;
  minFundingMs: number;
  minGraceMs: number;
  sweepDelayMs: number;
  paused: boolean;
  attestor: Credential | null;
  requireAttestation: boolean;
}

export interface GiltManifest {
  auction: string;
  bid: string;
  issuance: string;
  cipPolicy: string;
  transfer: string;
  thirdParty: string;
  couponPolicy: string;
  vault: string;
  collateral: string;
  registryNodeCs: string;
  plb: string;
  settingsPolicy: string;
  settingsName: string;
}

export interface Terms {
  borrower: Credential;
  payout: string;
  lot: bigint;
  targetLots: number;
  minFillLots: number;
  maxRateBps: number;
  tickBps: number;
  intervalMs: number;
  periods: number;
  graceMs: number;
  fundingWindowMs: number;
  commitDeadline: number;
  revealDeadline: number;
  collateral: { policy: string; name: string; quantity: bigint };
  attestation: { policy: string; name: string } | null;
  feeBps: number;
  feeAddress: string;
  penaltyBps: number;
  sweepDelayMs: number;
}

export type Phase =
  | { kind: "Bidding" }
  | { kind: "Revealing"; histogram: [number, number][] }
  | { kind: "Cancelled" }
  | { kind: "Failed" }
  | {
      kind: "Settled";
      rateBps: number;
      accepted: number;
      takeAtRate: number;
      coupon: bigint;
      loanStart: number;
    };

export interface AuctionDatum {
  loanId: string;
  terms: Terms;
  phase: Phase;
}

export type AuctionAction =
  | { kind: "CreateAuction"; seed: OutRef }
  | { kind: "CancelAuction" }
  | { kind: "RecordReveal" }
  | { kind: "Close" };

export interface CommitPreimage {
  loanId: string;
  rateBps: number;
  salt: string;
  owner: Credential;
}

export type BidState =
  | { kind: "Sealed"; commitment: string }
  | { kind: "Revealed"; rateBps: number; seq: number };

export interface BidDatum {
  loanId: string;
  owner: Credential;
  refund: string;
  state: BidState;
}

export type BidAction =
  | { kind: "Reveal"; rateBps: number; salt: string }
  | { kind: "Fund" }
  | { kind: "Refund" }
  | { kind: "SettleUnrevealed" };

export type BidMint = "MintBid" | "BurnBid";

export type CollateralPhase =
  | { kind: "Locked"; funded: number }
  | { kind: "Defaulted"; live: number; defaultedAt: number }
  | { kind: "Released" };

export interface CollateralDatum {
  loanId: string;
  phase: CollateralPhase;
}

export type CollateralAction = "CountFunding" | "Release" | "TriggerDefault" | "Recover";

export interface GiltVaultDatum {
  loanId: string;
  paid: bigint;
}

export interface Payout {
  address: string;
  amount: bigint;
}

export type GiltVaultAction =
  | { kind: "Repay" }
  | { kind: "Redeem"; payouts: Payout[] }
  | { kind: "SweepLeftover" };

export interface GiltCertificateDatum {
  start: number;
  commit: Credential | null;
  cntPolicy: string;
  loanId: string;
}

export type GiltMintingAction = "Register" | "FundCert" | "Advance" | "Retire" | "RecoverCert";

export interface PayoutTag {
  source: OutRef;
}

export interface GiltAction {
  loanId: string | null;
  action: string;
}

// ------------------------------------------------------------ primitives

const bool = (b: boolean): Data => (b ? mConStr1([]) : mConStr0([]));
const opt = <T>(v: T | null, f: (x: T) => Data): Data => (v === null ? mConStr1([]) : mConStr0([f(v)]));

export function outRefToData(r: OutRef): Data {
  return mConStr0([r.txHash, r.outputIndex]);
}

export { addressToData, credentialToData };

// --------------------------------------------------------------- encoders

export function giltParamsToData(p: GiltParams): Data {
  return mConStr0([
    p.feeBps,
    addressToData(p.feeAddress),
    p.penaltyBps,
    p.tickBps,
    p.maxTicks,
    p.minCommitMs,
    p.minRevealMs,
    p.minFundingMs,
    p.minGraceMs,
    p.sweepDelayMs,
    bool(p.paused),
    opt(p.attestor, credentialToData),
    bool(p.requireAttestation),
  ]);
}

/** `ProtocolSettings { gilt }`: the Settings datum's `current` value. */
export function protocolSettingsToData(p: GiltParams): Data {
  return mConStr0([giltParamsToData(p)]);
}

/** The full library `SettingsDatum { current, next: None, next_apply: None }`. */
export function settingsDatumFor(p: GiltParams): Data {
  return mConStr0([protocolSettingsToData(p), mConStr1([]), mConStr1([])]);
}

export function manifestToData(m: GiltManifest): Data {
  return mConStr0([
    m.auction,
    m.bid,
    m.issuance,
    m.cipPolicy,
    m.transfer,
    m.thirdParty,
    m.couponPolicy,
    m.vault,
    m.collateral,
    m.registryNodeCs,
    m.plb,
    m.settingsPolicy,
    m.settingsName,
  ]);
}

export function termsToData(t: Terms): Data {
  return mConStr0([
    credentialToData(t.borrower),
    addressToData(t.payout),
    t.lot,
    t.targetLots,
    t.minFillLots,
    t.maxRateBps,
    t.tickBps,
    t.intervalMs,
    t.periods,
    t.graceMs,
    t.fundingWindowMs,
    t.commitDeadline,
    t.revealDeadline,
    [t.collateral.policy, t.collateral.name, t.collateral.quantity],
    opt(t.attestation, (a) => [a.policy, a.name]),
    t.feeBps,
    addressToData(t.feeAddress),
    t.penaltyBps,
    t.sweepDelayMs,
  ]);
}

export function phaseToData(p: Phase): Data {
  switch (p.kind) {
    case "Bidding":
      return mConStr(0, []);
    case "Revealing":
      return mConStr(1, [new Map<Data, Data>(p.histogram)]);
    case "Cancelled":
      return mConStr(2, []);
    case "Failed":
      return mConStr(3, []);
    case "Settled":
      return mConStr(4, [p.rateBps, p.accepted, p.takeAtRate, p.coupon, p.loanStart]);
  }
}

export function auctionDatumToData(d: AuctionDatum): Data {
  return mConStr0([d.loanId, termsToData(d.terms), phaseToData(d.phase)]);
}

export function auctionActionToData(a: AuctionAction): Data {
  switch (a.kind) {
    case "CreateAuction":
      return mConStr(0, [outRefToData(a.seed)]);
    case "CancelAuction":
      return mConStr(1, []);
    case "RecordReveal":
      return mConStr(2, []);
    case "Close":
      return mConStr(3, []);
  }
}

export function commitPreimageToData(p: CommitPreimage): Data {
  return mConStr0([p.loanId, p.rateBps, p.salt, credentialToData(p.owner)]);
}

export function bidStateToData(s: BidState): Data {
  return s.kind === "Sealed" ? mConStr(0, [s.commitment]) : mConStr(1, [s.rateBps, s.seq]);
}

export function bidDatumToData(d: BidDatum): Data {
  return mConStr0([d.loanId, credentialToData(d.owner), addressToData(d.refund), bidStateToData(d.state)]);
}

export function bidActionToData(a: BidAction): Data {
  switch (a.kind) {
    case "Reveal":
      return mConStr(0, [a.rateBps, a.salt]);
    case "Fund":
      return mConStr(1, []);
    case "Refund":
      return mConStr(2, []);
    case "SettleUnrevealed":
      return mConStr(3, []);
  }
}

export function bidMintToData(m: BidMint): Data {
  return mConStr(m === "MintBid" ? 0 : 1, []);
}

export function collateralPhaseToData(p: CollateralPhase): Data {
  switch (p.kind) {
    case "Locked":
      return mConStr(0, [p.funded]);
    case "Defaulted":
      return mConStr(1, [p.live, p.defaultedAt]);
    case "Released":
      return mConStr(2, []);
  }
}

export function collateralDatumToData(d: CollateralDatum): Data {
  return mConStr0([d.loanId, collateralPhaseToData(d.phase)]);
}

const COLLATERAL_ACTIONS: CollateralAction[] = ["CountFunding", "Release", "TriggerDefault", "Recover"];
export function collateralActionToData(a: CollateralAction): Data {
  return mConStr(COLLATERAL_ACTIONS.indexOf(a), []);
}

export function vaultDatumToData(d: GiltVaultDatum): Data {
  return mConStr0([d.loanId, d.paid]);
}

export function payoutToData(p: Payout): Data {
  return mConStr0([addressToData(p.address), p.amount]);
}

export function vaultActionToData(a: GiltVaultAction): Data {
  switch (a.kind) {
    case "Repay":
      return mConStr(0, []);
    case "Redeem":
      return mConStr(1, [a.payouts.map(payoutToData)]);
    case "SweepLeftover":
      return mConStr(2, []);
  }
}

export function certificateDatumToData(d: GiltCertificateDatum): Data {
  return mConStr0([d.start, opt(d.commit, credentialToData), d.cntPolicy, d.loanId]);
}

const MINTING_ACTIONS: GiltMintingAction[] = ["Register", "FundCert", "Advance", "Retire", "RecoverCert"];
export function mintingActionToData(a: GiltMintingAction): Data {
  return mConStr(MINTING_ACTIONS.indexOf(a), []);
}

export function payoutTagToData(t: PayoutTag): Data {
  return mConStr0([outRefToData(t.source)]);
}

export function giltActionToData(a: GiltAction): Data {
  return mConStr0([opt(a.loanId, (id) => id), a.action]);
}

// ---------------------------------------------------------------- parsing

/** The JSON form `deserializeDatum` returns. */
export type PlutusJson =
  | { constructor: number | bigint; fields: PlutusJson[] }
  | { int: number | bigint }
  | { bytes: string }
  | { list: PlutusJson[] }
  | { map: { k: PlutusJson; v: PlutusJson }[] };

/** Plutus data as `deserializeDatum` JSON or CBOR hex. */
export type DatumInput = PlutusJson | string;
type Input = DatumInput;

function json(d: Input): PlutusJson {
  return typeof d === "string" ? deserializeDatum<PlutusJson>(d) : d;
}

/** Fields of constructor `index` (any index when omitted). */
function constr(d: Input, index?: number, arity?: number): PlutusJson[] {
  const j = json(d) as { constructor?: unknown; fields?: PlutusJson[] };
  const c = j.constructor;
  if ((typeof c !== "number" && typeof c !== "bigint") || !Array.isArray(j.fields)) {
    throw new Error("expected a constructor");
  }
  if (index !== undefined && Number(c) !== index) {
    throw new Error(`expected constructor ${index}, got ${c}`);
  }
  if (arity !== undefined && j.fields.length !== arity) {
    throw new Error(`expected ${arity} fields, got ${j.fields.length}`);
  }
  return j.fields;
}

function tag(d: Input): { index: number; fields: PlutusJson[] } {
  const fields = constr(d);
  return { index: Number((json(d) as { constructor: number | bigint }).constructor), fields };
}

export function asBigInt(d: Input): bigint {
  const j = json(d) as { int?: number | bigint };
  if (typeof j.int !== "number" && typeof j.int !== "bigint") throw new Error("expected an int");
  return BigInt(j.int);
}

export function asInt(d: Input): number {
  const n = asBigInt(d);
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error(`int ${n} is not a safe JS number`);
  }
  return Number(n);
}

export function asBytes(d: Input): string {
  const j = json(d) as { bytes?: string };
  if (typeof j.bytes !== "string") throw new Error("expected bytes");
  return j.bytes.toLowerCase();
}

export function asList(d: Input): PlutusJson[] {
  const j = json(d) as { list?: PlutusJson[] };
  if (!Array.isArray(j.list)) throw new Error("expected a list");
  return j.list;
}

function asMap(d: Input): { k: PlutusJson; v: PlutusJson }[] {
  const j = json(d) as { map?: { k: PlutusJson; v: PlutusJson }[] };
  if (!Array.isArray(j.map)) throw new Error("expected a map");
  return j.map;
}

function asBool(d: Input): boolean {
  const { index, fields } = tag(d);
  if (fields.length !== 0 || index > 1) throw new Error("expected a Bool");
  return index === 1;
}

function asOption<T>(d: Input, f: (x: PlutusJson) => T): T | null {
  const { index, fields } = tag(d);
  if (index === 0 && fields.length === 1) return f(fields[0]);
  if (index === 1 && fields.length === 0) return null;
  throw new Error("expected an Option");
}

export function parseCredential(d: Input): Credential {
  const { index, fields } = tag(d);
  if (fields.length !== 1 || index > 1) throw new Error("expected a Credential");
  return { kind: index === 0 ? "key" : "script", hash: asBytes(fields[0]) };
}

export function parseOutRef(d: Input): OutRef {
  const [tx, ix] = constr(d, 0, 2);
  return { txHash: asBytes(tx), outputIndex: asInt(ix) };
}

/** A Plutus `Address` as bech32 on `networkId`. Pointer stakes are refused. */
export function parseAddress(d: Input, networkId: 0 | 1 = 0): string {
  const [payment, stakeOpt] = constr(d, 0, 2);
  const pay = parseCredential(payment);
  const stake = asOption(stakeOpt, (s) => {
    const [inner] = constr(s, 0, 1); // Inline(credential); Pointer is constructor 1
    return parseCredential(inner);
  });
  const obj =
    pay.kind === "key"
      ? pubKeyAddress(pay.hash, stake?.hash, stake?.kind === "script")
      : scriptAddress(pay.hash, stake?.hash, stake?.kind === "script");
  return serializeAddressObj(obj, networkId);
}

export function parseGiltParams(d: Input, networkId: 0 | 1 = 0): GiltParams {
  const f = constr(d, 0, 13);
  return {
    feeBps: asInt(f[0]),
    feeAddress: parseAddress(f[1], networkId),
    penaltyBps: asInt(f[2]),
    tickBps: asInt(f[3]),
    maxTicks: asInt(f[4]),
    minCommitMs: asInt(f[5]),
    minRevealMs: asInt(f[6]),
    minFundingMs: asInt(f[7]),
    minGraceMs: asInt(f[8]),
    sweepDelayMs: asInt(f[9]),
    paused: asBool(f[10]),
    attestor: asOption(f[11], parseCredential),
    requireAttestation: asBool(f[12]),
  };
}

export function parseProtocolSettings(d: Input, networkId: 0 | 1 = 0): GiltParams {
  const [gilt] = constr(d, 0, 1);
  return parseGiltParams(gilt, networkId);
}

export function parseManifest(d: Input): GiltManifest {
  const f = constr(d, 0, 13).map(asBytes);
  return {
    auction: f[0],
    bid: f[1],
    issuance: f[2],
    cipPolicy: f[3],
    transfer: f[4],
    thirdParty: f[5],
    couponPolicy: f[6],
    vault: f[7],
    collateral: f[8],
    registryNodeCs: f[9],
    plb: f[10],
    settingsPolicy: f[11],
    settingsName: f[12],
  };
}

export function parseTerms(d: Input, networkId: 0 | 1 = 0): Terms {
  const f = constr(d, 0, 19);
  const [cp, cn, cq] = asList(f[13]);
  return {
    borrower: parseCredential(f[0]),
    payout: parseAddress(f[1], networkId),
    lot: asBigInt(f[2]),
    targetLots: asInt(f[3]),
    minFillLots: asInt(f[4]),
    maxRateBps: asInt(f[5]),
    tickBps: asInt(f[6]),
    intervalMs: asInt(f[7]),
    periods: asInt(f[8]),
    graceMs: asInt(f[9]),
    fundingWindowMs: asInt(f[10]),
    commitDeadline: asInt(f[11]),
    revealDeadline: asInt(f[12]),
    collateral: { policy: asBytes(cp), name: asBytes(cn), quantity: asBigInt(cq) },
    attestation: asOption(f[14], (a) => {
      const [p, n] = asList(a);
      return { policy: asBytes(p), name: asBytes(n) };
    }),
    feeBps: asInt(f[15]),
    feeAddress: parseAddress(f[16], networkId),
    penaltyBps: asInt(f[17]),
    sweepDelayMs: asInt(f[18]),
  };
}

export function parsePhase(d: Input): Phase {
  const { index, fields } = tag(d);
  switch (index) {
    case 0:
      return { kind: "Bidding" };
    case 1:
      return {
        kind: "Revealing",
        histogram: asMap(fields[0]).map(({ k, v }) => [asInt(k), asInt(v)] as [number, number]),
      };
    case 2:
      return { kind: "Cancelled" };
    case 3:
      return { kind: "Failed" };
    case 4:
      return {
        kind: "Settled",
        rateBps: asInt(fields[0]),
        accepted: asInt(fields[1]),
        takeAtRate: asInt(fields[2]),
        coupon: asBigInt(fields[3]),
        loanStart: asInt(fields[4]),
      };
  }
  throw new Error(`unknown Phase constructor ${index}`);
}

export function parseAuctionDatum(d: Input, networkId: 0 | 1 = 0): AuctionDatum {
  const [id, terms, phase] = constr(d, 0, 3);
  return { loanId: asBytes(id), terms: parseTerms(terms, networkId), phase: parsePhase(phase) };
}

export function parseAuctionAction(d: Input): AuctionAction {
  const { index, fields } = tag(d);
  switch (index) {
    case 0:
      return { kind: "CreateAuction", seed: parseOutRef(fields[0]) };
    case 1:
      return { kind: "CancelAuction" };
    case 2:
      return { kind: "RecordReveal" };
    case 3:
      return { kind: "Close" };
  }
  throw new Error(`unknown AuctionAction constructor ${index}`);
}

export function parseBidDatum(d: Input, networkId: 0 | 1 = 0): BidDatum {
  const [id, owner, refund, state] = constr(d, 0, 4);
  const s = tag(state);
  return {
    loanId: asBytes(id),
    owner: parseCredential(owner),
    refund: parseAddress(refund, networkId),
    state:
      s.index === 0
        ? { kind: "Sealed", commitment: asBytes(s.fields[0]) }
        : { kind: "Revealed", rateBps: asInt(s.fields[0]), seq: asInt(s.fields[1]) },
  };
}

export function parseBidAction(d: Input): BidAction {
  const { index, fields } = tag(d);
  switch (index) {
    case 0:
      return { kind: "Reveal", rateBps: asInt(fields[0]), salt: asBytes(fields[1]) };
    case 1:
      return { kind: "Fund" };
    case 2:
      return { kind: "Refund" };
    case 3:
      return { kind: "SettleUnrevealed" };
  }
  throw new Error(`unknown BidAction constructor ${index}`);
}

export function parseBidMint(d: Input): BidMint {
  const { index } = tag(d);
  if (index > 1) throw new Error(`unknown BidMint constructor ${index}`);
  return index === 0 ? "MintBid" : "BurnBid";
}

export function parseCollateralDatum(d: Input): CollateralDatum {
  const [id, phase] = constr(d, 0, 2);
  const p = tag(phase);
  let parsed: CollateralPhase;
  if (p.index === 0) parsed = { kind: "Locked", funded: asInt(p.fields[0]) };
  else if (p.index === 1) parsed = { kind: "Defaulted", live: asInt(p.fields[0]), defaultedAt: asInt(p.fields[1]) };
  else if (p.index === 2) parsed = { kind: "Released" };
  else throw new Error(`unknown CollateralPhase constructor ${p.index}`);
  return { loanId: asBytes(id), phase: parsed };
}

export function parseCollateralAction(d: Input): CollateralAction {
  const a = COLLATERAL_ACTIONS[tag(d).index];
  if (!a) throw new Error("unknown CollateralAction");
  return a;
}

export function parseVaultDatum(d: Input): GiltVaultDatum {
  const [id, paid] = constr(d, 0, 2);
  return { loanId: asBytes(id), paid: asBigInt(paid) };
}

export function parseVaultAction(d: Input, networkId: 0 | 1 = 0): GiltVaultAction {
  const { index, fields } = tag(d);
  switch (index) {
    case 0:
      return { kind: "Repay" };
    case 1:
      return {
        kind: "Redeem",
        payouts: asList(fields[0]).map((p) => {
          const [a, amount] = constr(p, 0, 2);
          return { address: parseAddress(a, networkId), amount: asBigInt(amount) };
        }),
      };
    case 2:
      return { kind: "SweepLeftover" };
  }
  throw new Error(`unknown GiltVaultAction constructor ${index}`);
}

export function parseCertificateDatum(d: Input): GiltCertificateDatum {
  const [start, commit, cnt, id] = constr(d, 0, 4);
  return {
    start: asInt(start),
    commit: asOption(commit, parseCredential),
    cntPolicy: asBytes(cnt),
    loanId: asBytes(id),
  };
}

export function parseMintingAction(d: Input): GiltMintingAction {
  const a = MINTING_ACTIONS[tag(d).index];
  if (!a) throw new Error("unknown GiltMintingAction");
  return a;
}

export function parsePayoutTag(d: Input): PayoutTag {
  const [source] = constr(d, 0, 1);
  return { source: parseOutRef(source) };
}

export function parseGiltAction(d: Input): GiltAction {
  const [id, action] = constr(d, 0, 2);
  return { loanId: asOption(id, asBytes), action: asBytes(action) };
}
