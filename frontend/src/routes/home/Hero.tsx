import { useMemo } from "react";
import { useReducedMotion } from "motion/react";
import { Link } from "react-router-dom";
import { TextEffect } from "@/components/ui/text-effect";
import type { ClearingInput } from "../../art/ClearingStage";
import { HeroStage } from "./HeroStage";
import { BTN_ON_PAPER, BTN_OUTLINE_PAPER } from "./Band";
import { EXAMPLE } from "./model";

interface Props {
  /** First cleared loan; without one the hero replays a labelled example. */
  loan: { loanId: string; input: ClearingInput } | null;
  /** True when the loan itself comes from example data. */
  example?: boolean;
}

export function Hero({ loan, example = false }: Props) {
  const reduced = useReducedMotion();
  const isExample = example || !loan;
  const shown = loan ?? EXAMPLE;
  const first = useMemo(() => ({ loanId: shown.loanId, input: shown.input, example: isExample }), [shown, isExample]);
  return (
    <section aria-labelledby="hero-title" className="bg-paper text-ink lg:grid lg:grid-cols-2">
      <div className="on-paper px-5 pt-12 pb-12 sm:px-8 lg:flex lg:flex-col lg:justify-center lg:py-24 lg:pr-14 lg:pl-[max(2rem,calc((100vw-1280px)/2+2rem))]">
        <div className="lg:max-w-[620px]">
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
      </div>
      <div className="on-ink bg-ink px-5 py-10 text-paper sm:px-8 lg:flex lg:flex-col lg:justify-center lg:py-16 lg:px-10">
        <HeroStage first={first} />
      </div>
    </section>
  );
}
