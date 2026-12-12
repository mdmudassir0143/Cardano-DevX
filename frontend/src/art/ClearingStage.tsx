import { clear, wins, type Clearing } from "gilt-off-chain/browser";
import { createScope, createTimeline, stagger, svg, utils } from "animejs";
import { RotateCcw } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import useMeasure from "react-use-measure";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { formatRate } from "@/lib/format";
import { rosette } from "./guilloche";
import { WaxSeal } from "./WaxSeal";

export interface ClearingInput {
  histogram: [number, number][];
  targetLots: number;
  minFillLots: number;
  clearing?: { rateBps: number; accepted: number; takeAtRate: number } | { fail: true };
}

interface Props {
  input: ClearingInput;
  play: "once" | "loop" | "static";
  label: string;
  onDone?: () => void;
}

const LABEL_W = 62;
const PAD_R = 16;
const ROW_H = 46;
const BAR_H = 22;
const GAP = 3;
const TOP = 30;

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

interface Lot {
  i: number;
  rate: number;
  x: number;
  y: number;
  won: boolean;
  dx: number;
  dy: number;
  rot: number;
}

type Phase = "sealed" | "revealing" | "sweeping" | "cleared" | "failed";

function normalise(input: ClearingInput, sorted: [number, number][]): Clearing {
  const c = input.clearing;
  if (c && "fail" in c) return { kind: "fail" };
  if (c) return { kind: "clear", ...c };
  return clear(sorted, input.targetLots, input.minFillLots);
}

