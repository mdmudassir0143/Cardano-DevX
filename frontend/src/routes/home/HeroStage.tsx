import { createTimeline, spring, stagger, utils } from "animejs";
import { clear } from "gilt-off-chain/math";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import useMeasure from "react-use-measure";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { rosette } from "../../art/guilloche";
import { WaxSeal } from "../../art/WaxSeal";
import type { ClearingInput } from "../../art/ClearingStage";
import { formatRate } from "../../lib/format";

export interface StageSet {
  loanId: string;
  input: ClearingInput;
  example: boolean;
}

/** Two more example histograms the loop cycles through after the first. */
export const MORE_SETS: StageSet[] = [
  { loanId: "b7e2c0de11223344556677889900aabbccddeeff00112233445566ff1d44", example: true, input: { histogram: [[600, 1], [700, 2], [775, 2], [850, 1], [1000, 2], [1150, 1]], targetLots: 5, minFillLots: 3 } },
  { loanId: "c4d9c0de11223344556677889900aabbccddeeff00112233445566ff7a10", example: true, input: { histogram: [[550, 2], [625, 1], [725, 3], [900, 1], [1050, 1]], targetLots: 3, minFillLots: 2 } },
];

const VW = 680;
const VH = 440;
const ROWS = 6;
const ROW = 58;
const Y0 = 36;
const BX = 112;
const BW = 56;
const BH = 30;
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
  const off = ((ROWS - rates.length) * ROW) / 2;
  const rowTop = (k: number) => Y0 + off + k * ROW;
  const bids: Bid[] = [];
  hist.slice(0, ROWS).forEach(([rate, n], row) => {
    for (let col = 0; col < n; col++) bids.push({ rate, row, col, win: false, x: BX + col * (BW + 10), y: rowTop(row) + 8 });
  });
  // Lowest rates win first; ties fill in arrival order.
  [...bids].sort((a, b) => a.rate - b.rate || a.col - b.col).slice(0, accepted).forEach((b) => (b.win = true));
  const clearRow = rateBps === null ? -1 : rates.indexOf(rateBps);
  return { rates, bids, rateBps, accepted, clearRow, rowTop, target: input.targetLots };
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
  const marks = useMemo(
    () => [...rosette({ cx: 380, cy: 220, rOuter: 205, rInner: 86, lobes: 11, lines: 36 }), ...rosette({ cx: 380, cy: 220, rOuter: 94, rInner: 28, lobes: 7, lines: 16, phase: 0.3 })],
    [],
  );
  const N = g.bids.length;
  const wins = g.bids.filter((b) => b.win);
  const tokenPos = (n: number) => ({ x: 496 + (n % 3) * 50, y: 212 + Math.floor(n / 3) * 30 });

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const q = (s: string) => Array.from(el.querySelectorAll<SVGElement>(s));
    const final: Readout = { phase: 3, bids: N, lots: g.accepted, rate: g.rateBps ?? 0 };
    const topRate = g.rates[0] ?? 0;
    const lineY = (k: number) => g.rowTop(k) + 46;
    const tl = createTimeline({ autoplay: false, defaults: { ease: "out(3)" } });
    utils.set(q(".bar,.barg,.tok,.frag"), { opacity: 0 });
    utils.set(q(".mv"), { x: -(BX + 160), rotate: -10 });
    utils.set(q(".line"), { opacity: 0, y: lineY(0) });
    utils.set(q(".shine"), { x: -90 });
    utils.set(q(".tcol"), { opacity: 0.45 });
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
    tl.add(q(".shine"), { x: [-90, VW + 90], duration: 1100, ease: "inOut(2)" }, tCe);
    const tF = tCe + 900;
    // Funded
    tl.call(() => onReadout(final), tF);
    tl.add(q(".tcol"), { opacity: 1, duration: 400 }, tF);
    wins.forEach((b, n) => {
      const at = tF + n * 150;
      const i = g.bids.indexOf(b);
      const dest = tokenPos(n);
      tl.add([q(".bar")[i], q(".barg")[i]], { opacity: 0, duration: 260 }, at);
      tl.add(q(".tok")[i], { opacity: [0, 1], scale: [0.6, 1], duration: 260 }, at);
      tl.add(q(".tok")[i], { x: dest.x - (b.x + 13), y: dest.y - (b.y + 5), duration: 850, ease: spring({ bounce: 0.2, duration: 700 }) }, at + 220);
    });
    const tEnd = tF + wins.length * 150 + 1000;
    if (still) {
      tl.seek(tEnd);
      onReadout(final);
      utils.set(q(".line"), { opacity: 1, y: lineY(Math.max(0, g.clearRow)) });
      return () => void tl.revert();
    }
    tl.add(q(".shine"), { x: [-90, VW + 90], duration: 1300, ease: "inOut(2)" }, tEnd + 500);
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
  const tp = tokenPos(0);
  return (
    <svg ref={(n) => { root.current = n; measure(n as unknown as HTMLElement); }} viewBox={`0 0 ${VW} ${VH}`} className="block h-auto w-full" aria-hidden="true" focusable="false">
      <defs>
        {hatch("hi", "#14263A")}
        {hatch("hg", "#B8913A")}
      </defs>
      <g stroke={GREEN} fill="none" strokeWidth="0.55" opacity="0.2">
        {marks.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
      {g.rates.map((r, k) => (
        <g key={r}>
          <text x="0" y={g.rowTop(k) + 30} fontSize={fs} fill="#9DB8B1" style={{ fontFamily: "var(--font-condensed)" }}>
            {formatRate(r)}
          </text>
          <line x1={BX - 8} x2={460} y1={g.rowTop(k) + 46} y2={g.rowTop(k) + 46} stroke={GREEN} strokeWidth="1" />
        </g>
      ))}
      <g className="tcol">
        <rect x="470" y="150" width="196" height="150" fill="none" stroke={GREEN} strokeWidth="1" />
        <rect x="474" y="154" width="188" height="142" fill="none" stroke={GREEN} strokeWidth="0.6" />
        <text x="486" y="186" fontSize={fs} fill="#ECEFE8" style={{ fontFamily: "var(--font-display)", fontWeight: 600 }}>
          Treasury
        </text>
        <rect x={tp.x - 4} y={tp.y - 4} width="0" height="0" />
      </g>
      {g.bids.map((b, i) => (
        <g key={i} className="bid" transform={`translate(${b.x} ${b.y})`}>
          <g className="mv" style={{ transformBox: "fill-box" }}>
            <rect className="bar" width={BW} height={BH} fill={`url(#${uid}-hi)`} stroke="#ECEFE8" strokeWidth="0.8" />
            <rect className="barg" width={BW} height={BH} fill={`url(#${uid}-hg)`} stroke="#E3C878" strokeWidth="1.6" />
            <g className="env" style={{ transformBox: "fill-box", transformOrigin: "center" }}>
              <rect width={BW} height={BH} fill="#ECEFE8" stroke="#14263A" strokeWidth="0.6" />
              <path d={`M0 0L${BW / 2} ${BH * 0.62}L${BW} 0`} fill="none" stroke="#14263A" strokeWidth="0.8" />
              <WaxSeal cx={BW / 2} cy={BH * 0.62} r={8} halves />
            </g>
            {[0, 1, 2].map((j) => (
              <circle key={j} className="frag" cx={BW / 2} cy={BH * 0.62} r="2" fill="#7A2430" />
            ))}
            <g className="tok" style={{ transformBox: "fill-box", transformOrigin: "center" }}>
              <rect x="13" y="5" width="30" height="20" fill="#ECEFE8" stroke="#E3C878" strokeWidth="1.6" />
              <rect x="17" y="9" width="22" height="12" fill={`url(#${uid}-hg)`} />
            </g>
          </g>
        </g>
      ))}
      <g className="line">
        <rect x="0" y="-7" width={VW} height="14" fill="#E3C878" opacity="0.18" rx="7" />
        <rect x="0" y="-1.5" width={VW} height="3" fill="#B8913A" />
        <rect x="0" y="-1.5" width={VW} height="3" fill="#E3C878" opacity="0.5" />
        <rect className="shine" x="0" y="-2.5" width="90" height="5" fill="#E3C878" opacity="0.9" />
      </g>
    </svg>
  );
}

