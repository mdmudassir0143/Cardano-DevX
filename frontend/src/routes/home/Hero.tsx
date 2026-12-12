import { clear } from "gilt-off-chain/math";
import { useReducedMotion } from "motion/react";
import { Link } from "react-router-dom";
import { TextEffect } from "@/components/ui/text-effect";
import { ClearingStage, type ClearingInput } from "../../art/ClearingStage";
import { formatRate } from "../../lib/format";
import { BTN_ON_PAPER, BTN_OUTLINE_PAPER } from "./Band";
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

export function Hero({ loan, example = false }: Props) {
  const reduced = useReducedMotion();
  const isExample = example || !loan;
  const shown = loan ?? EXAMPLE;
  const rate = rateOf(shown.input);
  const label = `${isExample ? "Example auction" : "Auction"} ${shown.loanId.slice(0, 4)} ${rate === null ? "failed to fill" : `cleared ${formatRate(rate)}`}`;
  return (
    <section aria-labelledby="hero-title" className="bg-paper text-ink">
      <div className="mx-auto grid max-w-[1280px] items-center gap-10 px-5 pt-12 pb-20 sm:px-8 lg:grid-cols-[minmax(0,6fr)_minmax(0,6fr)] lg:gap-14 lg:pt-20 lg:pb-24">
        <div>
          <h1 id="hero-title" className="text-[2.75rem] leading-[1.02] font-semibold sm:text-[3.75rem] lg:text-[4.75rem]">
            {reduced ? (
              "Sealed bids set the rate on treasury loans."
            ) : (
              <TextEffect per="word" preset="fade-in-blur" speedSegment={0.5} segmentTransition={{ duration: 0.5 }}>
                Sealed bids set the rate on treasury loans.
              </TextEffect>
            )}
          </h1>
          <p className="mt-7 max-w-[34rem] text-lead">DAO and project treasuries borrow ADA. Lenders earn a fixed coupon. Lenders seal a rate and reveal it after the deadline, and every winning lot lends at one clearing rate, enforced by Cardano scripts.</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link to="/auctions" className={BTN_ON_PAPER}>
              Browse auctions
            </Link>
            <Link to="/borrow" className={BTN_OUTLINE_PAPER}>
              Borrow
            </Link>
          </div>
        </div>
        <ClearingStage input={shown.input} play="loop" label={label} />
      </div>
    </section>
  );
}
