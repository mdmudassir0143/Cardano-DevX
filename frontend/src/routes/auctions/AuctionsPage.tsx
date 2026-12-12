import type { AuctionSummary, BidView } from "gilt-off-chain/browser";
import { useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { StaleNotice } from "../../app/StaleNotice";
import { ContinuousTabs, tabButtonId } from "@/components/watermelon/continuous-tabs";
import { useChainNow } from "../../lib/chain-time";
import { formatAdaShort, formatRate } from "../../lib/format";
import { useLive } from "../../lib/query-context";
import { type Stage, stageOf } from "../auction/stage";
import { Countdown } from "../home/OpenAuctions";
import { revealedHistogram } from "../home/model";
import { Sparkline } from "../home/Sparkline";

type Filter = "all" | "bidding" | "reveal" | "cleared" | "closed";
const TABS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "bidding", label: "Taking bids" },
  { id: "reveal", label: "Revealing" },
  { id: "cleared", label: "Cleared and live" },
  { id: "closed", label: "Closed" },
];

type Sort = "ending" | "size";

interface Row {
  a: AuctionSummary;
  bids: BidView[];
  stage: Stage;
  filter: Exclude<Filter, "all">;
  name: string;
  size: bigint;
  endsAt: number | null;
}

const filterOf = (s: Stage): Row["filter"] => (s === "bidding" ? "bidding" : s === "reveal" || s === "clearing" ? "reveal" : s === "funding" ? "cleared" : "closed");

function toRow(a: AuctionSummary, bids: BidView[], now: number): Row {
  const d = a.auction.datum;
  const t = d.terms;
  const stage = stageOf(d, now);
  const endsAt = stage === "bidding" ? t.commitDeadline : stage === "reveal" ? t.revealDeadline : null;
  return { a, bids, stage, filter: filterOf(stage), name: a.display?.name ?? `${a.loanId.slice(0, 8)}…`, size: t.lot * BigInt(t.targetLots), endsAt };
}

const PILL: Record<Stage, string> = { bidding: "Taking bids", reveal: "Revealing", clearing: "Closing", funding: "Cleared", failed: "Failed", cancelled: "Cancelled" };
const pillTone = (s: Stage) => (s === "funding" ? "border-gilt text-ink" : s === "failed" || s === "cancelled" ? "border-guilloche/70 text-guilloche-text" : "border-verdigris text-verdigris-text");

const GRID = "md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.5fr)_minmax(0,0.8fr)_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)]";
const head = "text-caption font-normal text-ink";

function Skeleton() {
  return (
    <ul aria-hidden="true" className="border-t border-guilloche">
      {[0, 1, 2, 3, 4].map((i) => (
        <li key={i} className="flex min-h-[4.5rem] items-center border-b border-guilloche/50">
          <span className="h-4 w-full max-w-[28rem] animate-pulse rounded-paper bg-ink/10" />
        </li>
      ))}
    </ul>
  );
}

export function AuctionRow({ r, now }: { r: Row; now: number }) {
  const d = r.a.auction.datum;
  const t = d.terms;
  const p = d.phase;
  const sealed = r.stage === "bidding" || r.stage === "reveal" || r.stage === "clearing";
  const hist = r.stage === "bidding" ? [] : revealedHistogram({ loanId: r.a.loanId, display: r.a.display, auction: r.a.auction, bids: r.bids } as never);
  const lots = hist.reduce((s, [, n]) => s + n, 0) || (p.kind === "Settled" ? p.accepted : 0);
  const closedText = r.stage === "clearing" ? "Reveal ended" : "Closed";
  const clock = r.endsAt === null ? closedText : now === 0 ? "…" : <Countdown ms={r.endsAt - now} />;
  const rate = p.kind === "Settled" ? formatRate(p.rateBps) : sealed ? "Sealed" : "None";
  return (
    <li className="border-b border-guilloche/50">
      <div className={`grid min-h-[4.5rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 md:gap-y-0 ${GRID}`}>
        <div className="min-w-0 font-medium">
          <Link to={`/auction/${r.a.loanId}`} className="block truncate underline decoration-guilloche underline-offset-4 transition-colors duration-[120ms] hover:text-verdigris-text active:opacity-70">
            {r.name}
          </Link>
        </div>
        <div className="num order-3 text-body md:order-none">
          {t.targetLots} lots of {formatAdaShort(t.lot)}
          <span className="ml-3 text-guilloche-text md:hidden">{clock}</span>
        </div>
        <div className="num hidden md:block">{formatRate(t.maxRateBps)}</div>
        <div className="order-2 justify-self-end md:order-none md:justify-self-start">
          <span className={`inline-block rounded-full border px-2.5 py-0.5 text-caption whitespace-nowrap ${pillTone(r.stage)}`}>{PILL[r.stage]}</span>
        </div>
        <div className="hidden text-body md:block">{clock}</div>
        <div className="hidden md:block">
          {r.stage === "bidding" ? (
            <span className="num text-ink">{r.bids.length} sealed bids</span>
          ) : (
            <span className="inline-flex items-center gap-3">
              {hist.length > 0 && <Sparkline histogram={hist} target={t.targetLots} label={`${lots} of ${t.targetLots} lots revealed`} />}
              <span className="num">
                {lots} of {t.targetLots}
              </span>
            </span>
          )}
        </div>
        <div className="num order-4 flex items-baseline justify-end gap-3 md:order-none">
          <span className={p.kind === "Settled" ? "font-display text-lead" : "text-body"}>{rate}</span>
          {p.kind === "Settled" && (
            <Link to={`/loan/${r.a.loanId}`} aria-label={`Open loan ${r.name}`} className="text-caption underline decoration-guilloche underline-offset-4 transition-colors duration-[120ms] hover:text-verdigris-text active:opacity-70">
              Loan
            </Link>
          )}
        </div>
      </div>
    </li>
  );
}

