// Read-only chain queries for a frontend (design §10.1): auctions, a loan's
// state, bids, certificates, coupons, a loan's decoded activity and the chain
// tip. UTxO scans go through the Mesh `IFetcher` (Blockfrost / Koios / any
// provider); transaction history through a `TxHistorySource` (./history.ts).
// Browser-safe: no Node imports.

import type { IFetcher, UTxO } from "@meshsdk/core";

import { type AuctionDisplay, parseDisplay } from "./auction.js";
import {
  type BidDatum,
  type Credential,
  type DatumInput,
  type GiltCertificateDatum,
  type OutRef,
  parseAuctionAction,
  parseAuctionDatum,
  parseBidAction,
  parseBidDatum,
  parseBidMint,
  parseCertificateDatum,
  parseCollateralAction,
  parseCollateralDatum,
  parseMintingAction,
  parseVaultAction,
  parseVaultDatum,
} from "./datum.js";
import type { GiltDeployment } from "./deployment.js";
import type { TxHistorySource, TxRedeemer } from "./history.js";
import { certAddress, type CollateralRead, type VaultRead } from "./loan.js";
import { auctionName, bidName, collateralName, couponName, decodeCoupon, vaultName } from "./names.js";
import { type AuctionRead, lovelaceOf, scriptAddress } from "./tx.js";

export * from "./history.js";
export type { AuctionRead, CollateralRead, VaultRead };

export interface QueryEnv {
  fetcher: IFetcher;
  network: "preprod" | "devnet";
  /** Transaction history (activity, display names, tip); without it those degrade as documented. */
  history?: TxHistorySource;
}

export interface AuctionSummary {
  loanId: string;
  auction: AuctionRead;
  /** The CIP-20 display name of the creating transaction, when there is one (display-only). */
  display?: AuctionDisplay;
  borrower: Credential;
}

export interface BidView {
  ref: OutRef;
  datum: BidDatum;
  lovelace: bigint;
}

export interface CertView {
  ref: OutRef;
  datum: GiltCertificateDatum;
  step: number;
  holder: Credential;
}

export type LoanEventKind =
  | "create"
  | "commit"
  | "reveal"
  | "close"
  | "cancel"
  | "fund"
  | "refund"
  | "settle"
  | "repay"
  | "claim"
  | "redeem"
  | "graduate"
  | "default"
  | "recover"
  | "release"
  | "sweep";

export type LoanEvent = { kind: LoanEventKind; txHash: string; time: number; detail?: Record<string, string> };

export interface GiltQuery {
  listAuctions(): Promise<AuctionSummary[]>;
  readLoan(loanId: string): Promise<{ auction: AuctionRead; vault?: VaultRead; collateral?: CollateralRead }>;
  bidsOf(loanId: string): Promise<BidView[]>;
  bidsByOwner(owner: Credential): Promise<BidView[]>;
  certsByHolder(stake: Credential): Promise<CertView[]>;
  couponsOf(address: string): Promise<{ loanId: string; amount: bigint; qty: bigint }[]>;
  loanActivity(loanId: string): Promise<LoanEvent[]>;
  tipTime(): Promise<number>;
}

const sameCredential = (a: Credential, b: Credential) => a.kind === b.kind && a.hash.toLowerCase() === b.hash.toLowerCase();
const holds = (u: UTxO, unit: string) => u.output.amount.some((a) => a.unit === unit && a.quantity === "1");
const refOf = (u: UTxO): OutRef => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex });

