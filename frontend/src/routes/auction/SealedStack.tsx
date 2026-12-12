import { WaxSeal } from "../../art/WaxSeal";

/** A stack of sealed envelopes. It shows how many bids are in, and nothing else. */
export function SealedStack({ count }: { count: number }) {
  const shown = Math.min(count, 12);
  const W = 220;
  const H = 150;
  return (
    <figure className="flex flex-col items-center gap-3 py-6" data-testid="sealed-stack">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-80 max-w-full" aria-hidden>
        {Array.from({ length: shown }, (_, i) => {
          const x = 24 + (i % 4) * 10;
          const y = 96 - i * 6;
          return (
            <g key={i} transform={`translate(${x} ${y})`}>
              <rect width="150" height="44" rx="2" fill="#ECEFE8" stroke="#5F7F78" />
              <path d="M0 0 L75 26 L150 0" fill="none" stroke="#5F7F78" />
              {i === shown - 1 && <WaxSeal cx={75} cy={26} r={9} />}
            </g>
          );
        })}
      </svg>
      <figcaption className="font-figure text-h3">
        {count} sealed {count === 1 ? "bid" : "bids"}
      </figcaption>
      <p className="text-center text-caption text-guilloche-text">Rates stay hidden until the reveal phase opens.</p>
    </figure>
  );
}
