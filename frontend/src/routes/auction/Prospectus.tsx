import { coupon, due, type AuctionDatum } from "gilt-off-chain/browser";
import { useId, useState } from "react";
import { Gauge } from "@/components/charts/gauge";
import { formatAda, formatAdaShort, formatRate, shortHash } from "../../lib/format";

const DAY = 86_400_000;

/** Bklit gauge of collateral value over principal; full scale is 300%. The ratio comes from the price the reader types. */
export function CollateralGauge({ ratio }: { ratio: number }) {
  const pct = Math.round(ratio * 100);
  return (
    <div role="img" aria-label={`Collateral ratio ${pct}% at your price`} className="mx-auto w-44">
      <Gauge
        value={Math.min(100, (ratio / 3) * 100)}
        centerValue={pct}
        suffix="%"
        arcStyle="solid"
        arcThickness={0.06}
        width={176}
        height={110}
        activeFill={ratio < 1.5 ? "#7A2430" : "#2F7D63"}
        inactiveFill="#5F7F78"
        inactiveFillOpacity={0.3}
      />
    </div>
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
    <section aria-labelledby={`${id}-t`} className="h-full paper-surface on-paper rounded-paper border-r-4 border-double border-guilloche p-5">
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
        placeholder="For example 0.25"
        className="num mt-1 w-full rounded-control border border-guilloche bg-paper px-3 py-2 placeholder:text-guilloche-text/70"
      />
      {ratio === null ? <p className="mt-2 text-body">Enter a price to see how many times the collateral covers the principal.</p> : <CollateralGauge ratio={ratio} />}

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
              <td className="py-1 text-right">{formatAdaShort(due(k, t.periods, lots, c, t.lot))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
