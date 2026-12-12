// Loan lifecycle builders (spec/gilt.md §4.7–4.16): Fund, Refund,
// SettleUnrevealed, Repay, coupon claim (Advance), Redeem, Graduate (Retire),
// TriggerDefault, Recover (RecoverCert), Release, SweepLeftover, and the
// CIP-113 certificate transfer. Each returns an unsigned, balanced
// transaction paid by `w`; every builder re-reads the state it spends or
// references, and refuses off-chain what the validators would refuse.
//
// Certificate transactions follow the library's event-triggered builders
// (`claimOwnerParts`, `graduateOwnerParts`, `transferParts`, `redeemParts`):
// the certificate is spent through the PLB with the core transfer chain
// (PLG `TransferAct`, core transfer with a registry-node proof, the Gilt
// transfer logic), the issuance-logic withdraw-0s prove the registry node by
// reference, and the PLB redeemer carries the PLG position in the complete
// withdrawal set (`withdrawalIndexOf`). They are adapted to Gilt where the
// library's types cannot express it: the certificate datum carries `loan_id`
// (continuations copy the input's datum byte-for-byte), coupon names carry
// the loan tag, the coupon amount comes from the Loan state, and Fund mints
// certificates (`FundCert`) instead of a vault deposit.
//
// Only key holders are supported for certificate actions (the bid owner of
// every bid `commitBids` makes); a script holder would add its authorizer's
// withdraw-0, which also moves the PLG index.

