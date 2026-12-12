import { SlidingNumber } from "@/components/ui/sliding-number";
import { shortHash } from "../../lib/format";
import { STAGE_ANNOUNCE, STAGES, type Stage } from "./stage";

function parts(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}

/** Time left on chain time. The digits slide; screen readers get the sentence once a minute. */
export function Countdown({ ms }: { ms: number }) {
  const t = parts(ms);
  const words = `${t.d} days ${t.h} hours ${t.m} minutes`;
  const unit = (v: number, label: string, pad = true) => (
    <span className="inline-flex items-baseline gap-0.5">
      <SlidingNumber value={v} padStart={pad} />
      <span className="text-caption text-guilloche-light">{label}</span>
    </span>
  );
  return (
    <span className="font-figure inline-flex items-baseline gap-2 text-h3" data-testid="countdown">
      <span className="sr-only">{words} left</span>
      <span aria-hidden className="inline-flex items-baseline gap-2">
        {t.d > 0 && unit(t.d, "d", false)}
        {unit(t.h, "h")}
        {unit(t.m, "m")}
        {t.d === 0 && unit(t.s, "s")}
      </span>
    </span>
  );
}

const TERMINAL: Partial<Record<Stage, string>> = { failed: "Failed to fill", cancelled: "Cancelled" };

export function PhaseHeader({ name, loanId, stage, deadline, now }: { name: string; loanId: string; stage: Stage; deadline: { at: number; what: string } | null; now: number }) {
  const current = STAGES.findIndex((s) => s.id === stage);
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 border-b border-guilloche pb-4">
      <div className="min-w-0">
        <h1 className="text-h2">{name}</h1>
        <p className="text-caption text-guilloche-light">Auction {shortHash(loanId)}</p>
      </div>
      <nav aria-label="Auction phase">
        <ol className="flex items-center gap-1">
          {STAGES.map((s, i) => {
            const done = current > i;
            const here = current === i;
            return (
              <li key={s.id} aria-current={here ? "step" : undefined} className="flex items-center gap-1">
                <span
                  className={`rounded-control px-2 py-1 text-caption ${here ? "bg-paper font-medium text-ink" : done ? "text-verdigris-light" : "text-guilloche-light"}`}
                  style={{ transitionDuration: "var(--dur-panel)" }}
                >
                  <span className="num">{i + 1}</span> {s.label}
                  {done && <span className="sr-only"> (done)</span>}
                </span>
                {i < STAGES.length - 1 && <span aria-hidden className="h-px w-3 bg-guilloche" />}
              </li>
            );
          })}
        </ol>
        {TERMINAL[stage] && <p className="mt-2 text-caption text-paper">{TERMINAL[stage]}</p>}
      </nav>
      <div className="text-right">
        {deadline && now > 0 && deadline.at > now ? (
          <>
            <p className="text-caption text-guilloche-light">{deadline.what} in</p>
            <Countdown ms={deadline.at - now} />
          </>
        ) : (
          <p className="text-caption text-guilloche-light">{now === 0 ? "Reading chain time" : deadline ? `${deadline.what.replace(" closes", "")} window has ended` : "No deadline running"}</p>
        )}
      </div>
      <p role="status" aria-live="polite" className="sr-only" data-testid="phase-announce">
        {STAGE_ANNOUNCE[stage]}
      </p>
    </header>
  );
}
