// The keeper crank: one idempotent pass over every loan, doing whatever is
// permissionless and due. Running it again with nothing due builds nothing.
//
//   close    Bidding / Revealing auctions past `reveal_deadline`
//   fund     winning RevealedBids of a Settled loan, before `loan_start`,
//            while the Collateral is Locked (batched per loan)
//   refund   bids of Cancelled loans; Revealed bids of Failed loans; losing
//            bids of Settled loans; winning bids left unfunded after
//            `loan_start`
//   settle   Sealed bids after `reveal_deadline` (SettleUnrevealed, with the
//            penalty unless Cancelled)
//   default  Locked loans with a step past grace and underpaid
//
// Funding is permissionless (spec §4.7): the lot is escrowed in the bid, the
// certificate goes to the bid's owner whoever builds the transaction, and
// the keeper only pays the fee (the bid's ADA above the lot rides with the
// certificate). So the crank funds winners too.
//
// A loan moved by one action in this pass (closed, funded) is not touched
// again until the next pass: later actions read the state it creates.

import type { BuiltTx } from "@meshsdk/core";

import type { BuiltResult, OneShot } from "./auction.js";
import { closeAuction } from "./auction.js";
import { type AuctionDatum, parseAuctionDatum, parseBidDatum, type BidDatum } from "./datum.js";
import type { GiltDeployment } from "./deploy.js";
import {
  fundWinners,
  MAX_FUND_BATCH,
  overdueStep,
  readCollateral,
  readVault,
  refundBid,
  settleUnrevealed,
  triggerDefault,
} from "./loan.js";
import { wins } from "./math.js";
import { auctionName, bidName } from "./names.js";
import { type ChainEnv, chainEnv, scriptAddress, type Wallet } from "./tx.js";

export interface CrankResult {
  /** Loan ids closed. */
  closed: string[];
  /** Bid outrefs (`tx#ix`) funded. */
  funded: string[];
  /** Bid outrefs refunded. */
  refunded: string[];
  /** Sealed bid outrefs settled (SettleUnrevealed). */
  settled: string[];
  /** Loan ids defaulted. */
  defaulted: string[];
  /** The transactions built, in order. */
  txs: BuiltResult[];
  /** Actions that failed to build or submit (the pass goes on). */
  errors: string[];
}

export interface CrankOptions {
  /**
   * Submit each transaction as soon as it is built, resolving once the chain
   * shows it (later builds in the pass spend the payer's change). Without it
   * the crank falls back to `env.submit(txHex)`, and without that it only
   * builds (a dry run: later builds may then reuse the payer's UTxOs).
   */
  submit?: (r: BuiltResult & { built: BuiltTx }) => Promise<unknown>;
  /** Bids per Fund transaction (default MAX_FUND_BATCH). */
  fundBatch?: number;
  /** Only these loans (default: every loan of the deployment). */
  loanIds?: string[];
}

const refKey = (r: OneShot) => `${r.txHash}#${r.outputIndex}`;

