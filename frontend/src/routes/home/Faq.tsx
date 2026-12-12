import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Band } from "./Band";

const QA = [
  ["What if a lender never reveals?", "Their bid is not counted and their locked funds are refunded after the reveal deadline. If too few bids are revealed to fill the minimum, the auction fails and collateral returns to the treasury."],
  ["What if the treasury misses a payment?", "After the grace period anyone can trigger default. The collateral is split across the certificate holders in proportion to their lots."],
  ["Can a bid be seen early?", "No. A bid on chain is a hash of the rate and a secret salt. The rate appears only when its lender reveals it, after bidding has closed."],
  ["What is the collateral?", "A token the treasury locks in a script before bids open. Its value must cover the loan by the ratio the treasury sets, and the auction page shows the current ratio."],
  ["Do I need a wallet to look around?", "No. Every auction is readable without connecting. A CIP-30 wallet is needed to bid, borrow or claim."],
];

export function Faq() {
  return (
    <Band tone="paper" labelledBy="faq-title" rule>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-20">
        <h2 id="faq-title" className="text-h1 font-semibold sm:text-display">
          Questions
        </h2>
        <Accordion className="border-t border-ink" expandedValue={undefined} transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}>
          {QA.map(([q, a]) => (
            <AccordionItem key={q} value={q} className="border-b border-guilloche">
              <AccordionTrigger className="flex w-full items-center justify-between gap-6 py-5 text-left font-display text-h3 transition-colors duration-[120ms] hover:text-verdigris-text active:opacity-70">
                {q}
                <span aria-hidden="true" className="relative size-4 shrink-0">
                  <span className="absolute top-1/2 left-0 h-px w-full bg-current" />
                  <span className="absolute top-0 left-1/2 h-full w-px bg-current transition-transform duration-[240ms] group-data-[expanded]:scale-y-0" />
                </span>
              </AccordionTrigger>
              <AccordionContent>
                <p className="max-w-[62ch] pb-6">{a}</p>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </Band>
  );
}
