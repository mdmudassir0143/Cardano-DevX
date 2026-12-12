import { createTimeline, spring, stagger, utils } from "animejs";
import { clear } from "gilt-off-chain/math";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import useMeasure from "react-use-measure";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { WaxSeal } from "../../art/WaxSeal";
import type { ClearingInput } from "../../art/ClearingStage";
import { formatRate } from "../../lib/format";

export interface StageSet {
  loanId: string;
  input: ClearingInput;
  example: boolean;
  name?: string;
}

/** Two more example histograms the loop cycles through after the first. */
export const MORE_SETS: StageSet[] = [
  { name: "Harbour DAO treasury", loanId: "b7e2c0de11223344556677889900aabbccddeeff00112233445566ff1d44", example: true, input: { histogram: [[600, 1], [700, 2], [775, 2], [850, 1], [1000, 2], [1150, 1]], targetLots: 5, minFillLots: 3 } },
  { name: "Linden Guild grants pool", loanId: "c4d9c0de11223344556677889900aabbccddeeff00112233445566ff7a10", example: true, input: { histogram: [[550, 2], [625, 1], [725, 3], [900, 1], [1050, 1]], targetLots: 3, minFillLots: 2 } },
];

const VW = 760;
const ROWS = 6;
const ROW = 64;
const Y0 = 20;
const BX = 96;
const BAR_END = 540;
const BH = 38;
const CHIP = { x: 652, w: 100, h: 44 };
const STEPS = ["Bidding", "Reveal", "Clearing", "Funded"];
const LOT_ADA = 100_000;
const GREEN = "#5F7F78";

interface Bid {
  rate: number;
  row: number;
  col: number;
  win: boolean;
  x: number;
  y: number;
}

function layout(input: ClearingInput) {
  const hist = [...input.histogram].sort((a, b) => a[0] - b[0]);
  const rates = hist.map(([r]) => r).slice(0, ROWS);
  const given = input.clearing;
  const c = given ? ("fail" in given ? ({ kind: "fail" } as const) : ({ kind: "clear", ...given } as const)) : clear(hist, input.targetLots, input.minFillLots);
  const rateBps = c.kind === "clear" ? c.rateBps : null;
  const accepted = c.kind === "clear" ? c.accepted : 0;
  const vh = Y0 + Math.max(4, rates.length) * ROW + 12;
  const chipY = vh / 2 - 36;
  const rowTop = (k: number) => Y0 + k * ROW;
  const maxN = Math.max(1, ...hist.slice(0, ROWS).map(([, n]) => n));
  const bw = Math.min(150, (BAR_END - BX - (maxN - 1) * 6) / maxN);
  const bids: Bid[] = [];
  hist.slice(0, ROWS).forEach(([rate, n], row) => {
    for (let col = 0; col < n; col++) bids.push({ rate, row, col, win: false, x: BX + col * (bw + 6), y: rowTop(row) + 10 });
  });
  // Lowest rates win first; ties fill in arrival order.
  [...bids].sort((a, b) => a.rate - b.rate || a.col - b.col).slice(0, accepted).forEach((b) => (b.win = true));
  const clearRow = rateBps === null ? -1 : rates.indexOf(rateBps);
  return { vh, chipY, rates, bids, rateBps, accepted, clearRow, rowTop, target: input.targetLots, bw, counts: hist.slice(0, ROWS).map(([, n]) => n) };
}

function reduced() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

interface Readout {
  phase: number;
  bids: number;
  lots: number;
  rate: number;
}

