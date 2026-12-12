import { Band, LINK_INK } from "./Band";

const RULES = [
  ["Escrowed collateral", "The collateral sits in a script from the first block of the auction. The treasury cannot spend it, and a failed auction returns it."],
  ["Coupons as bond certificates", "Each winning lot mints a CIP-113 bond certificate. The coupon is paid to whoever holds it, so certificates can change hands."],
  ["Default and pro-rata recovery", "If a payment is missed past the grace period, anyone can trigger default. The collateral is split across certificate holders in proportion to their lots."],
  ["Pause never blocks exits", "An operator pause stops new auctions. It cannot stop a lender from reclaiming a bid or the treasury from repaying."],
];

export function Enforced() {
  return (
    <Band tone="ink" labelledBy="enforced-title" rule>
      <div className="grid gap-12 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-20">
        <div>
          <h2 id="enforced-title" className="text-h1 font-semibold sm:text-display">
            Enforced on Cardano
          </h2>
          <p className="mt-4 max-w-[36ch] text-lead">No operator holds funds or decides outcomes. These rules are in the validators.</p>
          <p className="mt-6 max-w-[40ch]">
            Contracts build on{" "}
            <a href="https://github.com/mdmudassir0143/Cardano-DevX" className={LINK_INK} target="_blank" rel="noopener noreferrer">
              ContractsLibrary
            </a>
            . A treasury can also ask lenders for an optional Midnight eligibility proof, which shows a lender qualifies without revealing who they are.
          </p>
        </div>
        <dl className="grid auto-rows-fr border-t border-paper/70">
          {RULES.map(([k, v], i) => (
            <div key={k} className="grid gap-2 border-b border-guilloche/60 py-6 sm:grid-cols-[3rem_minmax(0,1fr)]">
              <span className="num font-display text-h3 leading-none" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <dt className="font-display text-h3">{k}</dt>
                <dd className="mt-2 max-w-[56ch]">{v}</dd>
              </div>
            </div>
          ))}
        </dl>
      </div>
    </Band>
  );
}