import {
  baseSpendRedeemer,
  invokeWithdrawalScript,
  type Credential,
  issuanceLogicRedeemer,
  issuanceMintRedeemer,
  moveRedeemer,
  scriptAddressOf,
  transferAct,
  transferRedeemer,
  walletSpendRedeemer,
  withdrawalIndexOf,
} from "@contracts-library/meshjs";
import {
  type Data,
  deserializeAddress,
  guard,
  mConStr0,
  mint,
  minCoin,
  output,
  type PartEntry,
  referenceInput,
  serializeData,
  slotToBeginUnixTime,
  spend,
  unixTimeToEnclosingSlot,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";

import {
  type BorrowerAuth,
  borrowerAuthParts,
  type BuiltResult,
  type OneShot,
  type SmartWalletAuth,
} from "./auction.js";
import {
  auctionActionToData,
  type AuctionDatum,
  bidActionToData,
  type BidDatum,
  bidMintToData,
  certificateDatumToData,
  collateralActionToData,
  type CollateralDatum,
  collateralDatumToData,
  type GiltAction,
  type GiltCertificateDatum,
  type GiltMintingAction,
  type GiltVaultDatum,
  mintingActionToData,
  parseBidDatum,
  parseCertificateDatum,
  parseCollateralDatum,
  parseVaultDatum,
  payoutTagToData,
  vaultActionToData,
  vaultDatumToData,
} from "./datum.js";
import type { GiltDeployment } from "./deploy.js";
import { due, fee, penalty, share, wins } from "./math.js";
import { bidName, collateralName, couponName, decodeCoupon, vaultName } from "./names.js";
import {
  buildTx,
  type ChainEnv,
  chainEnv,
  lovelaceOf,
  mergeWindows,
  protocolParams,
  readAuction,
  readSettings,
  readUtxo,
  scriptAddress,
  scriptOf,
  slotWindow,
  validityPart,
  valueOf,
  type Wallet,
  type Window,
} from "./tx.js";

// ------------------------------------------------------------- helpers

const UNIT = mConStr0([]);
const inline = (data: Data) => ({ type: "inline" as const, data });
const rawInline = (cbor: string) => ({ type: "inline" as const, data: { type: "CBOR" as const, content: cbor } });
const result = (built: BuiltResult["built"]): BuiltResult => ({ txHex: built.tx, txHash: built.txHash, built });
const refKey = (r: OneShot) => `${r.txHash}#${r.outputIndex}`;
const tag = (source: OneShot) => inline(payoutTagToData({ source }));
const unitOf = (policy: string, name: string) => policy + name;

/** One-byte certificate step name, as the library's `stepName`. */
export const stepName = (k: number): string => k.toString(16).padStart(2, "0");

type Value = Record<string, bigint> & { lovelace: bigint };

/** `amount`, raised to the min-ADA of the output it goes in. */
async function atLeastMinAda(
  e: ChainEnv,
  address: string,
  amount: bigint,
  assets: Record<string, bigint> = {},
  datum?: ReturnType<typeof inline>,
): Promise<bigint> {
  const probe = output({ address, value: { ...assets, lovelace: amount > 0n ? amount : 1n }, ...(datum ? { datum } : {}) });
  const min = minCoin(probe, await protocolParams(e));
  return amount > min ? amount : min;
}

function settledOf(a: AuctionDatum) {
  if (a.phase.kind !== "Settled") throw new Error(`loan ${a.loanId} is ${a.phase.kind}, not Settled`);
  return a.phase;
}

// ------------------------------------------------------------- readers

export interface StateRead<T> {
  utxo: UTxO;
  datum: T;
}

/** The vault UTxO and its datum (`readVault`). */
export type VaultRead = StateRead<GiltVaultDatum>;
/** The collateral UTxO and its datum (`readCollateral`). */
export type CollateralRead = StateRead<CollateralDatum>;

/** The loan's vault UTxO (vault NFT at the vault script). */
export async function readVault(d: GiltDeployment, e: ChainEnv, loanId: string): Promise<StateRead<GiltVaultDatum>> {
  const h = d.scripts.hashes;
  const [utxo] = await e.provider.fetchAddressUTxOs(scriptAddress(h.vault, e.networkId), h.auction + vaultName(loanId));
  if (!utxo?.output.plutusData) throw new Error(`vault of loan ${loanId} not found`);
  return { utxo, datum: parseVaultDatum(utxo.output.plutusData) };
}

/** The loan's collateral UTxO (collateral NFT at the collateral script). */
export async function readCollateral(
  d: GiltDeployment,
  e: ChainEnv,
  loanId: string,
): Promise<StateRead<CollateralDatum>> {
  const h = d.scripts.hashes;
  const [utxo] = await e.provider.fetchAddressUTxOs(
    scriptAddress(h.collateral, e.networkId),
    h.auction + collateralName(loanId),
  );
  if (!utxo?.output.plutusData) throw new Error(`collateral of loan ${loanId} not found`);
  return { utxo, datum: parseCollateralDatum(utxo.output.plutusData) };
}

/** The registry node keyed by the manifest's `cip_policy`. */
export async function readNode(d: GiltDeployment, e: ChainEnv): Promise<UTxO> {
  const cs = d.core.core.registryNodeCs;
  const [node] = await e.provider.fetchAddressUTxOs(scriptAddressOf(cs, e.networkId), cs + d.scripts.hashes.cipPolicy);
  if (!node) throw new Error(`registry node for cip_policy ${d.scripts.hashes.cipPolicy} not found`);
  return node;
}

function protocolParamsRef(d: GiltDeployment): UTxO {
  const pp = d.core.refs?.protocolParams;
  if (!pp) throw new Error("the deployment has no CIP-113 protocol-params reference (core.refs.protocolParams)");
  return pp;
}

export interface CertRead {
  utxo: UTxO;
  datum: GiltCertificateDatum;
  /** Current step (the one-byte name under `cip_policy`). */
  step: number;
  /** The holder: the certificate address's inline stake credential. */
  holder: Credential;
}

export async function readCert(d: GiltDeployment, e: ChainEnv, ref: OneShot): Promise<CertRead> {
  const utxo = await readUtxo(e, ref);
  const cip = d.scripts.hashes.cipPolicy;
  const names = utxo.output.amount.filter((a) => a.unit.startsWith(cip));
  if (names.length !== 1 || names[0].quantity !== "1" || names[0].unit.length !== cip.length + 2) {
    throw new Error(`${refKey(ref)} is not a Gilt certificate (exactly one step name under cip_policy)`);
  }
  const a = deserializeAddress(utxo.output.address);
  if (a.scriptHash !== d.core.core.programmableLogicBaseCred.hash) throw new Error(`${refKey(ref)} is not held at the PLB`);
  const holder: Credential = a.stakeCredentialHash
    ? { kind: "key", hash: a.stakeCredentialHash }
    : a.stakeScriptCredentialHash
      ? { kind: "script", hash: a.stakeScriptCredentialHash }
      : (() => {
          throw new Error(`${refKey(ref)} has no stake credential`);
        })();
  if (!utxo.output.plutusData) throw new Error(`${refKey(ref)} has no inline datum`);
  return {
    utxo,
    datum: parseCertificateDatum(utxo.output.plutusData),
    step: parseInt(names[0].unit.slice(cip.length), 16),
    holder,
  };
}

/** Refuse a certificate action by a wallet that is not the certificate's holder (it must sign). */
function requireHolder(cert: CertRead, w: Wallet): void {
  if (cert.holder.kind !== "key" || cert.holder.hash.toLowerCase() !== w.keyHash.toLowerCase()) {
    throw new Error(
      `certificate ${refKey(cert.utxo.input)} is held by ${cert.holder.kind}:${cert.holder.hash}, not by this wallet (${w.keyHash})`,
    );
  }
}

/** The PLB certificate address staked to `owner`. */
export function certAddress(d: GiltDeployment, owner: Credential, networkId: 0 | 1): string {
  return scriptAddressOf(d.core.core.programmableLogicBaseCred.hash, networkId, {
    hash: owner.hash,
    isScript: owner.kind === "script",
  });
}

// ------------------------------------------------ CIP-113 parts (library)

/** A withdraw-0 of a (possibly referenced) script. */
type RedeemerData = Parameters<typeof withdrawal.plutus>[0]["redeemer"]["data"];
const w0 = (script: ReturnType<typeof scriptOf>, data: RedeemerData) =>
  withdrawal.plutus({ script, redeemer: { data }, amount: 0n });

/** The Gilt issuance withdraw-0 plus the core issuance-logic proof of the node (by reference). */
function issuanceParts(d: GiltDeployment, node: UTxO, action: GiltMintingAction): PartEntry[] {
  const cip = d.scripts.hashes.cipPolicy;
  return [
    w0(scriptOf(d, "issuance"), mintingActionToData(action)),
    w0(scriptOf(d, "issuanceLogic"), (tx) =>
      issuanceLogicRedeemer([{ policy: cip, index: tx.referenceInput(node), proof: "ref" }]),
    ),
  ];
}

/** Mint / burn certificate step names under `cip_policy` (issuance_mint, params by reference). */
export function certMint(d: GiltDeployment, assets: Record<string, bigint>): PartEntry {
  const pp = protocolParamsRef(d);
  return mint.plutus({
    label: "certMint",
    script: scriptOf(d, "issuanceMint"),
    redeemer: { data: (tx) => issuanceMintRedeemer(tx.referenceInput(pp)) },
    assets,
  });
}

/**
 * Spend a PLB certificate on the owner (transfer) path, as the library's
 * `certificateActionParts`: PLB spend, PLG `TransferAct`, core transfer with
 * the node proof, Gilt transfer `Move`, optionally the issuance pair for
 * `action`, the holder's signature, and the params + node references.
 */
function certSpendParts(d: GiltDeployment, cert: CertRead, node: UTxO, action: GiltMintingAction | null): PartEntry[] {
  if (cert.holder.kind !== "key") {
    throw new Error("certificate actions for a script holder are not supported (its authorizer moves the PLG index)");
  }
  const c = d.core.core;
  const pp = protocolParamsRef(d);
  const chain = ["plg", "coreTransfer", "transfer", ...(action ? ["issuance", "issuanceLogic"] : [])] as const;
  const seen = new Map<string, { hash: string; isScript: boolean }>();
  for (const k of chain) {
    const hash =
      k === "plg"
        ? c.programmableLogicGlobalHash
        : k === "coreTransfer"
          ? c.transferHash
          : k === "issuanceLogic"
            ? c.issuanceLogicHash
            : k === "transfer"
              ? d.scripts.hashes.transfer
              : d.scripts.hashes.issuance;
    seen.set(hash.toLowerCase(), { hash, isScript: true });
  }
  const wdrlIdx = withdrawalIndexOf([...seen.values()], { hash: c.programmableLogicGlobalHash, isScript: true });
  return [
    spend.plutus({
      utxo: cert.utxo,
      script: scriptOf(d, "plb"),
      redeemer: { data: (tx) => baseSpendRedeemer(tx.referenceInput(pp), wdrlIdx) },
    }),
    w0(scriptOf(d, "plg"), transferAct()),
    w0(scriptOf(d, "coreTransfer"), (tx) => transferRedeemer([{ nodeIdx: tx.referenceInput(node) }])),
    w0(scriptOf(d, "transfer"), moveRedeemer()),
    action ? issuanceParts(d, node, action) : [],
    guard.pubKey({ keyHash: cert.holder.hash }),
    referenceInput({ utxo: pp }),
    referenceInput({ utxo: node }),
  ];
}

// ----------------------------------------------------------------- Fund

/** Bids of one loan a Fund batch may take (keeps a batch within the size and budget limits). */
export const MAX_FUND_BATCH = 3;

/**
 * Fund a batch of winning RevealedBids of **one** loan (§4.7): each bid is
 * spent with `Fund` and its token burned; `payout` gets `lot - fee` and
 * `fee_address` gets `fee`, each tagged with the bid; one step-0 certificate
 * per bid is minted (`FundCert`) to the PLB staked to the bid's owner, with
 * datum `{ loan_start, None, coupon_policy, loan_id }` and the bid's leftover
 * ADA; the Collateral counts the funding (`CountFunding`). Permissionless:
 * the lot is already escrowed in the bid.
 */
export async function fundWinners(
  d: GiltDeployment,
  w: Wallet,
  bidRefs: OneShot[],
  env?: ChainEnv,
): Promise<BuiltResult> {
  const e = chainEnv(env);
  return result(await buildTx(e, w, await fundWinnersParts(d, bidRefs, e)));
}

/** The parts of `fundWinners` (labelled `payout-<bid>`, `cert-<bid>`, `collateral`, `certMint`). */
export async function fundWinnersParts(d: GiltDeployment, bidRefs: OneShot[], env?: ChainEnv): Promise<PartEntry[]> {
  const e = chainEnv(env);
  if (bidRefs.length === 0) throw new Error("fundWinners: no bids");
  const bids = await Promise.all(bidRefs.map((r) => readBid(d, e, r)));
  const loanId = bids[0].datum.loanId;
  if (bids.some((b) => b.datum.loanId !== loanId)) throw new Error("a Fund batch must stay within one loan");
  const [{ utxo: auction, datum: a }, { utxo: settings }, coll, node] = await Promise.all([
    readAuction(d, e, loanId),
    readSettings(d, e),
    readCollateral(d, e, loanId),
    readNode(d, e),
  ]);
  const st = settledOf(a);
  if (coll.datum.phase.kind !== "Locked") throw new Error(`collateral of ${loanId} is ${coll.datum.phase.kind}: funding is over`);
  const t = a.terms;
  const clearing = { kind: "clear" as const, rateBps: st.rateBps, accepted: st.accepted, takeAtRate: st.takeAtRate };
  const f = fee(t.lot, t.feeBps);
  const h = d.scripts.hashes;
  const pp = protocolParamsRef(d);

  const perBid: PartEntry[] = [];
  for (const b of bids) {
    if (b.datum.state.kind !== "Revealed") throw new Error(`bid ${refKey(b.utxo.input)} is not revealed`);
    if (!wins(b.datum.state.rateBps, b.datum.state.seq, clearing)) {
      throw new Error(`bid ${refKey(b.utxo.input)} does not win (rate ${b.datum.state.rateBps}, seq ${b.datum.state.seq})`);
    }
    const src = b.utxo.input;
    const feeOut = f > 0n ? await atLeastMinAda(e, t.feeAddress, f, {}, tag(src)) : 0n;
    const certDatum = certificateDatumToData({
      start: st.loanStart,
      commit: null,
      cntPolicy: h.couponPolicy,
      loanId,
    });
    const certAddr = certAddress(d, b.datum.owner, e.networkId);
    const certAssets = { [h.cipPolicy + stepName(0)]: 1n };
    const leftover = lovelaceOf(b.utxo) - (t.lot - f) - feeOut;
    const certLovelace = await atLeastMinAda(e, certAddr, leftover, certAssets, inline(certDatum));
    perBid.push(
      spend.plutus({ utxo: b.utxo, script: scriptOf(d, "bid"), redeemer: { data: bidActionToData({ kind: "Fund" }) } }),
      output({ label: `payout-${refKey(src)}`, address: t.payout, value: { lovelace: t.lot - f }, datum: tag(src) }),
      feeOut > 0n ? output({ address: t.feeAddress, value: { lovelace: feeOut }, datum: tag(src) }) : [],
      output({ label: `cert-${refKey(src)}`, address: certAddr, value: { ...certAssets, lovelace: certLovelace }, datum: inline(certDatum) }),
    );
  }
  const n = bids.length;
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: settings }),
    referenceInput({ utxo: auction }),
    referenceInput({ utxo: pp }),
    referenceInput({ utxo: node }),
    perBid,
    spend.plutus({
      utxo: coll.utxo,
      script: scriptOf(d, "collateral"),
      redeemer: { data: collateralActionToData("CountFunding") },
    }),
    output({
      label: "collateral",
      address: coll.utxo.output.address,
      value: valueOf(coll.utxo),
      datum: inline(collateralDatumToData({ loanId, phase: { kind: "Locked", funded: coll.datum.phase.funded + n } })),
    }),
    mint.plutus({ script: scriptOf(d, "bid"), redeemer: { data: bidMintToData("BurnBid") }, assets: { [bidName(loanId)]: -BigInt(n) } }),
    certMint(d, { [stepName(0)]: BigInt(n) }),
    issuanceParts(d, node, "FundCert"),
    await validityPart(e, { atOrBefore: st.loanStart }),
  ];
  return parts;
}

