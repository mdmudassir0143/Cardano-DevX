// /auction/:loanId. The route module is lazy, and `./chain` (off-chain builders
// and Mesh) is loaded from here only once a wallet is connected.

import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { StaleNotice } from "../../app/StaleNotice";
import { useTx } from "../../app/TxToasts";
import { useChainNow } from "../../lib/chain-time";
import { useGilt, useLive } from "../../lib/query-context";
import { useActionGate, useWallet } from "../../lib/wallet-context";
import { Activity } from "./Activity";
import { BidPanel } from "./BidPanel";
import { BorrowerActions } from "./BorrowerActions";
import type { Session } from "./chain";
import { OrderBook } from "./OrderBook";
import { PhaseHeader } from "./PhaseHeader";
import { Prospectus } from "./Prospectus";
import { DetailSkeleton } from "@/components/Loader";
import { nextDeadline, stageOf } from "./stage";

/** The connected wallet as a transaction session; null until a preprod wallet is connected. */
function useSession(): Session | null {
  const wallet = useWallet();
  const { deployment, query } = useGilt();
  const [session, setSession] = useState<Session | null>(null);
  const name = wallet.status === "connected" && wallet.networkId === 0 ? wallet.name : null;
  useEffect(() => {
    setSession(null);
    if (!name) return;
    let cancelled = false;
    import("./chain").then(
      (m) => m.openSession({ walletName: name, ...(deployment ? { deployment } : {}), query }),
      () => undefined,
    ).then(
      (s) => !cancelled && s && setSession(s),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [name, deployment, query]);
  return session;
}

export default function AuctionPage() {
  const loanId = useParams().loanId ?? "";
  const tx = useTx();
  const gate = useActionGate();
  const session = useSession();
  const now = useChainNow();
  const loan = useLive(`loan:${loanId}`, (q) => q.readLoan(loanId));
  const bids = useLive(`bids:${loanId}`, (q) => q.bidsOf(loanId));
  const events = useLive(`activity:${loanId}`, (q) => q.loanActivity(loanId), 30_000);
  const list = useLive("auctions", (q) => q.listAuctions(), 60_000);

  const stale = [loan, bids].find((r) => r.error);
  const datum = loan.data?.auction.datum;

  if (!datum) {
    if (!loan.error) return <DetailSkeleton title="Auction" label="Reading the auction from preprod" />;
    return (
      <section>
        <h1 className="text-h2">Auction</h1>
        <p role="alert" className="mt-3 text-body">
          This auction could not be loaded. Check the loan id in the address, or go back to the Auctions page.
        </p>
        <StaleNotice {...(loan.error ? { error: loan.error } : {})} staleSeconds={loan.staleSeconds} hasData={false} />
      </section>
    );
  }

  const t = datum.terms;
  const stage = stageOf(datum, now);
  const name = list.data?.find((a) => a.loanId === loanId)?.display?.name ?? "Treasury auction";
  const isBorrower = !!session && t.borrower.kind === "key" && t.borrower.hash.toLowerCase() === session.keyHash.toLowerCase();
  const funded = loan.data?.collateral?.datum.phase.kind === "Locked" ? loan.data.collateral.datum.phase.funded : undefined;
  const allBids = bids.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PhaseHeader name={name} loanId={loanId} stage={stage} deadline={nextDeadline(datum, stage)} now={now} />
      <StaleNotice {...(stale?.error ? { error: stale.error } : {})} staleSeconds={stale?.staleSeconds ?? 0} hasData />
      <div className="grid items-stretch gap-8 xl:grid-cols-[17rem_minmax(0,1fr)_19rem]">
        <div className="order-2 xl:order-1 xl:h-full">
          <Prospectus datum={datum} {...(funded !== undefined ? { funded } : {})} />
        </div>
        <div className="order-1 flex min-w-0 flex-col gap-8 xl:order-2">
          <OrderBook datum={datum} stage={stage} bids={allBids} />
          <Activity events={events.data} />
            </div>
        <div className="order-3 flex flex-col gap-8">
          <BidPanel datum={datum} stage={stage} bids={allBids} session={session} now={now} />
          {isBorrower && (
            <BorrowerActions
              datum={datum}
              stage={stage}
              chainReady={now > 0}
              {...(funded !== undefined ? { funded } : {})}
              {...(gate.allowed ? {} : { gateReason: gate.reason ?? "Connect a preprod wallet" })}
              onCancel={() => void tx({ doing: "Cancelling the auction", done: "Auction cancelled" }, async ({ signing }) => (signing(), session!.cancel(loanId)))}
              onClose={() => void tx({ doing: "Closing the auction", done: "Auction closed" }, async ({ signing }) => (signing(), session!.close(loanId)))}
            />
          )}
        </div>
      </div>
    </div>
  );
}
