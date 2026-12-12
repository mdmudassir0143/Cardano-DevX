import { Band } from "./Band";

const OPEN = [
  ["Front-running", "Everyone sees the bids as they arrive, so late bidders position just ahead of them."],
  ["Rate creep", "Lenders watch the book and nudge their rate up until the borrower pays more than the market needs."],
  ["Many rates", "Each fill lands at a different price, so the treasury cannot plan its coupons."],
];
const SEALED = [
  ["No peeking", "A bid is a hash on chain. Nobody, including the treasury, sees a rate before the deadline."],
  ["One clearing rate", "The lowest rate that fills the loan applies to every winning lot. Bidding low costs nothing."],
  ["Known cost", "The treasury knows its coupon the moment the auction clears."],
];

function Column({ title, tone, rows }: { title: string; tone: "open" | "sealed"; rows: string[][] }) {
  return (
    <div className={`lg:row-span-4 lg:grid lg:grid-rows-subgrid lg:gap-y-6 ${tone === "sealed" ? "lg:border-l lg:border-guilloche lg:pl-12" : "lg:pr-12"}`}>
      <h3 className="font-display text-h3">{title}</h3>
      <dl className="mt-6 grid gap-6 lg:row-span-3 lg:mt-0 lg:grid-rows-subgrid">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-4">
            <span aria-hidden="true" className={`mt-2 h-px w-6 shrink-0 ${tone === "sealed" ? "bg-verdigris" : "bg-ink/50"}`} />
            <div>
              <dt className="font-medium">{k}</dt>
              <dd className="mt-1 max-w-[42ch]">{v}</dd>
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function WhySealed() {
  return (
    <Band tone="paper" labelledBy="why-title" rule>
      <h2 id="why-title" className="max-w-[20ch] text-h1 font-semibold sm:text-display">
        Why sealed bids
      </h2>
      <p className="mt-4 max-w-[52ch] text-lead">An open order book tells every lender what the others did. A sealed auction removes that signal.</p>
      <div className="mt-12 grid items-stretch gap-12 lg:grid-cols-2 lg:grid-rows-[auto_repeat(3,1fr)] lg:gap-x-0 lg:gap-y-6">
        <Column title="Open order book" tone="open" rows={OPEN} />
        <Column title="Sealed bids on Gilt" tone="sealed" rows={SEALED} />
      </div>
    </Band>
  );
}
