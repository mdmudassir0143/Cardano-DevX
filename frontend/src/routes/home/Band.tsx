import { animate, stagger, svg, utils } from "animejs";
import { useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef } from "react";
import { InView } from "@/components/ui/in-view";

const W = 2400;
const wave = (phase: number) => {
  let d = `M0 6`;
  for (let x = 0; x < W; x += 48) d += ` C${x + 12} ${phase ? 14 : -2} ${x + 12} ${phase ? 14 : -2} ${x + 24} 6 S${x + 36} ${phase ? -2 : 14} ${x + 48} 6`;
  return d;
};
const WAVES = [wave(0), wave(1)];

function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A fine guilloche border: two interlaced sine strands that draw in, staggered, when scrolled to. */
export function GuillocheRule({ className = "" }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el || reducedMotion() || typeof IntersectionObserver === "undefined") return;
    const drawables = svg.createDrawable(el.querySelectorAll("path"));
    utils.set(drawables, { draw: "0 0" });
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      animate(drawables, { draw: "0 1", duration: 1600, ease: "inOut(2)", delay: stagger(260) });
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={host} aria-hidden="true" className={`relative h-3 w-full overflow-hidden ${className}`}>
      <svg focusable="false" width={W} height="12" viewBox={`0 0 ${W} 12`} className="absolute top-0 left-1/2 max-w-none -translate-x-1/2">
        {WAVES.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="#5F7F78" strokeWidth="1" opacity={i ? 0.75 : 1} />
        ))}
      </svg>
    </div>
  );
}

/** Fades and lifts its content once when scrolled into view (Motion Primitives InView). */
export function Reveal({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  if (reduced) return <>{children}</>;
  return (
    <InView
      once
      viewOptions={{ margin: "0px 0px -12% 0px" }}
      variants={{ hidden: { opacity: 0, y: 18 }, visible: { opacity: 1, y: 0 } }}
      transition={{ duration: 0.6, ease: [0.23, 1, 0.32, 1] }}
    >
      {children}
    </InView>
  );
}

interface BandProps {
  tone: "paper" | "ink";
  labelledBy: string;
  children: ReactNode;
  className?: string;
  /** Draw the guilloche rule on the top edge. */
  rule?: boolean;
}

/** A full-bleed band. Ink bands carry paper text; the content column is 1280 px. */
export function Band({ tone, labelledBy, children, className = "", rule = false }: BandProps) {
  const ink = tone === "ink";
  return (
    <section aria-labelledby={labelledBy} className={`${ink ? "on-ink bg-ink text-paper" : "bg-paper text-ink"} ${className}`}>
      {rule && <GuillocheRule />}
      <div className="mx-auto max-w-[1280px] px-5 py-16 sm:px-8 sm:py-20"><Reveal>{children}</Reveal></div>
    </section>
  );
}

export const LINK_PAPER = "underline decoration-guilloche underline-offset-4 transition-colors duration-[120ms] hover:text-verdigris-text hover:decoration-verdigris-text active:opacity-70";
export const LINK_INK = "underline decoration-guilloche underline-offset-4 transition-colors duration-[120ms] hover:text-verdigris-light hover:decoration-verdigris-light active:opacity-70";
export const BTN = "inline-flex items-center rounded-control px-5 py-2.5 text-body font-medium transition-colors duration-[120ms] active:translate-y-px";
export const BTN_ON_PAPER = `${BTN} bg-ink text-paper hover:bg-[#24405c]`;
export const BTN_OUTLINE_PAPER = `${BTN} border border-ink text-ink hover:bg-ink/10`;
export const BTN_ON_INK = `${BTN} bg-paper text-ink hover:bg-white`;
export const BTN_OUTLINE_INK = `${BTN} border border-paper text-paper hover:bg-paper/10`;
