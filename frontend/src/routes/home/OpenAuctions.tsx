import { Link } from "react-router-dom";
import { SlidingNumber } from "@/components/ui/sliding-number";
import { formatAdaShort, formatRate } from "../../lib/format";
import { type HomeLoan, openAuctions, revealedHistogram } from "./model";
import { Sparkline } from "./Sparkline";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MIN = 60_000;

/** Days, hours and minutes left, each digit sliding. */
export function Countdown({ ms }: { ms: number }) {
  const left = Math.max(0, ms);
  const parts: [number, string][] = [
    [Math.floor(left / DAY), "d"],
    [Math.floor((left % DAY) / HOUR), "h"],
    [Math.floor((left % HOUR) / MIN), "m"],
  ];
  const shown = parts.filter(([n], i) => n > 0 || i === 2 || parts.slice(0, i).some(([m]) => m > 0));
  return (
    <span className="num inline-flex gap-1.5" role="text" aria-label={shown.map(([n, u]) => `${n}${u}`).join(" ")}>
      {shown.map(([n, u]) => (
        <span key={u} className="inline-flex" aria-hidden="true">
          <SlidingNumber value={n} />
          {u}
        </span>
      ))}
    </span>
  );
}

const th = "py-2 pr-4 text-left text-caption font-normal text-ink";
const td = "py-3 pr-4 align-middle";

export function OpenAuctions({ loans, now }: { loans: HomeLoan[]; now: number }) {
  const rows = openAuctions(loans, now);
  return (
    <section aria-labelledby="open-title" className="bg-paper text-ink">
      <div className="mx-auto max-w-[1280px] px-5 py-16 sm:px-8 sm:py-20">
      <div className="flex items-end justify-between gap-4">
        <h2 id="open-title" className="text-h1 font-semibold sm:text-display">
          Open auctions
        </h2>
        <Link to="/auctions" className="text-body underline decoration-guilloche underline-offset-4">
          See all auctions
        </Link>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[720px] border-t border-guilloche font-condensed text-body">
          <caption className="sr-only">Auctions open for bids, with the clearing rate once known</caption>
          <thead>
            <tr className="border-b border-guilloche">
              <th scope="col" className={th}>Treasury</th>
              <th scope="col" className={th}>Size</th>
              <th scope="col" className={th}>Phase</th>
              <th scope="col" className={th}>Time left</th>
              <th scope="col" className={th}>Fill</th>
              <th scope="col" className={`${th} text-right`}>Clearing rate</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => {
              const d = l.auction.datum;
              const p = d.phase;
              const t = d.terms;
              const sealed = p.kind === "Bidding" || p.kind === "Revealing";
              const hist = p.kind === "Bidding" ? [] : revealedHistogram(l);
              const lots = hist.reduce((s, [, n]) => s + n, 0);
              const href = p.kind === "Settled" ? `/loan/${l.loanId}` : `/auction/${l.loanId}`;
              const name = l.display?.name ?? l.loanId.slice(0, 8);
              const phaseLabel = p.kind === "Bidding" ? "Taking sealed bids" : p.kind === "Revealing" ? "Revealing" : "Cleared";
              const left = p.kind === "Bidding" ? t.commitDeadline - now : p.kind === "Revealing" ? t.revealDeadline - now : null;
              return (
                <tr key={l.loanId} className="border-b border-guilloche/50">
                  <th scope="row" className={`${td} text-left font-medium`}>
                    <Link to={href} className="underline decoration-guilloche underline-offset-4">
                      {name}
                    </Link>
                  </th>
                  <td className={`${td} num`}>
                    {t.targetLots} lots of {formatAdaShort(t.lot)}
                  </td>
                  <td className={td}>{phaseLabel}</td>
                  <td className={td}>{left === null ? "Closed" : <Countdown ms={left} />}</td>
                  <td className={td}>
                    {p.kind === "Bidding" ? (
                      <span className="num text-ink">{l.bids.length} sealed bids</span>
                    ) : (
                      <span className="inline-flex items-center gap-3">
                        <Sparkline histogram={hist} target={t.targetLots} label={`${lots} of ${t.targetLots} lots revealed`} />
                        <span className="num text-ink">
                          {lots} of {t.targetLots}
                        </span>
                      </span>
                    )}
                  </td>
                  <td className={`${td} num text-right font-display text-lead`}>{sealed ? <span className="font-body text-body text-ink">Sealed</span> : p.kind === "Settled" ? formatRate(p.rateBps) : "None"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-[60ch] text-caption text-ink">Rates stay sealed until clearing. Only the number of bids shows while bidding is open.</p>
      </div>
    </section>
  );
}