export async function crank(d: GiltDeployment, w: Wallet, env?: ChainEnv, opts: CrankOptions = {}): Promise<CrankResult> {
  const e = chainEnv(env);
  const out: CrankResult = { closed: [], funded: [], refunded: [], settled: [], defaulted: [], txs: [], errors: [] };
  const send = async (r: BuiltResult) => {
    if (opts.submit) await opts.submit(r);
    else if (e.submit) await e.submit(r.txHex);
    out.txs.push(r);
  };
  const attempt = async (what: string, f: () => Promise<BuiltResult>): Promise<boolean> => {
    try {
      await send(await f());
      return true;
    } catch (err) {
      out.errors.push(`${what}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };

  const h = d.scripts.hashes;
  const auctions: AuctionDatum[] = [];
  for (const u of await e.provider.fetchAddressUTxOs(scriptAddress(h.auction, e.networkId))) {
    if (!u.output.plutusData) continue;
    try {
      const a = parseAuctionDatum(u.output.plutusData, e.networkId);
      if (u.output.amount.some((x) => x.unit === h.auction + auctionName(a.loanId) && x.quantity === "1")) auctions.push(a);
    } catch {
      // not an auction datum: someone else's UTxO at the script
    }
  }
  const bidsByLoan = new Map<string, { ref: OneShot; datum: BidDatum }[]>();
  for (const u of await e.provider.fetchAddressUTxOs(scriptAddress(h.bid, e.networkId))) {
    if (!u.output.plutusData) continue;
    try {
      const b = parseBidDatum(u.output.plutusData, e.networkId);
      if (!u.output.amount.some((x) => x.unit === h.bid + bidName(b.loanId) && x.quantity === "1")) continue;
      const list = bidsByLoan.get(b.loanId) ?? [];
      list.push({ ref: u.input, datum: b });
      bidsByLoan.set(b.loanId, list);
    } catch {
      // not a bid
    }
  }

  const now = await e.now();
  const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

  /** Everything due for one loan. Throws only on an unexpected read; the pass then moves on. */
  const crankLoan = async (a: AuctionDatum): Promise<void> => {
    const t = a.terms;
    const p = a.phase;
    const bids = bidsByLoan.get(a.loanId) ?? [];

    if (p.kind === "Bidding" || p.kind === "Revealing") {
      if (now > t.revealDeadline && (await attempt(`close ${a.loanId}`, () => closeAuction(d, w, a.loanId, e)))) {
        out.closed.push(a.loanId);
      }
      return;
    }

    const toFund: OneShot[] = [];
    for (const b of bids) {
      const id = refKey(b.ref);
      const sealed = b.datum.state.kind === "Sealed";
      let action: "refund" | "settle" | "fund" | null = null;
      // Refund admits any bid of a Cancelled loan, Sealed or not, in full.
      if (p.kind === "Cancelled") action = "refund";
      else if (p.kind === "Failed") action = sealed ? "settle" : "refund";
      else if (p.kind === "Settled") {
        if (b.datum.state.kind === "Sealed") action = "settle";
        else {
          const c = { kind: "clear" as const, rateBps: p.rateBps, accepted: p.accepted, takeAtRate: p.takeAtRate };
          if (!wins(b.datum.state.rateBps, b.datum.state.seq, c)) action = "refund";
          else action = now > p.loanStart ? "refund" : "fund";
        }
      }
      if (action === "fund") toFund.push(b.ref);
      else if (action === "refund") {
        if (await attempt(`refund ${id}`, () => refundBid(d, w, b.ref, e))) out.refunded.push(id);
      } else if (action === "settle") {
        if (await attempt(`settle ${id}`, () => settleUnrevealed(d, w, b.ref, e))) out.settled.push(id);
      }
    }

    if (p.kind !== "Settled") return;
    const coll = await readCollateral(d, e, a.loanId);
    if (coll.datum.phase.kind !== "Locked") return;

    if (toFund.length > 0) {
      // Every Fund spends the Collateral UTxO, so the funding of one loan is
      // sequential. Try one batch; if it fails to build or submit (too big,
      // over budget, one bad bid), fund the same bids one by one, so a bad
      // batch never blocks the winners. Each single failure is its own error.
      const batch = toFund.slice(0, opts.fundBatch ?? MAX_FUND_BATCH);
      if (batch.length > 1) {
        if (await attempt(`fund batch ${batch.map(refKey).join(",")}`, () => fundWinners(d, w, batch, e))) {
          out.funded.push(...batch.map(refKey));
          return;
        }
      }
      for (const ref of batch) {
        if (await attempt(`fund ${refKey(ref)}`, () => fundWinners(d, w, [ref], e))) out.funded.push(refKey(ref));
      }
      return;
    }

    const vault = await readVault(d, e, a.loanId);
    if (overdueStep(a, p, coll.datum.phase.funded, vault.datum.paid, now) !== null) {
      if (await attempt(`default ${a.loanId}`, () => triggerDefault(d, w, a.loanId, e))) out.defaulted.push(a.loanId);
    }
  };

  for (const a of auctions) {
    if (opts.loanIds && !opts.loanIds.includes(a.loanId)) continue;
    try {
      await crankLoan(a);
    } catch (err) {
      out.errors.push(`loan ${a.loanId}: ${errText(err)}`);
    }
  }
  return out;
}