export default function AuctionsPage() {
  const panelId = useId();
  const now = useChainNow();
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("ending");
  const res = useLive(
    "auctions-page",
    async (q) => {
      const list = await q.listAuctions();
      const bids = await Promise.all(list.map((a) => q.bidsOf(a.loanId).catch(() => [] as BidView[])));
      return list.map((a, i) => ({ a, bids: bids[i]! }));
    },
    30_000,
  );
  const rows = useMemo(() => (res.data ?? []).map(({ a, bids }) => toRow(a, bids, now)), [res.data, now]);
  const shown = useMemo(() => {
    const f = rows.filter((r) => filter === "all" || r.filter === filter);
    return [...f].sort((x, y) => (sort === "size" ? (y.size > x.size ? 1 : y.size < x.size ? -1 : 0) : (x.endsAt ?? Infinity) - (y.endsAt ?? Infinity)));
  }, [rows, filter, sort]);

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-h1">Auctions</h1>
        <p className="max-w-[60ch] text-body text-guilloche-light">Each auction is a treasury loan. Lenders seal a rate, and every winning lot lends at one clearing rate. Rates stay sealed until clearing.</p>
      </header>
      <div className="paper-surface on-paper print-edge rounded-paper p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-full overflow-x-auto"><ContinuousTabs tabs={TABS} value={filter} onChange={(id) => setFilter(id as Filter)} label="Filter by phase" panelId={panelId} /></div>
          <label className="flex items-center gap-2 text-body">
            Sort
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="rounded-control border border-ink bg-paper px-2 py-1.5 text-body text-ink">
              <option value="ending">Ending soonest</option>
              <option value="size">Size</option>
            </select>
          </label>
        </div>
        <StaleNotice {...(res.error ? { error: res.error } : {})} staleSeconds={res.staleSeconds} hasData={res.data !== undefined} />
        <div role="tabpanel" id={panelId} aria-labelledby={tabButtonId(panelId, filter)} tabIndex={-1} className="mt-4 min-h-48">
          {res.data === undefined && res.error ? (
            <p className="border-t border-guilloche py-10">The auction list could not be loaded. Nothing here means the provider failed, not that there are no auctions.</p>
          ) : res.data === undefined ? (
            <>
              <p role="status" className="sr-only">
                Loading auctions.
              </p>
              <Skeleton />
            </>
          ) : shown.length === 0 ? (
            <div className="border-t border-guilloche py-10">
              <p className="font-display text-h3">{rows.length === 0 ? "No auctions yet." : "No auctions in this phase."}</p>
              <p className="mt-2 max-w-[48ch]">{rows.length === 0 ? "Be the first treasury to ask for a loan." : "Try another phase, or start one yourself."}</p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Link to="/borrow" className="inline-flex items-center rounded-control bg-ink px-5 py-2.5 text-body font-medium text-paper transition-colors duration-[120ms] hover:bg-[#24405c] active:translate-y-px">
                  Borrow
                </Link>
                {rows.length > 0 && (
                  <button type="button" onClick={() => setFilter("all")} className="inline-flex items-center rounded-control border border-ink px-5 py-2.5 text-body font-medium transition-colors duration-[120ms] hover:bg-ink/10">
                    Show all
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="border-t border-guilloche">
              <div aria-hidden="true" className={`hidden gap-x-4 border-b border-guilloche py-2 md:grid ${GRID}`}>
                <span className={head}>Treasury</span>
                <span className={head}>Size</span>
                <span className={head}>Max rate</span>
                <span className={head}>Phase</span>
                <span className={head}>Time left</span>
                <span className={head}>Fill</span>
                <span className={`${head} text-right`}>Clearing rate</span>
              </div>
              <ul aria-label="Auctions">
                {shown.map((r) => (
                  <AuctionRow key={r.a.loanId} r={r} now={now} />
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
