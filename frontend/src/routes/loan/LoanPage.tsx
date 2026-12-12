// /loan/:loanId. The route module is lazy, and `./chain` (off-chain builders and
// Mesh) is loaded from here only once a wallet is connected.

import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ContinuousTabs, tabButtonId } from "@/components/watermelon/continuous-tabs";
import { StaleNotice } from "../../app/StaleNotice";
import { useTx } from "../../app/TxToasts";
import { stakeKeyHash } from "../../lib/address";
import { useChainNow } from "../../lib/chain-time";
import { formatAda, formatRate, shortHash } from "../../lib/format";
import { useGilt, useLive } from "../../lib/query-context";
import { useActionGate, useWallet } from "../../lib/wallet-context";
import { Breakdown } from "./Breakdown";
import { CertificatesTab } from "./CertificatesTab";
import type { LoanSession } from "./chain";
import { CollateralTab } from "./CollateralTab";
import { CouponsTab } from "./CouponsTab";
import type { LoanCtx } from "./ctx";
import { HATCH } from "./Hatch";
import { type LoanStatus, loanModel, STATUS_LABEL } from "./model";
import { PaidVsDue } from "./PaidVsDue";
import { RepayTab } from "./RepayTab";

/** The connected wallet as a transaction session; null until a preprod wallet is connected. */
function useSession(): LoanSession | null {
  const wallet = useWallet();
  const { deployment, query } = useGilt();
  const [session, setSession] = useState<LoanSession | null>(null);
  const name = wallet.status === "connected" && wallet.networkId === 0 ? wallet.name : null;
  useEffect(() => {
    setSession(null);
    if (!name) return;
    let cancelled = false;
    import("./chain")
      .then((m) => m.openLoanSession({ walletName: name, ...(deployment ? { deployment } : {}), query }))
      .then(
        (s) => !cancelled && setSession(s),
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
  }, [name, deployment, query]);
  return session;
}

const TONE: Record<LoanStatus, { text: string; hatch: string }> = {
  onSchedule: { text: "text-verdigris-text", hatch: HATCH.green },
  late: { text: "text-oxblood", hatch: HATCH.oxblood },
  defaulted: { text: "text-oxblood", hatch: HATCH.oxblood },
  repaid: { text: "text-verdigris-text", hatch: HATCH.green },
  released: { text: "text-ink", hatch: HATCH.ink },
};

function StatusBadge({ status }: { status: LoanStatus }) {
  const tone = TONE[status];
  return (
    <p className={`paper-surface inline-flex items-center gap-2 px-3 py-1 text-body font-medium ${tone.text}`} style={{ borderRadius: 2 }} data-testid="loan-status">
      <svg aria-hidden width="12" height="12" className="border border-current">
        <rect width="12" height="12" fill={tone.hatch} />
      </svg>
      <span className="sr-only">Status: </span>
      {STATUS_LABEL[status]}
    </p>
  );
}

const TABS = [
  { id: "repay", label: "Repay" },
  { id: "coupons", label: "Coupons" },
  { id: "collateral", label: "Collateral" },
  { id: "certificates", label: "Certificates" },
];

function Figure({ name, value }: { name: string; value: string }) {
  return (
    <div>
      <dt className="text-caption text-guilloche-light">{name}</dt>
      <dd className="font-figure text-lead num">{value}</dd>
    </div>
  );
}

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default function LoanPage() {
  const loanId = useParams().loanId ?? "";
  const tx = useTx();
  const gate = useActionGate();
  const wallet = useWallet();
  const session = useSession();
  const now = useChainNow();
  const [tab, setTab] = useState("repay");
  const loan = useLive(`loan:${loanId}`, (q) => q.readLoan(loanId));
  const list = useLive("auctions", (q) => q.listAuctions(), 60_000);
  const stake = wallet.status === "connected" && wallet.rewardAddress ? stakeKeyHash(wallet.rewardAddress)?.hash : undefined;
  const certs = useLive(`certs:${stake ?? "none"}`, async (q) => (stake ? q.certsByHolder({ kind: "key", hash: stake }) : []));
  const walletAddr = session?.address;
  const coupons = useLive(`coupons:${walletAddr ?? "none"}`, async (q) => (walletAddr ? q.couponsOf(walletAddr) : []));

  const m = useMemo(() => (loan.data ? loanModel(loan.data, now) : null), [loan.data, now]);
  const myCerts = useMemo(() => (certs.data ?? []).filter((c) => c.datum.loanId === loanId), [certs.data, loanId]);

  if (!loan.data) {
    return (
      <section>
        <h1 className="text-h2">Loan</h1>
        {loan.error ? (
          <p role="alert" className="mt-3 text-body">
            This loan could not be loaded. Check the loan id in the address, or search for it with the search box.
          </p>
        ) : (
          <p role="status" className="mt-3 text-body">
            Loading the loan.
          </p>
        )}
        <StaleNotice {...(loan.error ? { error: loan.error } : {})} staleSeconds={loan.staleSeconds} hasData={false} />
      </section>
    );
  }

  const name = list.data?.find((a) => a.loanId === loanId)?.display?.name ?? "Treasury loan";
  if (!m) {
    return (
      <section>
        <h1 className="text-h2">{name}</h1>
        <p className="mt-3 max-w-prose text-body">
          This treasury has not started a loan yet. Bidding, reveal and funding happen on its{" "}
          <Link to={`/auction/${loanId}`} className="underline">
            auction page
          </Link>
          .
        </p>
      </section>
    );
  }

  const t = loan.data.auction.datum.terms;
  const isBorrower = !!session && t.borrower.kind === "key" && t.borrower.hash.toLowerCase() === session.keyHash.toLowerCase();
  const couponQty = (coupons.data ?? []).filter((c) => c.loanId === loanId).reduce((s, c) => s + c.qty, 0n);
  const ctx: LoanCtx = {
    loanId,
    loan: loan.data,
    m,
    now,
    session,
    ...(gate.allowed ? {} : { gateReason: gate.reason ?? "Connect a preprod wallet" }),
    isBorrower,
    certs: myCerts,
    couponQty,
    run: (label, fn) => void tx(label, async ({ signing }) => (signing(), fn(session!))),
  };
  const nextDue = Array.from({ length: m.periods }, (_, i) => m.loanStart + (i + 1) * m.intervalMs).find((d) => d > now);
  const panelId = "loan-tab-panel";

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b border-guilloche pb-4">
        <div className="min-w-0">
          <h1 className="text-h2">{name}</h1>
          <p className="text-caption text-guilloche-light">Loan {shortHash(loanId)}</p>
        </div>
        <StatusBadge status={m.status} />
        <dl className="grid w-full grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-4 lg:w-auto">
          <Figure name="Paid" value={formatAda(m.paid)} />
          <Figure name="Total due" value={formatAda(m.totalDue)} />
          <Figure name="Rate" value={`${formatRate(m.rateBps)} a year`} />
          <Figure name={m.status === "defaulted" ? "Defaulted on" : m.status === "repaid" || m.status === "released" ? "Loan ended" : "Next due"} value={nextDue && m.status !== "defaulted" && m.status !== "repaid" && m.status !== "released" ? dateFmt.format(new Date(nextDue)) : m.status === "defaulted" && m.defaultedAt ? dateFmt.format(new Date(m.defaultedAt)) : dateFmt.format(new Date(m.loanStart + m.periods * m.intervalMs))} />
        </dl>
      </header>
      <StaleNotice {...(loan.error ? { error: loan.error } : {})} staleSeconds={loan.staleSeconds} hasData />
      <p role="status" aria-live="polite" className="sr-only">
        {STATUS_LABEL[m.status]}
      </p>

      <div className="grid items-stretch gap-8 xl:grid-cols-2">
        <PaidVsDue m={m} now={now} />
        <Breakdown m={m} />
      </div>

      <section aria-label="Loan actions" className="flex flex-col gap-5">
        <ContinuousTabs tabs={TABS} value={tab} onChange={setTab} label="Loan actions" panelId={panelId} />
        <div role="tabpanel" id={panelId} aria-labelledby={tabButtonId(panelId, tab)} tabIndex={-1} className="min-h-48">
          {tab === "repay" && <RepayTab ctx={ctx} />}
          {tab === "coupons" && <CouponsTab ctx={ctx} />}
          {tab === "collateral" && <CollateralTab ctx={ctx} />}
          {tab === "certificates" && <CertificatesTab ctx={ctx} treasury={name} />}
        </div>
      </section>
    </div>
  );
}