/** Fund one winning bid (§4.7). */
export function fundWinner(d: GiltDeployment, w: Wallet, bidRef: OneShot, env?: ChainEnv): Promise<BuiltResult> {
  return fundWinners(d, w, [bidRef], env);
}

async function readBid(d: GiltDeployment, e: ChainEnv, ref: OneShot): Promise<StateRead<BidDatum>> {
  const utxo = await readUtxo(e, ref);
  if (!utxo.output.plutusData) throw new Error(`bid ${refKey(ref)} has no datum`);
  const datum = parseBidDatum(utxo.output.plutusData, e.networkId);
  if (!utxo.output.amount.some((a) => a.unit === d.scripts.hashes.bid + bidName(datum.loanId) && a.quantity === "1")) {
    throw new Error(`${refKey(ref)} holds no bid token`);
  }
  return { utxo, datum };
}

const burnBid = (d: GiltDeployment, loanId: string) =>
  mint.plutus({ script: scriptOf(d, "bid"), redeemer: { data: bidMintToData("BurnBid") }, assets: { [bidName(loanId)]: -1n } });

// --------------------------------------------------------------- Refund

/**
 * Refund one bid (§4.8): the whole bid lovelace to its `refund` address,
 * tagged, token burned. Allowed in `Cancelled`; in `Failed` for a Revealed
 * bid; in `Settled` for a losing Revealed bid, or a winning one after
 * `loan_start` (unfunded, no penalty).
 */
