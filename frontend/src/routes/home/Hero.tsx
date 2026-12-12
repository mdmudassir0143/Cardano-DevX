import { clear } from "gilt-off-chain/math";
import { Link } from "react-router-dom";
import { ClearingStage, type ClearingInput } from "../../art/ClearingStage";
import { formatRate } from "../../lib/format";
import { EXAMPLE } from "./model";

interface Props {
  /** First cleared loan; without one the hero replays a labelled example. */
  loan: { loanId: string; input: ClearingInput } | null;
  /** True when the loan itself comes from example data. */
  example?: boolean;
}

function rateOf(i: ClearingInput): number | null {
  const given = i.clearing;
  if (given) return "fail" in given ? null : given.rateBps;
  const c = clear([...i.histogram].sort((a, b) => a[0] - b[0]), i.targetLots, i.minFillLots);
  return c.kind === "clear" ? c.rateBps : null;
}

const BTN = "inline-flex items-center rounded-control px-5 py-2.5 text-body font-medium transition-colors duration-[120ms]";

export function Hero({ loan, example = false }: Props) {
  const isExample = example || !loan;
  const shown = loan ?? EXAMPLE;
  const rate = rateOf(shown.input);
  const label = `${isExample ? "Example auction" : "Auction"} ${shown.loanId.slice(0, 4)} ${rate === null ? "failed to fill" : `cleared ${formatRate(rate)}`}`;
  return (
    <section aria-labelledby="hero-title" className="mx-auto grid max-w-[1280px] items-center gap-10 px-5 pt-10 pb-16 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14 lg:pt-16">
      <div>
        <h1 id="hero-title" className="font-display text-h1 leading-[1.05] sm:text-display">
          Sealed bids set the rate on treasury loans.
        </h1>
        <p className="mt-6 max-w-[34rem] text-lead">Lenders seal a rate and reveal it after the deadline. Every winning lot lends at one clearing rate, enforced by Cardano scripts.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/auctions" className={`${BTN} bg-ink text-paper hover:bg-[#1d3650]`}>
            Browse auctions
          </Link>
          <Link to="/borrow" className={`${BTN} border border-ink text-ink hover:bg-ink/5`}>
            Borrow
          </Link>
        </div>
      </div>
      <ClearingStage input={shown.input} play="once" label={label} />
    </section>
  );
}
