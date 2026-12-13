// Loading states in the app's engraved-banknote style: a slowly turning
// guilloche rosette, a shimmering status line, and skeletons shaped like the
// content they stand in for. All motion stops under prefers-reduced-motion
// (see .gilt-spin / .gilt-sheen in index.css).

import { useMemo } from "react";
import { rosette } from "@/art/guilloche";
import { ShimmeringText } from "@/components/shimmering-text";
import { cn } from "@/lib/utils";

/** A small engraved rosette that turns while something loads. */
export function RosetteSpinner({ size = 64, className }: { size?: number; className?: string }) {
  const paths = useMemo(
    () => [
      ...rosette({ cx: 50, cy: 50, rOuter: 46, rInner: 20, lobes: 9, lines: 18 }),
      ...rosette({ cx: 50, cy: 50, rOuter: 22, rInner: 7, lobes: 6, lines: 10, phase: 0.3 }),
    ],
    [],
  );
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true" className={cn("gilt-spin shrink-0", className)}>
      <g fill="none" stroke="currentColor" strokeWidth={0.55} strokeOpacity={0.85}>
        {paths.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
      <circle cx={50} cy={50} r={3.2} fill="var(--gilt-a)" />
    </svg>
  );
}

/** A status line: rosette + shimmering label, announced to screen readers. */
export function LoadingLine({ label, className, size = 28 }: { label: string; className?: string; size?: number }) {
  return (
    <p role="status" aria-live="polite" className={cn("flex items-center gap-3 text-body", className)}>
      <RosetteSpinner size={size} className="text-guilloche" />
      <ShimmeringText text={label} />
    </p>
  );
}

/** One skeleton bar with a sweeping sheen. */
export function Bone({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("gilt-sheen block rounded-paper bg-current/10", className)} />;
}

/** Full-screen loader for app start (lazy chunks, the deployment file, the first chain read). */
export function AppLoader({ label = "Reading the chain" }: { label?: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-ink px-6 text-paper">
      <RosetteSpinner size={112} className="text-guilloche-light" />
      <div className="text-center">
        <p className="font-display text-h2 tracking-tight">Gilt</p>
        <p role="status" aria-live="polite" className="mt-2 text-body text-guilloche-light">
          <ShimmeringText text={label} />
        </p>
      </div>
      <p className="max-w-[36ch] text-center text-caption text-guilloche-light/80">Sealed-bid treasury loans on Cardano preprod.</p>
    </div>
  );
}

/** Skeleton rows shaped like the auctions table. */
export function TableSkeleton({ rows = 5, grid }: { rows?: number; grid: string }) {
  const widths = ["w-40", "w-28", "w-14", "w-20", "w-16", "w-24", "w-12"];
  return (
    <div aria-hidden="true" className="border-t border-guilloche text-ink">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn("grid min-h-[4.5rem] grid-cols-1 items-center gap-x-4 gap-y-2 border-b border-guilloche/50 py-3", grid)} style={{ animationDelay: `${i * 90}ms` }}>
          {widths.map((w, j) => (
            <Bone key={j} className={cn("h-3.5", w, j === 0 ? "h-4" : "hidden md:block", j === widths.length - 1 && "md:justify-self-end")} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Page skeleton for the auction and loan pages: title, phase strip, three panels. */
export function DetailSkeleton({ title, label }: { title: string; label: string }) {
  return (
    <section aria-busy="true">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-guilloche pb-5">
        <div>
          <h1 className="text-h2">{title}</h1>
          <Bone className="mt-2 h-3 w-36 text-paper" />
        </div>
        <div className="flex gap-2 text-paper">
          {[0, 1, 2, 3].map((i) => (
            <Bone key={i} className="h-6 w-20" />
          ))}
        </div>
      </div>
      <LoadingLine label={label} className="mt-5 text-guilloche-light" />
      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="paper-surface on-paper print-edge rounded-paper p-5 text-ink">
          <Bone className="h-6 w-32" />
          <div className="mt-5 space-y-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex justify-between gap-4">
                <Bone className="h-3.5 w-20" />
                <Bone className="h-3.5 w-24" />
              </div>
            ))}
          </div>
        </div>
        <div className="paper-surface on-paper print-edge flex flex-col items-center justify-center gap-4 rounded-paper p-6 text-ink">
          <Bone className="h-6 w-28 self-start" />
          <RosetteSpinner size={140} className="my-4 text-guilloche opacity-70" />
          <Bone className="h-10 w-40 self-start" />
          <Bone className="h-3.5 w-28 self-start" />
        </div>
        <div className="space-y-4 text-paper">
          <Bone className="h-6 w-28" />
          <Bone className="h-3.5 w-40" />
          <Bone className="mt-6 h-24 w-full" />
        </div>
      </div>
    </section>
  );
}