export async function refundBid(d: GiltDeployment, w: Wallet, bidRef: OneShot, env?: ChainEnv): Promise<BuiltResult> {
  const e = chainEnv(env);
  const b = await readBid(d, e, bidRef);
  const { utxo: auction, datum: a } = await readAuction(d, e, b.datum.loanId);
  let window: Window = {};
  const p = a.phase;
  const revealed = b.datum.state.kind === "Revealed";
  if (p.kind === "Cancelled") {
    // any bid
  } else if (p.kind === "Failed") {
    if (!revealed) throw new Error("a Sealed bid of a Failed auction settles with the penalty (settleUnrevealed)");
  } else if (p.kind === "Settled") {
    if (b.datum.state.kind !== "Revealed") throw new Error("a Sealed bid settles with the penalty (settleUnrevealed)");
    const c = { kind: "clear" as const, rateBps: p.rateBps, accepted: p.accepted, takeAtRate: p.takeAtRate };
    if (wins(b.datum.state.rateBps, b.datum.state.seq, c)) {
      if ((await e.now()) <= p.loanStart) throw new Error(`a winning bid is refunded only after loan_start (${p.loanStart})`);
      window = { after: p.loanStart };
    }
  } else {
    throw new Error(`auction ${a.loanId} is ${p.kind}: no refunds yet`);
  }
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: auction }),
    spend.plutus({ utxo: b.utxo, script: scriptOf(d, "bid"), redeemer: { data: bidActionToData({ kind: "Refund" }) } }),
    output({ label: "refund", address: b.datum.refund, value: { lovelace: lovelaceOf(b.utxo) }, datum: tag(bidRef) }),
    burnBid(d, b.datum.loanId),
    await validityPart(e, window),
  ];
  return result(await buildTx(e, w, parts));
}

// ----------------------------------------------------- SettleUnrevealed

/**
 * Settle a Sealed bid after `reveal_deadline` (§4.9): `Cancelled` → the
 * whole bid to `refund`; otherwise `penalty(lot)` to `payout` and the rest
 * to `refund`, each tagged. Token burned.
 */
export async function settleUnrevealed(
  d: GiltDeployment,
  w: Wallet,
  bidRef: OneShot,
  env?: ChainEnv,
): Promise<BuiltResult> {
  const e = chainEnv(env);
  const b = await readBid(d, e, bidRef);
  if (b.datum.state.kind !== "Sealed") throw new Error(`bid ${refKey(bidRef)} is revealed: refund it instead`);
  const { utxo: auction, datum: a } = await readAuction(d, e, b.datum.loanId);
  const t = a.terms;
  const total = lovelaceOf(b.utxo);
  let pays: PartEntry[];
  if (a.phase.kind === "Cancelled") {
    pays = [output({ label: "refund", address: b.datum.refund, value: { lovelace: total }, datum: tag(bidRef) })];
  } else {
    const pen = penalty(t.lot, t.penaltyBps);
    const penOut = pen > 0n ? await atLeastMinAda(e, t.payout, pen, {}, tag(bidRef)) : 0n;
    const back = total - penOut;
    if (back < t.lot - pen) throw new Error("the bid cannot cover the penalty output's min-ADA");
    pays = [
      output({ label: "refund", address: b.datum.refund, value: { lovelace: back }, datum: tag(bidRef) }),
      penOut > 0n ? output({ label: "penalty", address: t.payout, value: { lovelace: penOut }, datum: tag(bidRef) }) : [],
    ];
  }
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: auction }),
    spend.plutus({
      utxo: b.utxo,
      script: scriptOf(d, "bid"),
      redeemer: { data: bidActionToData({ kind: "SettleUnrevealed" }) },
    }),
    pays,
    burnBid(d, b.datum.loanId),
    await validityPart(e, { after: t.revealDeadline }),
  ];
  return result(await buildTx(e, w, parts));
}

