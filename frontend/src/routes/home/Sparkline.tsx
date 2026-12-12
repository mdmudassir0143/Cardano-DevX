import { line } from "d3-shape";

/** Cumulative lots by rate, as a small line: how far the book has filled. */
export function Sparkline({ histogram, target, label }: { histogram: [number, number][]; target: number; label: string }) {
  const W = 72;
  const H = 22;
  let sum = 0;
  const pts = histogram.map(([, n]) => (sum += n));
  const max = Math.max(target, sum, 1);
  const x = (i: number) => (histogram.length <= 1 ? W / 2 : 1 + (i * (W - 2)) / (histogram.length - 1));
  const y = (v: number) => H - 2 - (v / max) * (H - 4);
  const d = line<number>().x((_, i) => x(i)).y((v) => y(v))(pts);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="shrink-0">
      <line x1="0" x2={W} y1={y(target)} y2={y(target)} stroke="#5F7F78" strokeWidth="0.75" strokeDasharray="2 2" />
      {d && <path d={d} fill="none" stroke="#14263A" strokeWidth="1.4" />}
    </svg>
  );
}