/** A loan's activity event for one redeemer, or null when it says nothing on its own. */
export function classifyRedeemer(d: GiltDeployment, r: TxRedeemer): LoanEventKind | null {
  const h = d.scripts.hashes;
  const s = r.scriptHash.toLowerCase();
  const data: DatumInput = r.data;
  try {
    if (s === h.auction) {
      const a = parseAuctionAction(data);
      if (r.purpose === "mint") return a.kind === "CreateAuction" ? "create" : null;
      if (r.purpose !== "spend") return null;
      return a.kind === "CancelAuction" ? "cancel" : a.kind === "RecordReveal" ? "reveal" : a.kind === "Close" ? "close" : null;
    }
    if (s === h.bid) {
      if (r.purpose === "mint") return parseBidMint(data) === "MintBid" ? "commit" : null;
      if (r.purpose !== "spend") return null;
      const k = parseBidAction(data).kind;
      return k === "Reveal" ? "reveal" : k === "Fund" ? "fund" : k === "Refund" ? "refund" : "settle";
    }
    if (s === h.vault && r.purpose === "spend") {
      const k = parseVaultAction(data).kind;
      return k === "Repay" ? "repay" : k === "Redeem" ? "redeem" : "sweep";
    }
    if (s === h.collateral && r.purpose === "spend") {
      const a = parseCollateralAction(data);
      return a === "CountFunding" ? "fund" : a === "Release" ? "release" : a === "TriggerDefault" ? "default" : "recover";
    }
    if (s === h.issuance && r.purpose === "withdraw") {
      const a = parseMintingAction(data);
      return a === "FundCert" ? "fund" : a === "Advance" ? "claim" : a === "Retire" ? "graduate" : a === "RecoverCert" ? "recover" : null;
    }
  } catch {
    // Data that does not parse as the script's redeemer type: not classified.
  }
  return null;
}

/**
 * The events of one transaction: each distinct kind its redeemers classify
 * as, in redeemer order. A transaction none of whose redeemers classify
 * yields nothing.
 */
export function classifyTx(d: GiltDeployment, txHash: string, time: number, redeemers: TxRedeemer[]): LoanEvent[] {
  const kinds = new Set<LoanEventKind>();
  for (const r of redeemers) {
    const k = classifyRedeemer(d, r);
    if (k) kinds.add(k);
  }
  return [...kinds].map((kind) => ({ kind, txHash, time }));
}