function Stage({ set, still, onDone, onReadout }: { set: StageSet; still: boolean; onDone: () => void; onReadout: (r: Readout) => void }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const root = useRef<SVGSVGElement>(null);
  const [measure, bounds] = useMeasure();
  const scale = Math.max(0.3, (bounds.width || VW) / VW);
  const fs = Math.min(24, Math.max(13, 12.5 / scale));
  const g = useMemo(() => layout(set.input), [set]);
  const N = g.bids.length;
  const BW = g.bw;
  const wins = g.bids.filter((b) => b.win);
  const tokenPos = (n: number) => ({ x: CHIP.x + 18 + (n % 4) * 21, y: g.chipY + 13 + Math.floor(n / 4) * 15 });

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const q = (s: string) => Array.from(el.querySelectorAll<SVGElement>(s));
    const final: Readout = { phase: 3, bids: N, lots: g.accepted, rate: g.rateBps ?? 0 };
    const topRate = g.rates[0] ?? 0;
    const lineY = (k: number) => g.rowTop(k) + 56;
    const tl = createTimeline({ autoplay: false, defaults: { ease: "out(3)" } });
    utils.set(q(".bar,.barg,.tok,.frag"), { opacity: 0 });
    utils.set(q(".mv"), { x: -(BX + 160), rotate: -10 });
    utils.set(q(".line"), { opacity: 0, y: lineY(0) });
    utils.set(q(".shine"), { x: -90 });
    utils.set(q(".tcol"), { opacity: 0.5 });
    q(".bar,.barg").forEach((b) => (b.style.transformOrigin = "left center"));
    utils.set(q(".bar,.barg"), { scaleX: 0 });
    q(".frag").forEach((f) => utils.set(f, { x: 0, y: 0 }));

    if (!still) tl.add(el, { opacity: [0, 1], duration: 450, ease: "inOut(2)" }, 0);
    // Bidding
    tl.call(() => onReadout({ phase: 0, bids: 0, lots: 0, rate: topRate }), 0);
    g.bids.forEach((_, i) => {
      const at = 200 + i * 240;
      tl.add(q(".mv")[i], { x: 0, rotate: 0, duration: 800, ease: spring({ bounce: 0.28, duration: 700 }) }, at);
      tl.call(() => onReadout({ phase: 0, bids: i + 1, lots: 0, rate: topRate }), at + 120);
    });
    const tR = 200 + N * 240 + 900;
    // Reveal
    tl.call(() => onReadout({ phase: 1, bids: N, lots: 0, rate: topRate }), tR);
    g.bids.forEach((_, i) => {
      const at = tR + i * 120;
      const grp = q(".bid")[i];
      const part = (s: string) => Array.from(grp.querySelectorAll<SVGElement>(s));
      tl.add(part(".seal-left"), { x: -12, y: 6, rotate: -32, opacity: 0, duration: 420 }, at);
      tl.add(part(".seal-right"), { x: 12, y: 8, rotate: 34, opacity: 0, duration: 420 }, at);
      part(".frag").forEach((f, j) => {
        tl.add(f, { opacity: [1, 0], x: (j - 1) * 26, y: [0, 18 + j * 6], duration: 520, ease: "out(2)" }, at);
      });
      tl.add(part(".env"), { opacity: 0, scaleY: 0.6, duration: 280, ease: "in(2)" }, at + 200);
      tl.add(part(".bar"), { opacity: 1, scaleX: 1, duration: 420 }, at + 220);
    });
    const tC = tR + N * 120 + 800;
    // Clearing
    tl.call(() => onReadout({ phase: 2, bids: N, lots: 0, rate: topRate }), tC);
    const sweep = Math.max(700, Math.max(0, g.clearRow) * 420);
    tl.add(q(".line"), { opacity: 1, duration: 300 }, tC);
    if (g.clearRow >= 0) {
      tl.add(q(".line"), { y: lineY(g.clearRow), duration: sweep, ease: "inOut(2)" }, tC + 300);
      tl.call(() => onReadout({ phase: 2, bids: N, lots: 0, rate: g.rateBps ?? topRate }), tC + 300);
      for (let k = 0; k <= g.clearRow; k++) {
        const at = tC + 300 + (g.clearRow === 0 ? sweep * 0.5 : (k / g.clearRow) * sweep * 0.9);
        const cum = Math.min(g.target, g.bids.filter((b) => b.row <= k).length);
        tl.call(() => onReadout({ phase: 2, bids: N, lots: cum, rate: g.rateBps ?? topRate }), at);
        const here = g.bids.map((b, i) => (b.row === k && b.win ? q(".barg")[i] : null)).filter(Boolean) as SVGElement[];
        if (here.length) tl.add(here, { opacity: 1, scaleX: 1, duration: 260, delay: stagger(60) }, at);
      }
    }
    const tCe = tC + 300 + sweep;
    const losers = g.bids.map((b, i) => (b.win ? null : q(".bar")[i])).filter(Boolean) as SVGElement[];
    if (losers.length) tl.add(losers, { opacity: 0.22, duration: 500 }, tCe);
    tl.add(q(".shine"), { x: [-90, 700], duration: 1100, ease: "inOut(2)" }, tCe);
    const tF = tCe + 900;
    // Funded
    tl.call(() => onReadout(final), tF);
    tl.add(q(".tcol"), { opacity: 1, duration: 400 }, tF);
    tl.add(q(".chip-edge"), { stroke: "#E3C878", duration: 400 }, tF + 600);
    tl.add(q(".line"), { opacity: 0, duration: 500 }, tF);
    wins.forEach((b, n) => {
      const at = tF + n * 150;
      const i = g.bids.indexOf(b);
      const dest = tokenPos(n);
      tl.add(q(".bar")[i], { opacity: 0, duration: 260 }, at);
      tl.add(q(".barg")[i], { opacity: 0.38, duration: 260 }, at);
      tl.add(q(".tok")[i], { opacity: [0, 1], scale: [0.6, 1], duration: 260 }, at);
      tl.add(q(".tok")[i], { x: dest.x - (b.x + BW / 2), y: dest.y - (b.y + BH / 2), scale: 0.62, duration: 800, ease: "inOut(2)" }, at + 240);
    });
    const tEnd = tF + wins.length * 150 + 1300;
    if (still) {
      // Static frame: the cleared ladder, winners in gilt, with the final caption.
      tl.seek(tF + wins.length * 150 + 1100);
      onReadout(final);
      return () => void tl.revert();
    }
    tl.add(q(".shine"), { x: [-90, 700], duration: 1300, ease: "inOut(2)" }, tEnd + 500);
    tl.add(el, { opacity: 1, duration: 2500 }, tEnd);
    tl.add(el, { opacity: 0, duration: 450, ease: "inOut(2)", onComplete: onDone }, tEnd + 2500);

    // Run only while visible: off-screen and hidden tabs pause the timeline.
    let onScreen = true;
    const sync = () => (onScreen && !document.hidden ? tl.play() : tl.pause());
    const io = new IntersectionObserver(([e]) => {
      onScreen = !!e?.isIntersecting;
      sync();
    }, { threshold: 0.05 });
    io.observe(el);
    document.addEventListener("visibilitychange", sync);
    tl.play();
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
      tl.pause();
      tl.revert();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, still]);

  const hatch = (id: string, line: string) => (
    <pattern id={`${uid}-${id}`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="4" height="4" fill="#ECEFE8" />
      <line x1="0" y1="0" x2="0" y2="4" stroke={line} strokeWidth="1.6" />
    </pattern>
  );
  return (
    <svg ref={(n) => { root.current = n; measure(n as unknown as HTMLElement); }} viewBox={`0 0 ${VW} ${g.vh}`} className="block h-auto w-full overflow-visible" aria-hidden="true" focusable="false">
      <defs>
        {hatch("hi", "#14263A")}
        {hatch("hg", "#B8913A")}
      </defs>
      {g.rates.map((r, k) => (
        <g key={r}>
          {k % 2 === 0 && <rect x="0" y={g.rowTop(k)} width="610" height={ROW} fill="#ECEFE8" opacity="0.045" />}
          <text x="10" y={g.rowTop(k) + 34} fontSize={fs} fill="#ECEFE8" style={{ fontFamily: "var(--font-condensed)" }}>
            {formatRate(r)}
          </text>
          <text x="600" y={g.rowTop(k) + 34} fontSize={fs} textAnchor="end" fill="#9DB8B1" style={{ fontFamily: "var(--font-condensed)" }}>
            {g.counts[k]}
          </text>
          <line x1="0" x2="610" y1={g.rowTop(k) + ROW} y2={g.rowTop(k) + ROW} stroke={GREEN} strokeWidth="0.6" opacity="0.7" />
        </g>
      ))}
      <g className="tcol">
        <rect className="chip-edge" x={CHIP.x} y={g.chipY} width={CHIP.w} height={CHIP.h} rx="6" fill="#14263A" stroke={GREEN} strokeWidth="1" />
        <text x={CHIP.x + CHIP.w / 2} y={g.chipY + CHIP.h + fs * 1.1} fontSize={fs * 0.85} textAnchor="middle" fill="#ECEFE8" style={{ fontFamily: "var(--font-sans)", fontWeight: 500 }}>
          Treasury
        </text>
      </g>
      {g.bids.map((b, i) => (
        <g key={i} className="bid" transform={`translate(${b.x} ${b.y})`}>
          <g className="mv" style={{ transformBox: "fill-box" }}>
            <rect className="bar" width={BW} height={BH} fill={`url(#${uid}-hi)`} stroke="#ECEFE8" strokeWidth="0.8" />
            <rect className="barg" width={BW} height={BH} fill={`url(#${uid}-hg)`} stroke="#E3C878" strokeWidth="1.6" />
            <g className="env" style={{ transformBox: "fill-box", transformOrigin: "center" }}>
              <rect width={BW} height={BH} fill="#ECEFE8" stroke="#14263A" strokeWidth="0.6" />
              <path d={`M0 0L${BW / 2} ${BH * 0.62}L${BW} 0`} fill="none" stroke="#14263A" strokeWidth="0.8" />
              <WaxSeal cx={BW / 2} cy={BH * 0.62} r={9} halves />
            </g>
            {[0, 1, 2].map((j) => (
              <circle key={j} className="frag" cx={BW / 2} cy={BH * 0.62} r="2.2" fill="#7A2430" />
            ))}
            <g className="tok" style={{ transformBox: "fill-box", transformOrigin: "center" }}>
              <rect x={BW / 2 - 15} y={BH / 2 - 10} width="30" height="20" fill="#ECEFE8" stroke="#E3C878" strokeWidth="1.6" />
              <rect x={BW / 2 - 11} y={BH / 2 - 6} width="22" height="12" fill={`url(#${uid}-hg)`} />
            </g>
          </g>
        </g>
      ))}
      <g className="line">
        <rect x="0" y="-9" width="610" height="18" fill="#E3C878" opacity="0.16" rx="9" />
        <rect x="0" y="-1.5" width="610" height="3" fill="#B8913A" />
        <rect x="0" y="-1.5" width="610" height="3" fill="#E3C878" opacity="0.5" />
        <rect className="shine" x="0" y="-2.5" width="90" height="5" fill="#E3C878" opacity="0.9" />
      </g>
    </svg>
  );
}

