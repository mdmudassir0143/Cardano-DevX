import { GuillocheRule } from "./Band";
import { animate, stagger } from "animejs";
import { useEffect, useRef } from "react";
const STEPS = [
  { title: "Request", body: "A treasury sets the loan size, the highest rate it will pay and its collateral." },
  { title: "Sealed bids", body: "Lenders commit a hidden rate and lock their funds." },
  { title: "Reveal", body: "After the deadline each lender opens their bid. A bid that is never opened is refunded." },
  { title: "Clearing", body: "The lowest rate that fills the loan becomes the rate for every winning lot." },
  { title: "Funding", body: "Winners fund the loan and each receives a bond certificate." },
  { title: "Coupons", body: "The treasury repays on schedule. Certificate holders claim each coupon." },
];

export function Lifecycle() {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const ol = list.current;
    if (!ol || typeof IntersectionObserver === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const items = ol.querySelectorAll("li");
    items.forEach((li) => ((li as HTMLElement).style.opacity = "0"));
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      animate(items, { opacity: [0, 1], y: [28, 0], duration: 700, ease: "out(3)", delay: stagger(110) });
    }, { threshold: 0.2 });
    io.observe(ol);
    return () => io.disconnect();
  }, []);
  return (
    <section aria-labelledby="life-title" className="bg-paper text-ink">
      <GuillocheRule />
      <div className="mx-auto max-w-[1280px] px-5 py-16 sm:px-8 sm:py-20">
      <h2 id="life-title" className="font-semibold text-h1 sm:text-display">
        How a loan runs
      </h2>
      <ol ref={list} className="mt-8 grid gap-8 sm:grid-cols-2 lg:grid-cols-6 lg:gap-0">
        {STEPS.map((s, i) => (
          <li key={s.title} className="relative lg:pr-6">
            <div className="flex items-center gap-3">
              <span className="num flex size-9 shrink-0 items-center justify-center rounded-full border border-ink bg-paper font-display text-lead" aria-hidden="true">
                {i + 1}
              </span>
              {i < STEPS.length - 1 && <span className="hidden h-px flex-1 bg-guilloche lg:block" aria-hidden="true" />}
            </div>
            <h3 className="mt-4 text-body font-medium">
              <span className="sr-only">Step {i + 1}: </span>
              {s.title}
            </h3>
            <p className="mt-1 max-w-[30ch] text-caption text-ink">{s.body}</p>
          </li>
        ))}
      </ol>
      </div>
    </section>
  );
}
