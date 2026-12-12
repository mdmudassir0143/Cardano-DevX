import { useMemo } from "react";
import { useReducedMotion } from "motion/react";
import { Link } from "react-router-dom";
import { TextEffect } from "@/components/ui/text-effect";
import { rosette } from "../../art/guilloche";
import type { ClearingInput } from "../../art/ClearingStage";
import { BTN } from "./Band";
import { HeroStage } from "./HeroStage";
import { EXAMPLE } from "./model";

interface Props {
  /** First cleared loan; without one the hero replays a labelled example. */
  loan: { loanId: string; name?: string; input: ClearingInput } | null;
  /** True when the loan itself comes from example data. */
  example?: boolean;
}

const GRAIN = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .5 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>")`;

const ROSETTE = [...rosette({ cx: 500, cy: 500, rOuter: 480, rInner: 200, lobes: 13, lines: 44 }), ...rosette({ cx: 500, cy: 500, rOuter: 220, rInner: 70, lobes: 8, lines: 20, phase: 0.3 })];

const CTA = `${BTN} bg-gilt-light text-ink hover:bg-[#f0d98f]`;
const GHOST = `${BTN} border border-paper/45 text-paper hover:bg-paper/10`;

export function Hero({ loan, example = false }: Props) {
  const reduced = useReducedMotion();
  const isExample = example || !loan;
  const shown = loan ?? EXAMPLE;
  const first = useMemo(() => ({ loanId: shown.loanId, input: shown.input, example: isExample, name: shown.name }), [shown, isExample]);
  return (
    <section aria-labelledby="hero-title" className="on-ink relative overflow-hidden bg-ink text-paper">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0" style={{ background: "radial-gradient(60% 55% at 68% 52%, rgba(184,145,58,0.34), rgba(184,145,58,0) 70%)" }} />
        <svg viewBox="0 0 1000 1000" className="absolute top-1/2 right-[-12%] h-[150%] max-w-none -translate-y-1/2" fill="none" stroke="#5F7F78" strokeWidth="0.6" opacity="0.2">
          {ROSETTE.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </svg>
        <div className="absolute inset-0 opacity-[0.07] mix-blend-screen" style={{ backgroundImage: GRAIN }} />
      </div>
      <div className="relative mx-auto grid max-w-[1280px] items-center gap-12 px-5 pt-10 pb-16 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-6 lg:pt-16 lg:pb-24">
        <div className="relative z-10">
          <h1 id="hero-title" className="text-[2.9rem] leading-[1.02] font-semibold sm:text-[4rem] lg:text-[4.9rem]">
            {reduced ? (
              "Sealed bids set the rate on treasury loans."
            ) : (
              <TextEffect per="word" preset="fade-in-blur" speedSegment={0.5} segmentTransition={{ duration: 0.5 }}>
                Sealed bids set the rate on treasury loans.
              </TextEffect>
            )}
          </h1>
          <p className="mt-7 max-w-[32rem] text-lead text-paper/90">Treasuries borrow ADA from lenders who bid sealed rates. Everyone who wins lends at the same rate.</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link to="/auctions" className={CTA}>
              Browse auctions
            </Link>
            <Link to="/borrow" className={GHOST}>
              Borrow
            </Link>
          </div>
          <ul className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-2 text-caption text-guilloche-light">
            {["Live on Cardano preprod", "Built on ContractsLibrary", "CIP-113 bonds"].map((t, i) => (
              <li key={t} className="flex items-center gap-5 max-sm:gap-0">
                {i > 0 && <span aria-hidden="true" className="hidden h-3.5 w-px bg-guilloche sm:block" />}
                {t}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative lg:-mr-[max(2rem,calc((100vw-1280px)/2+2rem))] lg:pb-6">
          <div aria-hidden="true" className="absolute inset-0 hidden translate-x-6 -translate-y-5 rounded-[10px] border border-paper/10 bg-paper/[0.035] lg:block" />
          <div aria-hidden="true" className="absolute inset-0 hidden translate-x-3 -translate-y-2.5 rounded-[10px] border border-paper/10 bg-paper/[0.05] lg:block" />
          <div className="relative overflow-hidden rounded-[10px] border border-paper/20 bg-[#10223a] shadow-[0_50px_90px_-30px_rgba(0,0,0,0.75)] lg:pr-8">
            <HeroStage first={first} />
          </div>
        </div>
      </div>
    </section>
  );
}
