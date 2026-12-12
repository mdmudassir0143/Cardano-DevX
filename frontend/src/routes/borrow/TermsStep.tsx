import { FloatingInput } from "@/components/watermelon/floating-input";
import { formatAda, formatRate } from "../../lib/format";
import { bound, type Bounds, type Draft, type Errors, maxRateBps, scaled } from "./terms";

type Set = (k: keyof Draft, v: string) => void;

export function TermsStep({ draft, errors, bounds, set }: { draft: Draft; errors: Errors; bounds: Bounds; set: Set }) {
  const lot = scaled(draft.lotAda, 6);
  const target = /^\d+$/.test(draft.targetLots) ? BigInt(draft.targetLots) : null;
  const rate = maxRateBps(draft);
  const f = (k: keyof Draft, label: string, extra: { hint?: string; unit?: string; inputMode?: "numeric" | "decimal" | "text" } = {}) => (
    <FloatingInput label={label} value={draft[k]} onValueChange={(v) => set(k, v)} error={errors[k]} inputMode={extra.inputMode ?? "decimal"} autoComplete="off" {...(extra.hint ? { hint: extra.hint } : {})} {...(extra.unit ? { unit: extra.unit } : {})} />
  );
  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section aria-labelledby="loan-terms" className="flex flex-col gap-5">
        <h3 id="loan-terms" className="text-lead">
          The loan
        </h3>
        <FloatingInput label="Name shown to bidders" value={draft.name} onValueChange={(v) => set("name", v)} error={errors.name} hint="Optional. Written to the auction as a public message." autoComplete="off" />
        {f("lotAda", "Lot size", { unit: "₳", hint: "One bidder funds one or more lots of this size." })}
        <div className="grid grid-cols-2 gap-4">
          {f("targetLots", "Target lots", { inputMode: "numeric" })}
          {f("minFillLots", "Minimum fill", { inputMode: "numeric", hint: "Lots needed for the auction to clear." })}
        </div>
        {f("maxRatePct", "Maximum rate", { unit: "% a year", hint: bound.rate(bounds) })}
        <p className="border-t border-guilloche/60 pt-3 text-body">
          {lot && target && rate !== null ? (
            <>
              You borrow up to <span className="num font-display text-lead">{formatAda(lot * target)}</span> at no more than <span className="num font-display text-lead">{formatRate(rate)}</span> a year.
            </>
          ) : (
            "Fix the highlighted fields to see the size of the loan."
          )}
        </p>
      </section>

      <section aria-labelledby="loan-timing" className="flex flex-col gap-5 lg:border-l lg:border-guilloche/60 lg:pl-10">
        <h3 id="loan-timing" className="text-lead">
          The timing
        </h3>
        <div className="grid grid-cols-2 gap-4">
          {f("periods", "Number of periods", { inputMode: "numeric" })}
          {f("intervalDays", "Days per period", { inputMode: "numeric" })}
        </div>
        {f("graceDays", "Grace period", { unit: "days", hint: bound.grace(bounds) })}
        <div className="grid gap-5 sm:grid-cols-3 lg:grid-cols-1">
          {f("commitHours", "Commit window", { unit: "hours", hint: bound.commit(bounds) })}
          {f("revealHours", "Reveal window", { unit: "hours", hint: bound.reveal(bounds) })}
          {f("fundingHours", "Funding window", { unit: "hours", hint: bound.funding(bounds) })}
        </div>
        <p className="text-caption text-guilloche-text">Bidders commit sealed rates, then reveal them, then winners fund. Repayment runs in equal periods from the funding date.</p>
      </section>
    </div>
  );
}