const lent = (n: number) => `₳ ${(n * LOT_ADA).toLocaleString("en-US")}`;

const PILL = ["Taking bids", "Revealing", "Clearing", "Cleared"];
const CLOCK = ["Bids close in 2d 03h", "Reveal ends in 19h 24m", "Clearing now", "Funded"];

export function HeroStage({ first }: { first: StageSet }) {
  const sets = useMemo(() => [first, ...MORE_SETS], [first]);
  const [idx, setIdx] = useState(0);
  const [still] = useState(reduced);
  const set = sets[idx % sets.length];
  const g = useMemo(() => layout(set.input), [set]);
  const [r, setR] = useState<Readout>({ phase: still ? 3 : 0, bids: 0, lots: 0, rate: 0 });
  const label = `${set.example ? "Example auction" : "Auction"} ${set.loanId.slice(0, 4)} ${g.rateBps === null ? "failed to fill" : `cleared ${formatRate(g.rateBps)}`}`;
  useEffect(() => {
    if (still) setR({ phase: 3, bids: g.bids.length, lots: g.accepted, rate: g.rateBps ?? 0 });
  }, [still, g]);
  const phase = r.phase;
  return (
    <figure role="img" aria-label={label} className="m-0 text-paper">
      <div aria-hidden="true" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-paper/12 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="truncate font-display text-lead font-semibold">{set.name ?? "Northgate treasury"}</span>
          <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-caption transition-colors duration-300 ${phase === 3 ? "border-gilt-light/70 text-gilt-light" : phase === 2 ? "border-paper/60 text-paper" : "border-verdigris-light/60 text-verdigris-light"}`}>{PILL[phase]}</span>
        </div>
        <span className="num text-caption text-guilloche-light">{CLOCK[phase]}</span>
      </div>
      <div className="px-4 pt-4 sm:px-5">
        <Stage key={`${idx}-${still}`} set={set} still={still} onDone={() => setIdx((n) => n + 1)} onReadout={setR} />
      </div>
      <div aria-hidden="true" className="mt-3 flex items-end justify-between gap-4 border-t border-paper/12 px-4 py-4 sm:px-5">
        <div className="min-h-[3.4rem]">
          {phase === 0 && (
            <>
              <p className="font-display text-h2 leading-none font-semibold tabular-nums">{r.bids} sealed bids</p>
              <p className="mt-1.5 text-caption text-guilloche-light">Each lender locks funds and hides a rate.</p>
            </>
          )}
          {phase === 1 && (
            <>
              <p className="font-display text-h2 leading-none font-semibold">Seals open</p>
              <p className="mt-1.5 text-caption text-guilloche-light">Each bid takes its rate on the ladder.</p>
            </>
          )}
          {phase === 2 && (
            <>
              <p className="font-display text-h2 leading-none font-semibold text-gilt-light">
                <AnimatedNumber value={r.rate} format={formatRate} springOptions={{ stiffness: 90, damping: 22 }} />
              </p>
              <p className="mt-1.5 text-caption text-guilloche-light tabular-nums">
                {r.lots} of {g.target} lots filled
              </p>
            </>
          )}
          {phase === 3 && (
            <>
              <p className="font-display text-h2 leading-none font-semibold text-gilt-light tabular-nums">{g.rateBps === null ? "No clearing rate" : `${lent(g.accepted)} lent at ${formatRate(g.rateBps)}`}</p>
              <p className="mt-1.5 text-caption text-guilloche-light">{g.rateBps === null ? "Minimum fill not reached. Bids are refunded." : "Winning lots become bond certificates."}</p>
            </>
          )}
        </div>
        <ol className="flex shrink-0 gap-1.5">
          {STEPS.map((s, i) => (
            <li key={s} title={s} className={`h-1.5 w-7 transition-colors duration-300 sm:w-9 ${i <= phase ? (i === 3 ? "bg-gilt-light" : "bg-verdigris-light") : "bg-paper/20"}`} />
          ))}
        </ol>
      </div>
    </figure>
  );
}