export function createQuery(d: GiltDeployment, env: QueryEnv): GiltQuery {
  const networkId = 0 as const; // preprod and devnet are both testnets
  const f = env.fetcher;
  const h = d.scripts.hashes;
  const auctionAddr = scriptAddress(h.auction, networkId);
  const bidAddr = scriptAddress(h.bid, networkId);

  const findOne = async (address: string, unit: string): Promise<UTxO | undefined> =>
    (await f.fetchAddressUTxOs(address, unit)).find((u) => holds(u, unit) && u.output.plutusData);

  const auctionReads = async (): Promise<AuctionRead[]> => {
    const out: AuctionRead[] = [];
    for (const utxo of await f.fetchAddressUTxOs(auctionAddr)) {
      if (!utxo.output.plutusData) continue;
      try {
        const datum = parseAuctionDatum(utxo.output.plutusData, networkId);
        if (holds(utxo, h.auction + auctionName(datum.loanId))) out.push({ utxo, datum });
      } catch {
        // not an auction datum
      }
    }
    return out;
  };

  const bidViews = async (utxos: UTxO[]): Promise<BidView[]> => {
    const out: BidView[] = [];
    for (const u of utxos) {
      if (!u.output.plutusData) continue;
      try {
        const datum = parseBidDatum(u.output.plutusData, networkId);
        if (holds(u, h.bid + bidName(datum.loanId))) out.push({ ref: refOf(u), datum, lovelace: lovelaceOf(u) });
      } catch {
        // not a bid datum
      }
    }
    return out;
  };

  // Display names are cosmetic: a failing history lookup (rate limit, outage)
  // yields no display for that auction and never fails a list. Cached per loan
  // id (the creating transaction never changes); failures are not cached.
  const displays = new Map<string, AuctionDisplay | undefined>();
  const displayOf = async (loanId: string): Promise<AuctionDisplay | undefined> => {
    if (!env.history) return undefined;
    if (displays.has(loanId)) return displays.get(loanId);
    try {
      const [first] = await env.history.assetTxs(h.auction + auctionName(loanId));
      const display = first ? parseDisplay(await env.history.message(first.txHash)) : undefined;
      displays.set(loanId, display);
      return display;
    } catch {
      return undefined;
    }
  };

  const requireHistory = (): TxHistorySource => {
    if (!env.history) throw new Error("no transaction history source configured (QueryEnv.history)");
    return env.history;
  };

  return {
    async listAuctions() {
      const reads = await auctionReads();
      return Promise.all(
        reads.map(async (auction) => {
          const display = await displayOf(auction.datum.loanId);
          return {
            loanId: auction.datum.loanId,
            auction,
            borrower: auction.datum.terms.borrower,
            ...(display ? { display } : {}),
          };
        }),
      );
    },

    async readLoan(loanId) {
      const [a, v, c] = await Promise.all([
        findOne(auctionAddr, h.auction + auctionName(loanId)),
        findOne(scriptAddress(h.vault, networkId), h.auction + vaultName(loanId)),
        findOne(scriptAddress(h.collateral, networkId), h.auction + collateralName(loanId)),
      ]);
      if (!a) throw new Error(`auction ${loanId} not found`);
      return {
        auction: { utxo: a, datum: parseAuctionDatum(a.output.plutusData!, networkId) },
        ...(v ? { vault: { utxo: v, datum: parseVaultDatum(v.output.plutusData!) } } : {}),
        ...(c ? { collateral: { utxo: c, datum: parseCollateralDatum(c.output.plutusData!) } } : {}),
      };
    },

    async bidsOf(loanId) {
      return (await bidViews(await f.fetchAddressUTxOs(bidAddr, h.bid + bidName(loanId)))).filter((b) => b.datum.loanId === loanId);
    },

    async bidsByOwner(owner) {
      return (await bidViews(await f.fetchAddressUTxOs(bidAddr))).filter((b) => sameCredential(b.datum.owner, owner));
    },

    async certsByHolder(stake) {
      const cip = h.cipPolicy;
      const out: CertView[] = [];
      for (const u of await f.fetchAddressUTxOs(certAddress(d, stake, networkId))) {
        const names = u.output.amount.filter((a) => a.unit.startsWith(cip));
        if (names.length !== 1 || names[0].quantity !== "1" || names[0].unit.length !== cip.length + 2) continue;
        if (!u.output.plutusData) continue;
        try {
          out.push({
            ref: refOf(u),
            datum: parseCertificateDatum(u.output.plutusData),
            step: parseInt(names[0].unit.slice(cip.length), 16),
            holder: stake,
          });
        } catch {
          // not a certificate datum
        }
      }
      return out;
    },

    async couponsOf(address) {
      const cp = h.couponPolicy;
      const qty = new Map<string, bigint>();
      for (const u of await f.fetchAddressUTxOs(address)) {
        for (const a of u.output.amount) {
          if (a.unit.startsWith(cp) && a.unit.length > cp.length) qty.set(a.unit, (qty.get(a.unit) ?? 0n) + BigInt(a.quantity));
        }
      }
      if (qty.size === 0) return [];
      // A coupon names only the first 16 bytes of its loan id: resolve it against the auctions (never burnt).
      const loanIds = (await auctionReads()).map((a) => a.datum.loanId);
      const out: { loanId: string; amount: bigint; qty: bigint }[] = [];
      for (const [unit, q] of qty) {
        const name = unit.slice(cp.length);
        const matches = loanIds.filter((id) => decodeCoupon(id, name) !== null);
        if (matches.length !== 1) continue; // unknown or ambiguous loan: not reported
        out.push({ loanId: matches[0], amount: decodeCoupon(matches[0], name)!, qty: q });
      }
      return out;
    },

    async loanActivity(loanId) {
      const history = requireHistory();
      const units = [
        h.auction + auctionName(loanId),
        h.auction + vaultName(loanId),
        h.auction + collateralName(loanId),
        h.bid + bidName(loanId),
      ];
      // Claims and graduations move only certificates (shared step names) and coupons.
      const a = await findOne(auctionAddr, units[0]);
      if (a) {
        const datum = parseAuctionDatum(a.output.plutusData!, networkId);
        if (datum.phase.kind === "Settled") {
          units.push(h.couponPolicy + couponName(loanId, datum.phase.coupon), h.couponPolicy + couponName(loanId, datum.terms.lot));
        }
      }
      const txs = new Map<string, number>();
      for (const list of await Promise.all(units.map((u) => history.assetTxs(u)))) {
        for (const t of list) txs.set(t.txHash, t.time);
      }
      const events: LoanEvent[] = [];
      for (const [txHash, time] of txs) events.push(...classifyTx(d, txHash, time, await history.redeemers(txHash)));
      return events.sort((x, y) => x.time - y.time);
    },

    async tipTime() {
      if (env.history) return env.history.tipTime();
      const block = await f.get("blocks/latest");
      return Number(block.time) * 1000;
    },
  };
}