const lent = (n: number) => `₳ ${(n * LOT_ADA).toLocaleString("en-US")}`;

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
    <figure role="img" aria-label={label} className="m-0">
      <ol aria-hidden="true" className="flex items-center gap-2 text-caption sm:gap-3">
        {STEPS.map((s, i) => (
          <li key={s} className="flex flex-1 items-center gap-2">
            <span className={`h-1 flex-1 transition-colors duration-300 ${i <= phase ? (i === 3 ? "bg-gilt-light" : "bg-verdigris-light") : "bg-guilloche/50"}`} />
            <span className={`transition-colors duration-300 ${i === phase ? "font-medium text-paper" : "text-guilloche-light"}`}>{s}</span>
          </li>
        ))}
      </ol>
      <div className="mt-4">
        <Stage key={`${idx}-${still}`} set={set} still={still} onDone={() => setIdx((n) => n + 1)} onReadout={setR} />
      </div>
      <figcaption aria-hidden="true" className="mt-3 min-h-[5.5rem]">
        {phase === 0 && (
          <>
            <p className="font-display text-h1 leading-none font-semibold tabular-nums">{r.bids} sealed bids</p>
            <p className="mt-2 text-guilloche-light">Each lender locks funds and hides a rate.</p>
          </>
        )}
        {phase === 1 && (
          <>
            <p className="font-display text-h1 leading-none font-semibold">Seals open</p>
            <p className="mt-2 text-guilloche-light">After the deadline each bid takes its rate on the ladder.</p>
          </>
        )}
        {phase === 2 && (
          <>
            <p className="font-display text-h1 leading-none font-semibold text-gilt-light">
              <AnimatedNumber value={r.rate} format={formatRate} springOptions={{ stiffness: 90, damping: 22 }} />
            </p>
            <p className="mt-2 text-guilloche-light tabular-nums">
              {r.lots} of {g.target} lots filled. The line stops where the loan fills.
            </p>
          </>
        )}
        {phase === 3 && (
          <>
            <p className="font-display text-h1 leading-none font-semibold text-gilt-light tabular-nums">
              {g.rateBps === null ? "No clearing rate" : `${lent(g.accepted)} lent at ${formatRate(g.rateBps)}`}
            </p>
            <p className="mt-2 text-guilloche-light">{g.rateBps === null ? "Minimum fill not reached. Bids are refunded." : "Winning lots become bond certificates held by their lenders."}</p>
          </>
        )}
      </figcaption>
    </figure>
  );
}