// ---------------------------------------------------------------- Repay

/** Pay `lovelace` out of a smart wallet: library `Spend`, the wallet recreated with that much less. */
function walletPayParts(a: Omit<SmartWalletAuth, "kind">, lovelace: bigint): PartEntry[] {
  const raw = a.walletUtxo.output.plutusData;
  if (!raw) throw new Error("smart wallet UTxO has no inline datum");
  const v = valueOf(a.walletUtxo);
  if (v.lovelace < lovelace) throw new Error("the smart wallet holds less than the repayment");
  return [
    a.members.map((keyHash) => guard.pubKey({ keyHash })),
    (a.spenderScripts ?? []).map(invokeWithdrawalScript),
    spend.plutus({ utxo: a.walletUtxo, script: a.script, redeemer: { data: walletSpendRedeemer() } }),
    referenceInput({ utxo: a.settingsUtxo }),
    output({ address: a.walletUtxo.output.address, value: { ...v, lovelace: v.lovelace - lovelace }, datum: rawInline(raw) }),
  ];
}

/**
 * Repay into the vault (§4.10): anyone; `paid' = paid + lovelace`. The
 * amount is capped client-side at `due(periods)` on the Collateral's FUNDED
 * count (the vault itself caps at `accepted`). With a smart-wallet
 * `borrowerAuth` the ADA leaves the wallet through its M-of-N `Spend`;
 * otherwise (or `key`) the payer `w` pays.
 */
export async function repay(
  d: GiltDeployment,
  w: Wallet,
  loanId: string,
  lovelace: bigint,
  borrowerAuth?: BorrowerAuth,
  env?: ChainEnv,
): Promise<BuiltResult> {
  const e = chainEnv(env);
  if (lovelace <= 0n) throw new Error("repay: the amount must be positive");
  const [{ utxo: auction, datum: a }, vault, coll] = await Promise.all([
    readAuction(d, e, loanId),
    readVault(d, e, loanId),
    readCollateral(d, e, loanId),
  ]);
  const st = settledOf(a);
  // Released: the borrower already repaid due(N) and took the collateral
  // back; the loan is closed. Defaulted: Repay is a donation to the vault,
  // capped as if every live certificate were still owed.
  if (coll.datum.phase.kind === "Released") throw new Error(`loan ${loanId} is closed (collateral Released): nothing to repay`);
  const funded = coll.datum.phase.kind === "Locked" ? coll.datum.phase.funded : coll.datum.phase.live;
  const cap = due(a.terms.periods, a.terms.periods, funded, st.coupon, a.terms.lot);
  const paid = vault.datum.paid + lovelace;
  if (paid > cap) {
    throw new Error(`repay over the cap: paid would be ${paid}, due(${a.terms.periods}) on ${funded} funded lots is ${cap}`);
  }
  let source: PartEntry[] = [];
  if (borrowerAuth?.kind === "smartWallet") source = walletPayParts(borrowerAuth, lovelace);
  else if (borrowerAuth?.kind === "dao" && borrowerAuth.treasuryWallet) source = walletPayParts(borrowerAuth.treasuryWallet, lovelace);
  const v = valueOf(vault.utxo);
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: auction }),
    spend.plutus({ utxo: vault.utxo, script: scriptOf(d, "vault"), redeemer: { data: vaultActionToData({ kind: "Repay" }) } }),
    output({
      label: "vault",
      address: vault.utxo.output.address,
      value: { ...v, lovelace: v.lovelace + lovelace },
      datum: inline(vaultDatumToData({ loanId, paid })),
    }),
    source,
    await validityPart(e, {}),
  ];
  return result(await buildTx(e, w, parts));
}

// -------------------------------------------------------- Coupon claim

/**
 * Claim the next coupon of a certificate (§4.11, `Advance`): burn step `k`,
 * mint `k+1` (continuation at the same address, datum copied), and mint one
 * coupon worth `Settled.coupon` (name `take(loan_id, 16) ++ decimal`) to the
 * holder `w`. Valid from `loan_start + (k+1) * interval`; after a default,
 * only steps due at or before `defaulted_at`.
 */
export async function claimCoupon(d: GiltDeployment, w: Wallet, certRef: OneShot, env?: ChainEnv): Promise<BuiltResult> {
  const e = chainEnv(env);
  const cert = await readCert(d, e, certRef);
  requireHolder(cert, w);
  const loanId = cert.datum.loanId;
  const [{ utxo: auction, datum: a }, coll, node] = await Promise.all([
    readAuction(d, e, loanId),
    readCollateral(d, e, loanId),
    readNode(d, e),
  ]);
  const st = settledOf(a);
  const kOut = cert.step + 1;
  if (kOut > a.terms.periods) throw new Error(`certificate is at step ${cert.step}: every coupon is claimed (graduate it)`);
  const dueAt = st.loanStart + kOut * a.terms.intervalMs;
  if (coll.datum.phase.kind === "Defaulted" && dueAt > coll.datum.phase.defaultedAt) {
    throw new Error(`step ${kOut} fell due after the default (${coll.datum.phase.defaultedAt}): frozen`);
  }
  const h = d.scripts.hashes;
  const name = couponName(loanId, st.coupon);
  const couponAssets = { [h.couponPolicy + name]: 1n };
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: auction }),
    referenceInput({ utxo: coll.utxo }),
    certSpendParts(d, cert, node, "Advance"),
    certMint(d, { [stepName(cert.step)]: -1n, [stepName(kOut)]: 1n }),
    mint.plutus({ script: scriptOf(d, "couponPolicy"), redeemer: { data: UNIT }, assets: { [name]: 1n } }),
    output({
      label: "cert",
      address: cert.utxo.output.address,
      value: { lovelace: lovelaceOf(cert.utxo), [h.cipPolicy + stepName(kOut)]: 1n },
      datum: rawInline(cert.utxo.output.plutusData!),
    }),
    output({ label: "coupon", address: w.address, value: { ...couponAssets, lovelace: await atLeastMinAda(e, w.address, 0n, couponAssets) } }),
    await validityPart(e, { atOrAfter: dueAt }),
  ];
  return result(await buildTx(e, w, parts));
}

