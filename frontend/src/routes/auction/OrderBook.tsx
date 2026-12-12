import { Bar } from "@/components/charts/bar";
import { BarChart } from "@/components/charts/bar-chart";
import { BarYAxis } from "@/components/charts/bar-y-axis";
import { Grid } from "@/components/charts/grid";
import { type AuctionDatum, type BidView, clear } from "gilt-off-chain/browser";
import { useMemo, useState } from "react";
import { ClearingStage, type ClearingInput } from "../../art/ClearingStage";
import { formatRate, shortHash } from "../../lib/format";
import { SealedStack } from "./SealedStack";
import type { Stage } from "./stage";

/** One lot per revealed bid, ascending by rate. */
export function histogramOf(bids: BidView[]): [number, number][] {
  const m = new Map<number, number>();
  for (const b of bids) if (b.datum.state.kind === "Revealed") m.set(b.datum.state.rateBps, (m.get(b.datum.state.rateBps) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}

const BAND = 44;
const MARGIN = { top: 8, right: 56, bottom: 8, left: 84 };

/** Bklit horizontal bar chart, highest rate on top like an order book; the gilt line marks where the auction would clear. */
function RateBars({ histogram, clearRate, caption }: { histogram: [number, number][]; clearRate?: number; caption: string }) {
  const rungs = [...histogram].reverse();
  const data = rungs.map(([rate, n]) => ({ rate: formatRate(rate), lots: n }));
  const height = Math.max(8 * BAND, rungs.length * BAND) + MARGIN.top + MARGIN.bottom;
  const band = (height - MARGIN.top - MARGIN.bottom) / rungs.length;
  const clearIdx = rungs.findIndex(([r]) => r === clearRate);
  return (
    <div role="img" aria-label="Rate histogram" data-testid="rate-histogram">
      <div className="relative" style={{ height }}>
        <BarChart data={data} xDataKey="rate" orientation="horizontal" aspectRatio="auto" margin={MARGIN} className="h-full" barGap={0.35}>
          <Grid vertical />
          <Bar dataKey="lots" fill="var(--guilloche)" lineCap={2} />
          <BarYAxis />
        </BarChart>
        {clearIdx >= 0 && <span aria-hidden className="gilt-foil pointer-events-none absolute right-0 left-0 h-0.5" style={{ top: MARGIN.top + band * (clearIdx + 1) }} />}
      </div>
      <ul className="font-condensed num mt-2 grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-x-4 text-caption text-guilloche-text">
        {rungs.map(([rate, n]) => (
          <li key={rate}>
            {formatRate(rate)}: {n} {n === 1 ? "lot" : "lots"}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-caption text-guilloche-text">{caption}</p>
    </div>
  );
}

function seenKey(loanId: string) {
  return `gilt:clearing-seen:${loanId}`;
}

function Cleared({ datum, bids }: { datum: AuctionDatum; bids: BidView[] }) {
  const t = datum.terms;
  const p = datum.phase;
  const [play] = useState<"once" | "static">(() => {
    try {
      const seen = localStorage.getItem(seenKey(datum.loanId)) === "1";
      if (!seen) localStorage.setItem(seenKey(datum.loanId), "1");
      return seen ? "static" : "once";
    } catch {
      return "static";
    }
  });
  const histogram = useMemo(() => histogramOf(bids), [bids]);
  // Memoised: the stage restarts its animation whenever `input` changes identity, and this page re-renders every second.
  const input = useMemo<ClearingInput | null>(
    () =>
      histogram.length === 0
        ? null
        : {
            histogram,
            targetLots: t.targetLots,
            minFillLots: t.minFillLots,
            clearing: p.kind === "Settled" ? { rateBps: p.rateBps, accepted: p.accepted, takeAtRate: p.takeAtRate } : { fail: true },
          },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [histogram, t.targetLots, t.minFillLots, p.kind, p.kind === "Settled" ? p.rateBps : 0, p.kind === "Settled" ? p.accepted : 0, p.kind === "Settled" ? p.takeAtRate : 0],
  );
  const label = p.kind === "Settled" ? `Auction ${shortHash(datum.loanId)} cleared ${formatRate(p.rateBps)}` : `Auction ${shortHash(datum.loanId)} failed to fill`;
  return (
    <div>
      {p.kind === "Settled" && (
        <p className="font-figure text-h2">
          Cleared at {formatRate(p.rateBps)} <span className="text-lead">for {p.accepted} lots</span>
        </p>
      )}
      {p.kind === "Failed" && (
        <p className="text-lead">
          The auction did not reach {t.minFillLots} lots, so it did not clear. Revealed bids can be refunded.
        </p>
      )}
      {input && <ClearingStage input={input} play={play} label={label} />}
    </div>
  );
}

export function OrderBook({ datum, stage, bids }: { datum: AuctionDatum; stage: Stage; bids: BidView[] }) {
  const sealed = bids.filter((b) => b.datum.state.kind === "Sealed").length;
  const histogram = datum.phase.kind === "Revealing" ? datum.phase.histogram : histogramOf(bids);
  const revealedLots = histogram.reduce((s, [, n]) => s + n, 0);
  const provisional = useMemo(() => {
    const c = clear(histogram, datum.terms.targetLots, datum.terms.minFillLots);
    return c.kind === "clear" ? c.rateBps : undefined;
  }, [histogram, datum.terms.targetLots, datum.terms.minFillLots]);

  return (
    <section aria-labelledby="book-title" className="paper-surface on-paper print-edge rounded-paper p-6 xl:min-h-[34rem]">
      <h2 id="book-title" className="text-h3">
        Order book
      </h2>
      <div className="mt-4">
        {stage === "bidding" && <SealedStack count={bids.length} />}
        {(stage === "reveal" || stage === "clearing") && (
          <>
            {revealedLots === 0 ? (
              <p className="py-6 text-body">No bids are revealed yet. {sealed} sealed {sealed === 1 ? "bid is" : "bids are"} waiting.</p>
            ) : (
              <RateBars
                histogram={histogram}
                {...(provisional !== undefined ? { clearRate: provisional } : {})}
                caption={
                  provisional !== undefined
                    ? `The gilt line is where the auction would clear now: ${formatRate(provisional)}. ${sealed} ${sealed === 1 ? "bid is" : "bids are"} still sealed.`
                    : `Not enough lots are revealed to fill ${datum.terms.minFillLots}. ${sealed} ${sealed === 1 ? "bid is" : "bids are"} still sealed.`
                }
              />
            )}
          </>
        )}
        {(stage === "funding" || stage === "failed") && <Cleared datum={datum} bids={bids} />}
        {stage === "cancelled" && <p className="py-6 text-body">The borrower cancelled this auction. Every bid can be refunded in full.</p>}
      </div>
    </section>
  );
}
