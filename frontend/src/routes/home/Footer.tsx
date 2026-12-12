import { GuillocheRule, LINK_INK } from "./Band";

const REPO = "https://github.com/mdmudassir0143/Cardano-DevX";
const LINKS = [
  ["GitHub", REPO],
  ["Protocol spec", `${REPO}/blob/main/spec/gilt.md`],
  ["Preprod deployment", `${REPO}/blob/main/deploy/preprod.json`],
  ["Cardano DevX Hackathon", "https://alwaystrue.io/hackathon"],
];

export function Footer() {
  return (
    <footer className="on-ink bg-ink text-paper">
      <GuillocheRule />
      <div className="mx-auto grid max-w-[1280px] gap-10 px-5 py-14 sm:px-8 md:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <p className="font-display text-h1 leading-none">Gilt</p>
          <p className="mt-4 max-w-[44ch] text-guilloche-light">Sealed-bid auctions for treasury loans on Cardano.</p>
          <p className="mt-8 text-guilloche-light">Built by Bright Shadow, Mohammad Mudassir</p>
        </div>
        <div className="md:text-right">
          <nav aria-label="Project">
            <ul className="space-y-2">
              {LINKS.map(([l, h]) => (
                <li key={l}>
                  <a href={h} target="_blank" rel="noopener noreferrer" className={LINK_INK}>
                    {l}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <p className="mt-6 inline-flex items-center gap-2 rounded-control border border-guilloche px-3 py-1.5 text-caption">
            <span aria-hidden="true" className="size-2 rounded-full bg-verdigris-light" />
            Network: Preprod
          </p>
        </div>
      </div>
    </footer>
  );
}