// --------------------------------------------------------------- Redeem

/**
 * Burn this loan's coupons from `couponUtxos` (spent from `w`) and take
 * their value from the vault (§4.12, library `redeemParts` shape):
 * `Redeem { payouts: [{ w.address, Σ }] }`, the vault loses exactly Σ, and
 * the payout is tagged with the vault input. Other assets in the coupon
 * UTxOs (including other loans' coupons) return as change.
 */
export async function redeemCoupons(
  d: GiltDeployment,
  w: Wallet,
  loanId: string,
  couponUtxos: UTxO[],
  env?: ChainEnv,
): Promise<BuiltResult> {
  const e = chainEnv(env);
  return result(await buildTx(e, w, await redeemCouponsParts(d, w, loanId, couponUtxos, e)));
}

/** The parts of `redeemCoupons` (labelled `payout`, `vault`). */
export async function redeemCouponsParts(
  d: GiltDeployment,
  w: Wallet,
  loanId: string,
  couponUtxos: UTxO[],
  env?: ChainEnv,
): Promise<PartEntry[]> {
  const e = chainEnv(env);
  if (couponUtxos.length === 0) throw new Error("redeemCoupons: no coupon UTxOs");
  const vault = await readVault(d, e, loanId);
  const cp = d.scripts.hashes.couponPolicy;
  const burn: Record<string, bigint> = {};
  let total = 0n;
  for (const u of couponUtxos) {
    for (const a of u.output.amount) {
      if (!a.unit.startsWith(cp)) continue;
      const name = a.unit.slice(cp.length);
      const amount = decodeCoupon(loanId, name);
      if (amount === null) continue;
      burn[name] = (burn[name] ?? 0n) - BigInt(a.quantity);
      total += amount * BigInt(a.quantity);
    }
  }
  if (total === 0n) throw new Error(`no coupon of loan ${loanId} among the given UTxOs`);
  const v = valueOf(vault.utxo);
  const left = v.lovelace - total;
  const minLeft = await atLeastMinAda(e, vault.utxo.output.address, 0n, { [d.scripts.hashes.auction + vaultName(loanId)]: 1n }, rawInline(vault.utxo.output.plutusData!) as never);
  if (left < minLeft) throw new Error(`the vault holds ${v.lovelace}: not enough to redeem ${total} (repayment pending)`);
  const payTo = w.address;
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    couponUtxos.map((utxo) => spend.pubKey({ utxo })),
    mint.plutus({ script: scriptOf(d, "couponPolicy"), redeemer: { data: UNIT }, assets: burn }),
    spend.plutus({
      utxo: vault.utxo,
      script: scriptOf(d, "vault"),
      redeemer: { data: vaultActionToData({ kind: "Redeem", payouts: [{ address: payTo, amount: total }] }) },
    }),
    output({
      label: "payout",
      address: payTo,
      value: { lovelace: await atLeastMinAda(e, payTo, total, {}, tag(vault.utxo.input)) },
      datum: tag(vault.utxo.input),
    }),
    output({ label: "vault", address: vault.utxo.output.address, value: { ...v, lovelace: left }, datum: rawInline(vault.utxo.output.plutusData!) }),
    await validityPart(e, {}),
  ];
  return parts;
}

// ------------------------------------------------------------- Graduate

/**
 * Retire a certificate at step `periods` for the principal coupon (§4.13,
 * `Retire`): the certificate is burned with no continuation and one coupon
 * worth `lot` is minted to `w`. Requires Collateral `Released`, or `Locked`
 * with the vault showing `paid ≥ due(periods)` on FUNDED lots.
 */
export async function graduate(d: GiltDeployment, w: Wallet, certRef: OneShot, env?: ChainEnv): Promise<BuiltResult> {
  const e = chainEnv(env);
  const cert = await readCert(d, e, certRef);
  requireHolder(cert, w);
  const loanId = cert.datum.loanId;
  const [{ utxo: auction, datum: a }, coll, vault, node] = await Promise.all([
    readAuction(d, e, loanId),
    readCollateral(d, e, loanId),
    readVault(d, e, loanId),
    readNode(d, e),
  ]);
  const st = settledOf(a);
  const N = a.terms.periods;
  if (cert.step !== N) throw new Error(`certificate is at step ${cert.step}: claim to step ${N} first`);
  const p = coll.datum.phase;
  if (p.kind === "Defaulted") throw new Error(`loan ${loanId} defaulted: graduation is frozen (recover instead)`);
  if (p.kind === "Locked" && vault.datum.paid < due(N, N, p.funded, st.coupon, a.terms.lot)) {
    throw new Error(`loan ${loanId} is not fully repaid (paid ${vault.datum.paid})`);
  }
  const h = d.scripts.hashes;
  const name = couponName(loanId, a.terms.lot);
  const couponAssets = { [h.couponPolicy + name]: 1n };
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: auction }),
    referenceInput({ utxo: coll.utxo }),
    referenceInput({ utxo: vault.utxo }),
    certSpendParts(d, cert, node, "Retire"),
    certMint(d, { [stepName(N)]: -1n }),
    mint.plutus({ script: scriptOf(d, "couponPolicy"), redeemer: { data: UNIT }, assets: { [name]: 1n } }),
    output({ label: "coupon", address: w.address, value: { ...couponAssets, lovelace: await atLeastMinAda(e, w.address, 0n, couponAssets) } }),
    await validityPart(e, {}),
  ];
  return result(await buildTx(e, w, parts));
}

// ------------------------------------------------------- TriggerDefault

