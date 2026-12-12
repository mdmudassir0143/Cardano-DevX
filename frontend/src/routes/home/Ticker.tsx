import { InfiniteSlider } from "@/components/ui/infinite-slider";
import { formatRate } from "../../lib/format";
import type { HomeLoan } from "./model";

/** A moving strip of auctions: name and clearing rate, or sealed while bids are hidden. */
export function Ticker({ loans }: { loans: HomeLoan[] }) {
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const items = loans.map((l) => {
    const p = l.auction.datum.phase;
    return { id: l.loanId, name: l.display?.name ?? l.loanId.slice(0, 8), rate: p.kind === "Settled" ? formatRate(p.rateBps) : p.kind === "Bidding" || p.kind === "Revealing" ? "Sealed" : "No fill" };
  });
  const cell = (i: (typeof items)[number]) => (
    <span key={i.id} className="flex items-baseline gap-3 whitespace-nowrap">
      <span className="text-guilloche-light">{i.name}</span>
      <span className={`num font-display text-lead ${i.rate.endsWith("%") ? "text-gilt-light" : "text-paper"}`}>{i.rate}</span>
    </span>
  );
  return (
    <div className="on-ink border-t border-guilloche/40 bg-ink py-4 text-paper" role="group" aria-label="Auctions and their clearing rates">
      {reduced ? (
        <div className="mx-auto flex max-w-[1280px] flex-wrap gap-x-10 gap-y-2 px-5 sm:px-8">{items.map(cell)}</div>
      ) : (
        <InfiniteSlider gap={56} speed={40} speedOnHover={14}>
          {items.map(cell)}
        </InfiniteSlider>
      )}
    </div>
  );
}
