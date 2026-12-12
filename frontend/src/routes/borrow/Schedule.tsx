import { coupon, due } from "gilt-off-chain/browser";
import { useMemo } from "react";
import { GanttAxis, GanttBars, GanttChart, GanttGrid, GanttLabels, GanttTooltip, type GanttConfig } from "@/components/charts/gantt";
import { formatAdaShort } from "../../lib/format";
import type { TermsNumbers } from "./terms";

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// Kinds map onto the palette: the auction windows in ink and verdigris, each repayment
// period in hatched guilloche, the grace days in plain guilloche.
const CONFIG: GanttConfig = {
  commit: { label: "Commit", color: "#14263A" },
  reveal: { label: "Reveal", color: "#5F7F78" },
  funding: { label: "Funding", color: "#2F7D63" },
  period: { label: "Repayment period", color: "#14263A", pattern: "diagonal-up", patternColor: "#ECEFE8", opacity: 0.9 },
  grace: { label: "Grace", color: "#5F7F78", opacity: 0.45 },
};

/** The repayment table and the Gantt of coupon dates, both from the same terms. */
export function Schedule({ n, now }: { n: TermsNumbers; now: number }) {
  const c = useMemo(() => coupon(n.lot, n.maxRateBps, BigInt(n.intervalMs)), [n.lot, n.maxRateBps, n.intervalMs]);
  const commitEnd = now + n.commitMs;
  const revealEnd = commitEnd + n.revealMs;
  const start = revealEnd + n.fundingMs;
  const totalDays = (start - now + n.periods * n.intervalMs + n.graceMs) / 86_400_000;
  const scale = totalDays > 110 ? "year" : "quarter";
  const rows = Array.from({ length: n.periods }, (_, i) => i + 1);

  const tasks = useMemo(() => {
    const d = (ms: number) => new Date(ms);
    const auction = [
      { id: "auction", name: "Auction", segments: [
        { kind: "commit", start: d(now), end: d(commitEnd) },
        { kind: "reveal", start: d(commitEnd), end: d(revealEnd) },
        { kind: "funding", start: d(revealEnd), end: d(start) },
      ] },
    ];
    const periods = rows.map((k) => ({
      id: `p${k}`,
      name: `Coupon ${k}`,
      segments: [
        { kind: "period", start: d(start + (k - 1) * n.intervalMs), end: d(start + k * n.intervalMs) },
        { kind: "grace", start: d(start + k * n.intervalMs), end: d(start + k * n.intervalMs + n.graceMs) },
      ],
    }));
    return [...auction, ...periods];
  }, [now, commitEnd, revealEnd, start, rows.length, n.intervalMs, n.graceMs, n.periods]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <div>
        <p className="text-caption text-guilloche-text">
          At the maximum rate with every lot funded. The cleared rate can only be lower. Dates assume funding ends {dateFmt.format(new Date(start))}.
        </p>
        <table className="font-condensed num mt-2 w-full text-body">
          <caption className="sr-only">Cumulative amount due after each period</caption>
          <thead>
            <tr className="text-left text-guilloche-text">
              <th scope="col" className="font-normal">Period</th>
              <th scope="col" className="font-normal">Due by</th>
              <th scope="col" className="text-right font-normal">Due in total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((k) => (
              <tr key={k} className="border-t border-guilloche/40">
                <th scope="row" className="py-1 text-left font-normal">
                  {k}
                  {k === n.periods ? " (with principal)" : ""}
                </th>
                <td className="py-1">{dateFmt.format(new Date(start + k * n.intervalMs))}</td>
                <td className="py-1 text-right">{formatAdaShort(due(k, n.periods, n.targetLots, c, n.lot))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="min-w-0" role="group" aria-label="Coupon dates on a timeline">
        <GanttChart data={tasks} config={CONFIG} today={now} scale={scale} scales={[scale]} pannable={false} selectable={false} rowHeight={34} barHeight={14} className="w-full">
          <GanttLabels title="" width={84} />
          <GanttAxis position="top" />
          <GanttGrid strokeDasharray="2 3" />
          <GanttBars radius={1} startLabel={false} track={false} />
          <GanttTooltip />
        </GanttChart>
      </div>
    </div>
  );
}
