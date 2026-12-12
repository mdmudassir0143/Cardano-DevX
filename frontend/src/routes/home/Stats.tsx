import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { formatRate } from "../../lib/format";
import { Area } from "@/components/charts/area";
import { AreaChart } from "@/components/charts/area-chart";
import { Grid } from "@/components/charts/grid";
import { XAxis } from "@/components/charts/x-axis";
import { YAxis } from "@/components/charts/y-axis";
import { Band } from "./Band";
import type { HomeLoan } from "./model";

export interface Totals {
  auctions: number;
  adaLent: number;
  avgRateBps: number;
  lots: number;
}

/** Figures over the loans on the page: every auction, and the cleared ones for the rest. */
export function totals(loans: HomeLoan[]): Totals {
  let adaLent = 0;
  let lots = 0;
  let rate = 0;
  let cleared = 0;
  for (const l of loans) {
    const p = l.auction.datum.phase;
    if (p.kind !== "Settled") continue;
    cleared += 1;
    lots += p.accepted;
    rate += p.rateBps;
    adaLent += Number((l.auction.datum.terms.lot * BigInt(p.accepted)) / 1_000_000n);
  }
  return { auctions: loans.length, adaLent, avgRateBps: cleared ? Math.round(rate / cleared) : 0, lots };
}

function useSeen() {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setSeen(true), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

/** Clearing rate of each cleared auction, oldest first. */
export function rateSeries(loans: HomeLoan[]): { date: Date; rate: number }[] {
  return loans
    .flatMap((l) => {
      const p = l.auction.datum.phase;
      return p.kind === "Settled" ? [{ date: new Date(p.loanStart), rate: p.rateBps / 100 }] : [];
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function Stats({ loans }: { loans: HomeLoan[] }) {
  const t = totals(loans);
  const series = rateSeries(loans);
  const reduced = useReducedMotion();
  const [ref, seen] = useSeen();
  const on = seen || !!reduced;
  const items: { label: string; value: number; format?: (n: number) => string }[] = [
    { label: "Auctions run", value: t.auctions },
    { label: "ADA lent", value: t.adaLent, format: (n) => `₳ ${n.toLocaleString("en-US")}` },
    { label: "Average clearing rate", value: t.avgRateBps, format: formatRate },
    { label: "Lots funded", value: t.lots },
  ];
  return (
    <Band tone="ink" labelledBy="stats-title" rule>
      <h2 id="stats-title" className="sr-only">
        Gilt in numbers
      </h2>
      <div ref={ref}>
        <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2 gap-y-10 lg:grid-cols-4 lg:gap-0">
          {items.map((s, i) => (
            <div key={s.label} className={`lg:px-8 ${i > 0 ? "lg:border-l lg:border-guilloche/60" : "lg:pl-0"}`}>
              <dd className="order-1 font-display text-h1 leading-none font-semibold whitespace-nowrap sm:text-[2.75rem] lg:text-[2.9rem] xl:text-[3.1rem]">
                {on ? <AnimatedNumber value={s.value} format={s.format} springOptions={{ stiffness: 70, damping: 22 }} /> : <span className="tabular-nums">{s.format ? s.format(0) : "0"}</span>}
              </dd>
              <dt className="mt-3 text-body text-guilloche-light">{s.label}</dt>
            </div>
          ))}
        </dl>
        {series.length > 1 && (
          <figure className="mt-14" style={{ "--chart-grid": "rgba(157,184,177,0.22)", "--chart-label": "#9DB8B1", "--chart-foreground-muted": "#9DB8B1" } as React.CSSProperties}>
            <figcaption className="mb-2 text-body text-guilloche-light">Clearing rate by auction, in percent</figcaption>
            <AreaChart data={series} aspectRatio="4 / 1" margin={{ top: 16, right: 24, bottom: 44, left: 44 }} className="min-h-[200px]">
              <Grid horizontal numTicksRows={3} />
              <Area dataKey="rate" fill="#B8913A" stroke="#E3C878" fillOpacity={0.35} />
              <YAxis numTicks={3} formatValue={(v) => `${v}%`} />
              <XAxis />
            </AreaChart>
          </figure>
        )}
        <p className="mt-10 max-w-[60ch] text-caption text-guilloche-light">Totals from the example auctions on this page. The app reads the same figures from Preprod.</p>
      </div>
    </Band>
  );
}
