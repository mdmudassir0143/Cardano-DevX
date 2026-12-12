import { curveStepAfter } from "d3-shape";
import { ComposedChart } from "@/components/charts/composed-chart";
import { Grid } from "@/components/charts/grid";
import { Line } from "@/components/charts/line";
import { ReferenceArea } from "@/components/charts/reference-area";
import { SeriesBar } from "@/components/charts/series-bar";
import { XAxis } from "@/components/charts/x-axis";
import { YAxis } from "@/components/charts/y-axis";
import { formatAda } from "../../lib/format";
import { HATCH, HatchDefs } from "./Hatch";
import { type LoanModel, paidVsDueRows } from "./model";

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * Bklit composed chart: hatched bars for what has been paid against each step,
 * an ink step line for the cumulative amount due on the funded lots, and the
 * grace window after each due date shaded. A table carries the same numbers.
 */
export function PaidVsDue({ m, now }: { m: LoanModel; now: number }) {
  const rows = paidVsDueRows(m, now);
  const data = [{ date: new Date(m.loanStart), paid: 0, due: 0 }, ...rows.map((r) => ({ date: new Date(r.date), paid: r.paid, due: r.due }))];
  // The last step carries the principal and dwarfs the coupons; clip the scale so paid bars stay readable.
  const steady = rows.length > 1 ? rows[rows.length - 2]!.due : rows[0]!.due;
  const peak = Math.max(steady, ...rows.map((r) => r.paid));
  const clipped = rows[rows.length - 1]!.due > peak * 3;
  const lateGrace = rows.filter((r) => r.grace);
  return (
    <section aria-labelledby="paid-due-title" className="h-full paper-surface on-paper print-edge rounded-paper p-6">
      <HatchDefs />
      <h2 id="paid-due-title" className="text-h3">
        Paid against due
      </h2>
      <p className="mt-1 text-caption text-guilloche-text">
        Due counts the {m.funded} funded {m.funded === 1 ? "lot" : "lots"}{m.funded !== m.accepted ? `, not the ${m.accepted} the auction accepted` : ""}.{clipped ? ` The scale stops before the final step, where the ${formatAda(m.principal)} principal falls due.` : ""} The shaded band after each date is its grace period.
      </p>
      <div className="mt-4 h-64 sm:h-72" role="img" aria-label={`Paid against due: ${formatAda(m.paid)} paid of ${formatAda(m.totalDue)} due over ${m.periods} steps`} data-testid="paid-due-chart">
        <ComposedChart data={data} aspectRatio="" className="h-full" {...(clipped ? { yScaleDomainMax: peak } : {})} margin={{ top: 12, right: 12, bottom: 28, left: 56 }} barEdgeInset barSize={16}>
          <Grid horizontal />
          {rows.map((r) => (
            <ReferenceArea key={r.step} x1={new Date(r.date)} x2={new Date(r.graceEnd)} fill={r.grace ? "#7A2430" : "#5F7F78"} fillOpacity={r.grace ? 0.18 : 0.14} fadeEdges={false} />
          ))}
          <SeriesBar dataKey="paid" fill={HATCH.gilt} />
          <Line dataKey="due" stroke="#14263A" strokeWidth={2} curve={curveStepAfter} fadeEdges={false} />
          <XAxis numTicks={4} />
          <YAxis formatValue={(v) => `₳ ${v >= 1000 ? `${Number((v / 1000).toFixed(1))}k` : v}`} />
        </ComposedChart>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-caption text-guilloche-text">
        <li className="flex items-center gap-2">
          <svg aria-hidden width="18" height="12" className="shrink-0 border border-guilloche">
            <rect width="18" height="12" fill={HATCH.gilt} />
          </svg>
          Paid
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="inline-block h-0.5 w-[18px] bg-ink" />
          Due, cumulative
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="inline-block h-3 w-[18px] bg-guilloche/30" />
          Grace period
        </li>
        {lateGrace.length > 0 && (
          <li className="flex items-center gap-2 text-oxblood">
            <span aria-hidden className="inline-block h-3 w-[18px] bg-oxblood/30" />
            Underpaid
          </li>
        )}
      </ul>
      <table className="font-condensed num mt-4 w-full text-body">
        <caption className="sr-only">Due and paid at each step</caption>
        <thead>
          <tr className="text-left text-guilloche-text">
            <th scope="col" className="pr-3 font-normal">Step</th>
            <th scope="col" className="pr-3 font-normal">Due by</th>
            <th scope="col" className="pl-3 text-right font-normal">Due</th>
            <th scope="col" className="text-right font-normal">Paid toward it</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.step} className="border-t border-guilloche/40">
              <td className="py-1">{r.step}</td>
              <td>{dateFmt.format(new Date(r.date))}</td>
              <td className="text-right" data-testid={`due-${r.step}`}>{formatAda(r.dueLovelace)}</td>
              <td className={`text-right ${r.grace ? "text-oxblood" : ""}`} data-testid={`paid-${r.step}`}>
                {formatAda(r.paidLovelace)}
                {r.grace && <span className="sr-only"> (in grace, underpaid)</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
