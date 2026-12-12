import { Bar } from "@/components/charts/bar";
import { BarChart } from "@/components/charts/bar-chart";
import { BarXAxis } from "@/components/charts/bar-x-axis";
import { Grid } from "@/components/charts/grid";
import { waterfallData } from "@/components/charts/waterfall";
import { formatAda, formatRate } from "../../lib/format";
import { HATCH, HatchDefs } from "./Hatch";
import type { LoanModel } from "./model";

const ada = (v: bigint) => Number(v / 1_000_000n) + Number(v % 1_000_000n) / 1_000_000;

/** Bklit waterfall: principal and coupons build the total owed; what is paid comes off it; the remainder is left. */
export function Breakdown({ m }: { m: LoanModel }) {
  const remaining = m.totalDue > m.paid ? m.totalDue - m.paid : 0n;
  const rows = [
    { name: "Principal", value: ada(m.principal) },
    { name: "Coupons", value: ada(m.coupons) },
    { name: "Due", value: ada(m.totalDue), total: true },
    { name: "Paid", value: -ada(m.paid > m.totalDue ? m.totalDue : m.paid) },
    { name: "Left", value: ada(remaining), total: true },
  ];
  const data = waterfallData(rows, { colors: { increase: HATCH.ink, decrease: HATCH.gilt, total: HATCH.green } });
  return (
    <section aria-labelledby="breakdown-title" className="h-full paper-surface on-paper print-edge rounded-paper p-6">
      <HatchDefs />
      <h2 id="breakdown-title" className="text-h3">
        Repayment breakdown
      </h2>
      <div className="mt-4 h-60" role="img" aria-label={`Repayment breakdown: principal ${formatAda(m.principal)}, coupons ${formatAda(m.coupons)}, paid ${formatAda(m.paid)}, left ${formatAda(remaining)}`} data-testid="breakdown-chart">
        <BarChart data={data} xDataKey="name" aspectRatio="" className="h-full" margin={{ top: 12, right: 12, bottom: 28, left: 12 }} barGap={0.3}>
          <Grid horizontal />
          <Bar dataKey="waterfallEnd" baseKey="waterfallStart" colorKey="waterfallColor" lineCap={2} />
          <BarXAxis />
        </BarChart>
      </div>
      <dl className="font-condensed num mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-body">
        <dt className="text-guilloche-text">Principal ({m.funded} funded lots)</dt>
        <dd className="text-right whitespace-nowrap">{formatAda(m.principal)}</dd>
        <dt className="text-guilloche-text">Coupons ({m.periods} at {formatRate(m.rateBps)} a year)</dt>
        <dd className="text-right whitespace-nowrap">{formatAda(m.coupons)}</dd>
        <dt className="text-guilloche-text">Paid</dt>
        <dd className="text-right whitespace-nowrap">{formatAda(m.paid)}</dd>
        <dt className="text-guilloche-text">Left to pay</dt>
        <dd className="text-right whitespace-nowrap">{formatAda(remaining)}</dd>
      </dl>
      <p className="mt-3 text-caption text-guilloche-text">The {formatAda(m.fee)} protocol fee was withheld from the principal when the lots were funded, so it is not part of what is repaid.</p>
    </section>
  );
}
