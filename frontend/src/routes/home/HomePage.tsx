import { Link } from "react-router-dom";
import { CommandPalette } from "../../app/CommandPalette";
import { loans as fixtureLoans } from "../../fixtures/loans";
import { TIP_TIME } from "../../fixtures/phases";
import { Audience } from "./Audience";
import { Enforced } from "./Enforced";
import { Faq } from "./Faq";
import { Footer } from "./Footer";
import { Hero } from "./Hero";
import { Lifecycle } from "./Lifecycle";
import { type HomeLoan, heroLoan } from "./model";
import { OpenAuctions } from "./OpenAuctions";
import { Specimen } from "./Specimen";
import { Stats } from "./Stats";
import { Ticker } from "./Ticker";
import { WhySealed } from "./WhySealed";

const NAV = [
  { to: "/auctions", label: "Auctions" },
  { to: "/borrow", label: "Borrow" },
  { to: "/portfolio", label: "Portfolio" },
];

/**
 * The landing page reads example data: it must not load Mesh or any provider.
 * Wallet and live data start on the app routes.
 */
export default function HomePage({ loans = fixtureLoans, now = TIP_TIME }: { loans?: HomeLoan[]; now?: number }) {
  const hero = heroLoan(loans);
  const specimenLoan = loans.find((l) => l.auction.datum.phase.kind === "Settled");
  return (
    <div className="on-paper min-h-screen bg-paper text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-paper focus:p-2">
        Skip to content
      </a>
      <header className="on-ink border-b border-guilloche/40 bg-ink text-paper">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4 sm:px-8">
          <Link to="/" className="font-display text-h2 leading-none font-semibold" aria-label="Gilt home">
            Gilt
          </Link>
          <nav aria-label="Site" className="order-3 flex w-full gap-6 sm:order-none sm:w-auto">
            {NAV.map((n) => (
              <Link key={n.to} to={n.to} className="text-body underline-offset-4 hover:underline">
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="w-full max-w-[18rem] sm:w-72">
            <CommandPalette auctions={loans} />
          </div>
        </div>
      </header>
      <main id="main">
        <Hero loan={hero} example />
        <Ticker loans={loans} />
        <OpenAuctions loans={loans} now={now} />
        <Stats loans={loans} />
        <WhySealed />
        <Audience />
        <Specimen loan={specimenLoan} />
        <Lifecycle />
        <Enforced />
        <Faq />
      </main>
      <Footer />
    </div>
  );
}
