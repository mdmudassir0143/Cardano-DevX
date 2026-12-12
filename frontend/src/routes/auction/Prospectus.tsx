import { coupon, due, type AuctionDatum } from "gilt-off-chain/browser";
import { useId, useState } from "react";
import { formatAda, formatRate, shortHash } from "../../lib/format";

const DAY = 86_400_000;

/** A half-circle gauge of collateral value over principal. The ratio comes from the price the reader types. */
export function Gauge({ ratio, label }: { ratio: number | null; label: string }) {
  const R = 54;
  const arc = Math.PI * R;
  const f = ratio === null ? 0 : Math.min(ratio / 3, 1); // full scale at 300%
  return (
    <figure role="img" aria-label={label} className="flex flex-col items-center">
      <svg viewBox="0 0 140 80" width="160" aria-hidden>
        <path d="M16 70 A54 54 0 0 1 124 70" fill="none" stroke="#5F7F78" strokeOpacity="0.35" strokeWidth="10" />
        <path d="M16 70 A54 54 0 0 1 124 70" fill="none" stroke={ratio !== null && ratio < 1.5 ? "#7A2430" : "#2F7D63"} strokeWidth="10" strokeDasharray={`${arc * f} ${arc}`} />
        <text x="70" y="66" textAnchor="middle" className="font-figure" fontSize="20" fill="#14263A">
          {ratio === null ? "n/a" : `${Math.round(ratio * 100)}%`}
        </text>
      </svg>
    </figure>
  );
}

export function Prospectus({ datum, funded }: { datum: AuctionDatum; funded?: number }) {
  const t = datum.terms;
  const id = useId();
  const [price, setPrice] = useState("");
  const settled = datum.phase.kind === "Settled" ? datum.phase : null;
  const p = Number(price);
  const principalAda = Number(t.lot * BigInt(t.targetLots)) / 1e6;
  const ratio = price.trim() !== "" && Number.isFinite(p) && p > 0 ? (Number(t.collateral.quantity) * p) / principalAda : null;

  const rateBps = settled ? settled.rateBps : t.maxRateBps;
  const c = settled ? settled.coupon : coupon(t.lot, t.maxRateBps, BigInt(t.intervalMs));
  const lots = settled ? (funded ?? settled.accepted) : t.targetLots;

  return (
    <section aria-labelledby={`${id}-t`} className="paper-surface on-paper print-edge rounded-paper p-5">
      <h2 id={`${id}-t`} className="text-h3">
        Prospectus
      </h2>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body">
        {[
          ["Size", `${t.targetLots} × ${formatAda(t.lot)}`],
          ["Fills from", `${t.minFillLots} ${t.minFillLots === 1 ? "lot" : "lots"}`],
          ["Maximum rate", formatRate(t.maxRateBps)],
          ["Tick", formatRate(t.tickBps)],
          ["Periods", `${t.periods} of ${Math.round(t.intervalMs / DAY)} days`],
          ["Grace", `${Math.round(t.graceMs / DAY)} days`],
          ["Collateral", `${t.collateral.quantity.toLocaleString("en-US")} units of ${shortHash(t.collateral.policy)}`],
        ].map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-guilloche-text">{k}</dt>
            <dd className="num text-right">{v}</dd>
          </div>
        ))}
      </dl>

      <hr className="double-rule my-4" />

      <h3 className="text-lead">Collateral ratio</h3>
      <label htmlFor={`${id}-price`} className="mt-2 block text-caption text-guilloche-text">
        Price of one collateral unit, in ₳. You enter it; Gilt does not read a price feed.
      </label>
      <input
        id={`${id}-price`}
        inputMode="decimal"
        value={price}
        onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))}
        className="num mt-1 w-full rounded-control border border-guilloche bg-paper px-3 py-2"
      />
      <Gauge ratio={ratio} label={ratio === null ? "Collateral ratio: enter a price" : `Collateral ratio ${Math.round(ratio * 100)}% at your price`} />

      <hr className="double-rule my-4" />

      <h3 className="text-lead">Repayment schedule</h3>
      <p className="text-caption text-guilloche-text">
        {settled ? `At ${formatRate(rateBps)} on ${lots} funded ${lots === 1 ? "lot" : "lots"}.` : `At the ${formatRate(rateBps)} maximum with every lot funded. The cleared rate can only be lower.`}
      </p>
      <table className="font-condensed num mt-2 w-full text-body">
        <caption className="sr-only">Cumulative amount due after each period</caption>
        <thead>
          <tr className="text-left text-guilloche-text">
            <th scope="col" className="font-normal">Period</th>
            <th scope="col" className="text-right font-normal">Due in total</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: t.periods }, (_, i) => i + 1).map((k) => (
            <tr key={k} className="border-t border-guilloche/40">
              <th scope="row" className="py-1 text-left font-normal">
                {k}
                {k === t.periods ? " (with principal)" : ""}
              </th>
              <td className="py-1 text-right">{formatAda(due(k, t.periods, lots, c, t.lot))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