export function ClearingStage({ input, play, label, onDone }: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [measureRef, bounds] = useMeasure();
  const W = Math.max(300, Math.round(bounds.width) || 640);
  const rootRef = useRef<HTMLElement | null>(null);
  const setRoot = useCallback(
    (el: HTMLElement | null) => {
      rootRef.current = el;
      measureRef(el);
    },
    [measureRef],
  );
  const [reduced] = useState(prefersReducedMotion);
  const animate = play !== "static" && !reduced;
  const [runKey, setRunKey] = useState(0);

  const sorted = useMemo(() => [...input.histogram].sort((a, b) => a[0] - b[0]), [input.histogram]);
  const result = useMemo(() => normalise(input, sorted), [input, sorted]);
  const total = sorted.reduce((s, [, n]) => s + n, 0);
  const failed = result.kind === "fail";

  const g = useMemo(() => {
    const rungs = [...sorted].reverse(); // highest rate on top, like an order book
    const maxCount = Math.max(1, ...sorted.map(([, n]) => n));
    const tagW = Math.min(150, W * 0.38);
    const unit = Math.max(8, Math.min(34, Math.floor((W - LABEL_W - 8 - tagW - 8) / maxCount) - GAP));
    const H = TOP + rungs.length * ROW_H + 14;
    const rungY = (k: number) => TOP + k * ROW_H + ROW_H - 8;
    const lots: Lot[] = [];
    const cols = Math.min(5, Math.max(1, total));
    const rows = Math.ceil(total / cols);
    const pcx = (LABEL_W + W - PAD_R) / 2;
    const pcy = H / 2;
    let i = 0;
    rungs.forEach(([rate, n], k) => {
      for (let seq = 0; seq < n; seq++, i++) {
        const x = LABEL_W + 8 + seq * (unit + GAP);
        const y = rungY(k) - 2 - BAR_H;
        const px = pcx + ((i % cols) - (cols - 1) / 2) * (unit + 10) + (((i * 37) % 7) - 3) * 1.2 - unit / 2;
        const py = pcy + (Math.floor(i / cols) - (rows - 1) / 2) * (BAR_H + 8) + (((i * 29) % 5) - 2) * 1.5 - BAR_H / 2;
        lots.push({ i, rate, x, y, won: wins(rate, seq, result), dx: px - x, dy: py - y, rot: (((i * 53) % 9) - 4) * 1.8 });
      }
    });
    const clearK = result.kind === "clear" ? rungs.findIndex(([r]) => r === result.rateBps) : -1;
    return { rungs, unit, H, rungY, lots, clearK };
  }, [sorted, W, total, result]);

  const field = useMemo(() => {
    const cx = (LABEL_W + W) / 2;
    const cy = g.H / 2;
    const R = Math.max(60, Math.min(W - LABEL_W, g.H) / 2 - 6);
    const ring = (f: number) => `M${cx - R * f} ${cy}a${R * f} ${R * f} 0 1 0 ${2 * R * f} 0a${R * f} ${R * f} 0 1 0 ${-2 * R * f} 0Z`;
    return [
      ...rosette({ cx, cy, rOuter: R, rInner: R * 0.42, lobes: 11, lines: R > 110 ? 40 : 22 }),
      ...rosette({ cx, cy, rOuter: R * 0.46, rInner: R * 0.14, lobes: 7, lines: R > 110 ? 22 : 12, phase: 0.3 }),
      ring(0.5),
      ring(0.74),
      ring(0.98),
      ...[[10, 10], [W - 10, 10], [10, g.H - 10], [W - 10, g.H - 10]].flatMap(([x, y]) => rosette({ cx: x, cy: y, rOuter: 9, rInner: 3, lobes: 6, lines: 8 })),
    ];
  }, [W, g.H]);

  const clearRate = result.kind === "clear" ? result.rateBps : 0;
  const accepted = result.kind === "clear" ? result.accepted : 0;
  const finalReadout = { phase: (failed ? "failed" : "cleared") as Phase, rate: clearRate, lots: accepted };
  const [live, setLive] = useState<{ phase: Phase; rate: number; lots: number }>(finalReadout);
  const view = animate ? live : finalReadout;

  useEffect(() => {
    if (!animate) onDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate]);

  useLayoutEffect(() => {
    if (!animate || !rootRef.current) return;
    const root = rootRef.current;
    let loopTimer: ReturnType<typeof setTimeout> | undefined;
    const topRate = g.rungs[0]?.[0] ?? 0;
    setLive({ phase: "sealed", rate: topRate, lots: total });
    const scope = createScope({ root }).add(() => {
      const q = (s: string) => Array.from(root.querySelectorAll<SVGElement>(s));
      const lotsEl = q(".lot");
      const bodies = q(".lot-body");
      const inkHatch = q(".lot-ink");
      const env = q(".lot-env");
      const seals = q(".lot-env .seal-half");
      const wonEdge = q(".lot-won");
      const lostHatch = q(".lot-lost");
      const loserBodies = q(".lot-body[data-lost]");
      const loserInk = q(".lot-ink[data-lost]");
      const tag = q(".clearing-tag");
      const partial = q(".partial");
      const line = root.querySelector<SVGElement>(".clearing-line");
      const drawables = svg.createDrawable(q(".field path"));
      const per = (f: (el: Element, i: number) => number) => f as unknown as number;
      const num = (el: Element, k: string) => Number((el as SVGElement).dataset[k]);

      utils.set(lotsEl, { x: per((el) => num(el, "dx")), y: per((el) => num(el, "dy") - 90), rotate: per((el) => num(el, "rot")), opacity: 0 });
      utils.set(inkHatch, { opacity: 0 });
      utils.set([...wonEdge, ...lostHatch, ...tag, ...partial], { opacity: 0 });
      utils.set(env, { opacity: 1 });
      utils.set(drawables, { draw: "0 0" });
      const yStart = g.rungY(0) - ROW_H * 0.7;
      const yEnd = g.clearK >= 0 ? g.rungY(g.clearK) : yStart;
      if (line) {
        line.setAttribute("y", String(yStart));
        utils.set(line, { opacity: 0 });
      }

      const again = (at: number, tl: ReturnType<typeof createTimeline>) => {
        if (play === "loop") tl.call(() => { loopTimer = setTimeout(() => setRunKey((k) => k + 1), 3000); }, at);
      };
      const tl = createTimeline({ defaults: { ease: "out(3)" } });
      tl.add(drawables, { draw: "0 1", duration: 450, delay: stagger(150 / Math.max(1, drawables.length)) }, 0);
      tl.add(lotsEl, { y: per((el) => num(el, "dy")), opacity: 1, duration: 450, delay: stagger(70) }, 500);
      const dropEnd = 950 + 70 * Math.max(0, lotsEl.length - 1);
      const crack = Math.max(1900, dropEnd + 150);
      tl.call(() => setLive({ phase: "revealing", rate: topRate, lots: total }), crack);
      tl.add(seals, { x: per((_, i) => (i % 2 ? 5 : -5)), rotate: per((_, i) => (i % 2 ? 18 : -18)), opacity: 0, duration: 320 }, crack);
      tl.add(env, { opacity: 0, duration: 260 }, crack + 160);
      const slide = crack + 300;
      tl.add(lotsEl, { x: 0, y: 0, rotate: 0, duration: 700, delay: stagger(45) }, slide);
      tl.add(inkHatch, { opacity: 1, duration: 500, delay: stagger(45) }, slide + 250);
      const slideEnd = slide + 700 + 45 * Math.max(0, lotsEl.length - 1);

      if (failed || !line) {
        tl.call(() => setLive({ phase: "failed", rate: 0, lots: total }), slideEnd + 150);
        tl.add(inkHatch, { opacity: 0, duration: 600 }, slideEnd + 200);
        tl.add(lostHatch, { opacity: 1, duration: 600 }, slideEnd + 200);
        tl.add(bodies, { stroke: "#5F7F78", duration: 600 }, slideEnd + 200);
        tl.call(() => onDone?.(), slideEnd + 1100);
        again(slideEnd + 1100, tl);
      } else {
        const sweepStart = slideEnd + 200;
        const sweep = { t: 0 };
        let lastK = -1;
        tl.call(() => setLive({ phase: "sweeping", rate: topRate, lots: total }), sweepStart);
        tl.add(line, { opacity: 1, duration: 160, ease: "linear" }, sweepStart);
        tl.add(sweep, {
          t: 1,
          duration: 1500,
          ease: "inOut(2)",
          onUpdate: () => {
            const y = yStart + (yEnd - yStart) * sweep.t;
            line.setAttribute("y", String(y));
            let k = 0;
            for (let j = 0; j < g.rungs.length; j++) if (g.rungY(j) <= y + 1) k = j;
            if (k !== lastK) {
              lastK = k;
              setLive({ phase: "sweeping", rate: g.rungs[k][0], lots: g.rungs.slice(k).reduce((s, [, n]) => s + n, 0) });
            }
          },
        }, sweepStart);
        const settle = sweepStart + 1500;
        tl.call(() => {
          line.setAttribute("y", String(yEnd));
          setLive({ phase: "cleared", rate: clearRate, lots: accepted });
        }, settle);
        tl.add([...tag, ...partial], { opacity: 1, duration: 240 }, settle);
        tl.add(wonEdge, { opacity: 1, duration: 360, delay: stagger(30) }, settle);
        tl.add(loserInk, { opacity: 0, duration: 700 }, settle + 150);
        tl.add(lostHatch, { opacity: 1, duration: 700 }, settle + 150);
        tl.add(loserBodies, { stroke: "#5F7F78", duration: 700 }, settle + 150);
        tl.call(() => onDone?.(), settle + 900);
        again(settle + 900, tl);
      }
    });
    return () => {
      clearTimeout(loopTimer);
      scope.revert();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, runKey, g, play]);

  const fmtLots = (n: number) => `${n} ${n === 1 ? "lot" : "lots"}`;
  const bid = (n: number) => `${n} sealed ${n === 1 ? "bid" : "bids"}`;
  const statusText = failed
    ? `Minimum fill not reached. ${fmtLots(total)} revealed against a minimum of ${input.minFillLots}.`
    : `Cleared at ${formatRate(clearRate)}. ${accepted} of ${input.targetLots} lots accepted.`;
  const clearY = g.clearK >= 0 ? g.rungY(g.clearK) : 0;

  return (
    <figure ref={setRoot} className="clearing-stage m-0 w-full">
      <div className="print-edge relative overflow-hidden bg-paper text-ink">
        <svg width={W} height={g.H} viewBox={`0 0 ${W} ${g.H}`} role="img" aria-label={label} className="block max-w-full" style={{ fontFamily: "var(--font-condensed)" }}>
          <defs>
            <linearGradient id={`gilt-foil-${uid}`} gradientUnits="userSpaceOnUse" x1={LABEL_W} y1="0" x2={W} y2="0">
              <stop offset="0" stopColor="#B8913A" />
              <stop offset="0.45" stopColor="#E3C878" />
              <stop offset="1" stopColor="#B8913A" />
            </linearGradient>
            <pattern id={`hatch-ink-${uid}`} width="2.6" height="2.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="2.6" height="2.6" fill="#ECEFE8" />
              <rect width="1.1" height="2.6" fill="#14263A" />
            </pattern>
            <pattern id={`hatch-green-${uid}`} width="2.6" height="2.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="2.6" height="2.6" fill="#ECEFE8" />
              <rect width="0.8" height="2.6" fill="#5F7F78" />
            </pattern>
          </defs>

          <g className="field" fill="none" stroke="#5F7F78" strokeWidth="0.4" strokeOpacity="0.38">
            {field.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>

          {g.rungs.map(([rate, n], k) => {
            const y = g.rungY(k);
            const isClear = k === g.clearK;
            const take = result.kind === "clear" && isClear ? result.takeAtRate : n;
            const partial = isClear && take > 0 && take < n;
            return (
              <g key={rate} data-testid={`rung-${rate}`} data-y={y}>
                <line x1={LABEL_W - 6} x2={W - PAD_R} y1={y} y2={y} stroke="#5F7F78" strokeWidth="0.75" />
                {Array.from({ length: Math.floor((W - LABEL_W - PAD_R) / 12) }, (_, t) => (
                  <line key={t} x1={LABEL_W + t * 12} x2={LABEL_W + t * 12} y1={y} y2={y + 3} stroke="#5F7F78" strokeWidth="0.5" strokeOpacity="0.6" />
                ))}
                <text x={LABEL_W - 12} y={y - 4} textAnchor="end" fontSize="12.8" fill="#14263A" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatRate(rate)}
                </text>
                {g.lots
                  .filter((l) => l.rate === rate)
                  .map((l) => {
                    const lost = !l.won;
                    const cx = l.x + g.unit / 2;
                    const fy = l.y + BAR_H * 0.55;
                    return (
                      <g key={l.i} className="lot" data-dx={l.dx} data-dy={l.dy} data-rot={l.rot} style={{ transformBox: "fill-box", transformOrigin: "center" }}>
                        <rect className="lot-body" data-lost={lost || undefined} x={l.x} y={l.y} width={g.unit} height={BAR_H} rx="2" fill="#ECEFE8" stroke={lost ? "#5F7F78" : "#14263A"} strokeWidth="0.9" />
                        <rect className="lot-ink" data-lost={lost || undefined} x={l.x + 1.5} y={l.y + 1.5} width={g.unit - 3} height={BAR_H - 3} fill={`url(#hatch-ink-${uid})`} opacity={lost ? 0 : 1} />
                        {lost ? (
                          <rect className="lot-lost" data-testid="lot-lost" x={l.x + 1.5} y={l.y + 1.5} width={g.unit - 3} height={BAR_H - 3} fill={`url(#hatch-green-${uid})`} />
                        ) : (
                          <rect className="lot-won" data-testid="lot-won" x={l.x - 1} y={l.y - 1} width={g.unit + 2} height={BAR_H + 2} rx="2" fill="none" stroke={`url(#gilt-foil-${uid})`} strokeWidth="1.6" />
                        )}
                        <g className="lot-env" opacity="0">
                          <path d={`M${l.x} ${l.y}L${cx} ${fy}L${l.x + g.unit} ${l.y}`} fill="none" stroke="#14263A" strokeWidth="0.9" />
                          <WaxSeal cx={cx} cy={fy} r={Math.min(5, BAR_H * 0.24)} halves />
                        </g>
                      </g>
                    );
                  })}
                {partial && (
                  <text className="partial" x={LABEL_W + 8 + n * (g.unit + GAP) + 6} y={y - 8} fontSize="12.8" fill="#46635d" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {take} of {n} lots
                  </text>
                )}
              </g>
            );
          })}

          {!failed && g.clearK >= 0 && (
            <>
              <rect data-testid="clearing-line" className="clearing-line" data-rate={clearRate} x={LABEL_W - 6} y={clearY} width={W - PAD_R - LABEL_W + 6} height="2.2" fill={`url(#gilt-foil-${uid})`} />
              <g className="clearing-tag" display={W < 480 ? "none" : undefined}>
                <text x={W - PAD_R} y={clearY - 8} textAnchor="end" fontSize="12.8" fontStyle="italic" fill="#14263A" style={{ fontFamily: "var(--font-display)" }}>
                  Clearing rate {formatRate(clearRate)}
                </text>
              </g>
            </>
          )}
        </svg>
      </div>

      <figcaption className="mt-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 text-ink">
        <div aria-hidden="true">
          <div className="font-figure text-h1 leading-none sm:text-display" data-testid="rate-readout">
            {view.phase === "sealed" || view.phase === "revealing" || view.phase === "failed" ? (
              <span className="text-h2 text-guilloche-text">{view.phase === "failed" ? "No clearing rate" : view.phase === "sealed" ? bid(total) : `${total} bids revealed`}</span>
            ) : animate ? (
              <AnimatedNumber value={view.rate} format={formatRate} springOptions={{ stiffness: 160, damping: 26 }} />
            ) : (
              formatRate(view.rate)
            )}
          </div>
          <p className="mt-2 text-body text-guilloche-text" data-testid="lots-readout">
            {view.phase === "sealed" && "Rates stay sealed until the reveal."}
            {view.phase === "revealing" && "Bids revealed, each placed on its rate."}
            {view.phase === "sweeping" && `${fmtLots(view.lots)} at or below the line`}
            {view.phase === "cleared" && `${view.lots} of ${input.targetLots} lots accepted`}
            {view.phase === "failed" && "Minimum fill not reached"}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-body">{label}</span>
          {animate && (
            <button type="button" onClick={() => setRunKey((k) => k + 1)} className="inline-flex items-center gap-2 rounded-control border border-guilloche px-3 py-1.5 text-body text-ink">
              <RotateCcw size={14} aria-hidden="true" />
              Replay
            </button>
          )}
        </div>
      </figcaption>
      <p role="status" className="sr-only">
        {!animate || view.phase === "cleared" || view.phase === "failed" ? statusText : ""}
      </p>
    </figure>
  );
}