/**
 * Freeze an overdue loan (§4.14): permissionless; some step `k` is past
 * `loan_start + k * interval + grace` with `paid < due(k)` on FUNDED lots.
 * The lower bound is the current slot's start (the latest admissible, so
 * every coupon already due stays claimable); it becomes `defaulted_at`.
 */
export async function triggerDefault(d: GiltDeployment, w: Wallet, loanId: string, env?: ChainEnv): Promise<BuiltResult> {
  const e = chainEnv(env);
  const [{ utxo: auction, datum: a }, coll, vault] = await Promise.all([
    readAuction(d, e, loanId),
    readCollateral(d, e, loanId),
    readVault(d, e, loanId),
  ]);
  const st = settledOf(a);
  if (coll.datum.phase.kind !== "Locked") throw new Error(`collateral of ${loanId} is ${coll.datum.phase.kind}`);
  const funded = coll.datum.phase.funded;
  const now = await e.now();
  const sc = e.slotConfig;
  const slot = unixTimeToEnclosingSlot(now, sc);
  const lower = slotToBeginUnixTime(slot, sc);
  const k = overdueStep(a, st, funded, vault.datum.paid, lower);
  if (k === null) throw new Error(`no step is overdue for loan ${loanId} (paid ${vault.datum.paid})`);
  const upper = slotWindow(sc, now, { ttlMs: e.ttlMs }).invalidHereafter;
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: auction }),
    referenceInput({ utxo: vault.utxo }),
    spend.plutus({
      utxo: coll.utxo,
      script: scriptOf(d, "collateral"),
      redeemer: { data: collateralActionToData("TriggerDefault") },
    }),
    output({
      label: "collateral",
      address: coll.utxo.output.address,
      value: valueOf(coll.utxo),
      datum: inline(collateralDatumToData({ loanId, phase: { kind: "Defaulted", live: funded, defaultedAt: lower } })),
    }),
    validity({ invalidBefore: slot, invalidHereafter: upper }),
  ];
  return result(await buildTx(e, w, parts));
}

/** The first overdue, underpaid step at time `lower` (collateral.ak `overdue`), or null. */
export function overdueStep(
  a: AuctionDatum,
  st: { loanStart: number; coupon: bigint },
  funded: number,
  paid: bigint,
  lower: number,
): number | null {
  const t = a.terms;
  const elapsed = lower - st.loanStart - t.graceMs;
  for (let k = 1; k <= t.periods && k * t.intervalMs <= elapsed; k++) {
    if (paid < due(k, t.periods, funded, st.coupon, t.lot)) return k;
  }
  return null;
}

// -------------------------------------------------------------- Recover

export interface RecoverPlan {
  parts: PartEntry[];
  share: bigint;
}

/** The parts of a Recover (labelled `certMint`, `collateral`, `share`). */
export async function recoverParts(
  d: GiltDeployment,
  w: Wallet,
  certRef: OneShot,
  env?: ChainEnv,
): Promise<RecoverPlan> {
  const e = chainEnv(env);
  const cert = await readCert(d, e, certRef);
  requireHolder(cert, w);
  const loanId = cert.datum.loanId;
  const [{ utxo: auction, datum: a }, coll, node] = await Promise.all([
    readAuction(d, e, loanId),
    readCollateral(d, e, loanId),
    readNode(d, e),
  ]);
  const p = coll.datum.phase;
  if (p.kind !== "Defaulted" || p.live < 1) throw new Error(`collateral of ${loanId} is not Defaulted with live certificates`);
  const t = a.terms;
  const cunit = unitOf(t.collateral.policy, t.collateral.name);
  const v = valueOf(coll.utxo);
  const remaining = v[cunit] ?? 0n;
  const s = share(remaining, p.live);
  const rest = { ...v } as Value;
  if (remaining - s > 0n) rest[cunit] = remaining - s;
  else delete rest[cunit];
  const src = coll.utxo.input;
  const payAssets = s > 0n ? { [cunit]: s } : {};
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: auction }),
    certSpendParts(d, cert, node, "RecoverCert"),
    certMint(d, { [stepName(cert.step)]: -1n }),
    spend.plutus({ utxo: coll.utxo, script: scriptOf(d, "collateral"), redeemer: { data: collateralActionToData("Recover") } }),
    output({
      label: "collateral",
      address: coll.utxo.output.address,
      value: rest,
      datum: inline(collateralDatumToData({ loanId, phase: { kind: "Defaulted", live: p.live - 1, defaultedAt: p.defaultedAt } })),
    }),
    s > 0n
      ? output({
          label: "share",
          address: w.address,
          value: { ...payAssets, lovelace: await atLeastMinAda(e, w.address, 0n, payAssets, tag(src)) },
          datum: tag(src),
        })
      : [],
    await validityPart(e, {}),
  ];
  return { parts, share: s };
}

/**
 * Recover a defaulted loan's collateral share with one certificate (§4.15,
 * `RecoverCert` + collateral `Recover`): the certificate is burned (no
 * coupon), the holder `w` receives `share(remaining, live)` tagged with the
 * collateral input, and `live` drops by one.
 */
export async function recover(d: GiltDeployment, w: Wallet, certRef: OneShot, env?: ChainEnv): Promise<BuiltResult> {
  const e = chainEnv(env);
  const plan = await recoverParts(d, w, certRef, e);
  return result(await buildTx(e, w, plan.parts));
}

// -------------------------------------------------------------- Release

/**
 * Release the collateral to `payout` (§4.16): borrower authorized (key /
 * smart wallet / DAO, as for cancel); vault `paid ≥ due(periods)` on FUNDED
 * lots; the continuation is `Released` with the NFT and its lovelace.
 */
export async function releaseCollateral(
  d: GiltDeployment,
  w: Wallet,
  loanId: string,
  borrowerAuth: BorrowerAuth,
  env?: ChainEnv,
): Promise<BuiltResult> {
  const e = chainEnv(env);
  const [{ utxo: auction, datum: a }, coll, vault] = await Promise.all([
    readAuction(d, e, loanId),
    readCollateral(d, e, loanId),
    readVault(d, e, loanId),
  ]);
  const st = settledOf(a);
  const p = coll.datum.phase;
  if (p.kind !== "Locked") throw new Error(`collateral of ${loanId} is ${p.kind}`);
  const t = a.terms;
  if (vault.datum.paid < due(t.periods, t.periods, p.funded, st.coupon, t.lot)) {
    throw new Error(`loan ${loanId} is not fully repaid (paid ${vault.datum.paid})`);
  }
  const redeemer = collateralActionToData("Release");
  const action: GiltAction = { loanId, action: collateralName(loanId) + serializeData(redeemer) };
  const keyHash = t.borrower.kind === "key" ? t.borrower.hash : w.keyHash;
  const auth = borrowerAuthParts(d, keyHash, borrowerAuth, action);
  if (auth.credential.kind !== t.borrower.kind || auth.credential.hash.toLowerCase() !== t.borrower.hash.toLowerCase()) {
    throw new Error(`borrower is ${t.borrower.kind}:${t.borrower.hash}, the authorization gives ${auth.credential.kind}:${auth.credential.hash}`);
  }
  const cunit = unitOf(t.collateral.policy, t.collateral.name);
  const qty = valueOf(coll.utxo)[cunit] ?? 0n;
  const src = coll.utxo.input;
  const payAssets = { [cunit]: qty };
  const nft = d.scripts.hashes.auction + collateralName(loanId);
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: auction }),
    referenceInput({ utxo: vault.utxo }),
    spend.plutus({ utxo: coll.utxo, script: scriptOf(d, "collateral"), redeemer: { data: redeemer } }),
    output({
      label: "payout",
      address: t.payout,
      value: { ...payAssets, lovelace: await atLeastMinAda(e, t.payout, 0n, payAssets, tag(src)) },
      datum: tag(src),
    }),
    output({
      label: "collateral",
      address: coll.utxo.output.address,
      value: { lovelace: lovelaceOf(coll.utxo), [nft]: 1n },
      datum: inline(collateralDatumToData({ loanId, phase: { kind: "Released" } })),
    }),
    auth.parts,
    await validityPart(e, mergeWindows(auth.window)),
  ];
  return result(await buildTx(e, w, parts));
}

// -------------------------------------------------------- SweepLeftover

/**
 * Sweep a fully recovered defaulted loan's vault to `payout` (§4.16):
 * Collateral `Defaulted { live: 0 }`, strictly after `loan_start + periods *
 * interval + sweep_delay`; the whole vault lovelace goes to `payout`,
 * tagged, and the vault NFT is burned under the auction policy (its mint
 * redeemer is any non-Create `AuctionAction`; `Close` is used).
 */
export async function sweepLeftover(d: GiltDeployment, w: Wallet, loanId: string, env?: ChainEnv): Promise<BuiltResult> {
  const e = chainEnv(env);
  const [{ utxo: auction, datum: a }, coll, vault] = await Promise.all([
    readAuction(d, e, loanId),
    readCollateral(d, e, loanId),
    readVault(d, e, loanId),
  ]);
  const st = settledOf(a);
  const p = coll.datum.phase;
  if (p.kind !== "Defaulted" || p.live !== 0) throw new Error(`collateral of ${loanId} is not Defaulted with every certificate recovered`);
  const t = a.terms;
  const src = vault.utxo.input;
  const parts: PartEntry[] = [
    referenceInput({ utxo: d.manifestRef }),
    referenceInput({ utxo: auction }),
    referenceInput({ utxo: coll.utxo }),
    spend.plutus({ utxo: vault.utxo, script: scriptOf(d, "vault"), redeemer: { data: vaultActionToData({ kind: "SweepLeftover" }) } }),
    mint.plutus({
      script: scriptOf(d, "auction"),
      redeemer: { data: auctionActionToData({ kind: "Close" }) },
      assets: { [vaultName(loanId)]: -1n },
    }),
    output({
      label: "payout",
      address: t.payout,
      value: { lovelace: await atLeastMinAda(e, t.payout, lovelaceOf(vault.utxo), {}, tag(src)) },
      datum: tag(src),
    }),
    await validityPart(e, { after: st.loanStart + t.periods * t.intervalMs + t.sweepDelayMs }),
  ];
  return result(await buildTx(e, w, parts));
}

// ---------------------------------------------------------- transferCert

/**
 * Move a certificate to a new owner (library `transferParts`): PLB spend on
 * the transfer path, the continuation at the PLB staked to `toStakeHash`
 * (a key hash) with the same value and the datum copied byte-for-byte. A
 * certificate with a `commit` cannot change owner without clearing it, so
 * that is refused.
 */
export async function transferCert(
  d: GiltDeployment,
  w: Wallet,
  certRef: OneShot,
  toStakeHash: string,
  env?: ChainEnv,
): Promise<BuiltResult> {
  const e = chainEnv(env);
  if (!/^[0-9a-fA-F]{56}$/.test(toStakeHash)) throw new Error("toStakeHash must be a 28-byte key hash");
  const cert = await readCert(d, e, certRef);
  requireHolder(cert, w);
  if (cert.datum.commit !== null && cert.holder.hash.toLowerCase() !== toStakeHash.toLowerCase()) {
    throw new Error("the certificate commits a payout credential: revoke it before changing owner");
  }
  const node = await readNode(d, e);
  const parts: PartEntry[] = [
    certSpendParts(d, cert, node, null),
    output({
      label: "cert",
      address: certAddress(d, { kind: "key", hash: toStakeHash }, e.networkId),
      value: valueOf(cert.utxo),
      datum: rawInline(cert.utxo.output.plutusData!),
    }),
    await validityPart(e, {}),
  ];
  return result(await buildTx(e, w, parts));
}

