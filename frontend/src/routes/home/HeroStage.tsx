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
const AVAIL = 6 * 64;
const Y0 = 20;
const VH = Y0 + AVAIL + 12;
const BX = 96;
const BAR_END = 530;
const BH = 38;
const PANEL = { x: 636, w: 124 };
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
  const n = Math.max(1, rates.length);
  const r = Math.min(82, AVAIL / n);
  const rowTop = (k: number) => Y0 + (AVAIL - n * r) / 2 + k * r;
  const barDy = (r - 8 - BH) / 2;
  const maxN = Math.max(1, ...hist.slice(0, ROWS).map(([, n]) => n));
  const bw = Math.min(150, (BAR_END - BX - (maxN - 1) * 6) / maxN);
  const bids: Bid[] = [];
  hist.slice(0, ROWS).forEach(([rate, n], row) => {
    for (let col = 0; col < n; col++) bids.push({ rate, row, col, win: false, x: BX + col * (bw + 6), y: rowTop(row) + barDy });
  });
  // Lowest rates win first; ties fill in arrival order.
  [...bids].sort((a, b) => a.rate - b.rate || a.col - b.col).slice(0, accepted).forEach((b) => (b.win = true));
  const clearRow = rateBps === null ? -1 : rates.indexOf(rateBps);
  return { r, rates, bids, rateBps, accepted, clearRow, rowTop, target: input.targetLots, bw, counts: hist.slice(0, ROWS).map(([, n]) => n) };
}

function reduced() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

interface Readout {
  phase: number;
  bids: number;
  lots: number;
  rate: number;
  funded: number;
}

function Stage({ set, still, funded, onDone, onReadout }: { set: StageSet; still: boolean; funded: number; onDone: () => void; onReadout: (r: Readout) => void }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const root = useRef<SVGSVGElement>(null);
  const [measure, bounds] = useMeasure();
  const scale = Math.max(0.3, (bounds.width || VW) / VW);
  const fs = Math.min(24, Math.max(13, 12.5 / scale));
  const g = useMemo(() => layout(set.input), [set]);
  const N = g.bids.length;
  const BW = g.bw;
  const wins = g.bids.filter((b) => b.win);
  const tokenPos = (n: number) => ({ x: PANEL.x + 19 + (n % 4) * 27, y: Y0 + 128 + Math.floor(n / 4) * 18 });

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const q = (s: string) => Array.from(el.querySelectorAll<SVGElement>(s));
    const final: Readout = { phase: 3, bids: N, lots: g.accepted, rate: g.rateBps ?? 0, funded: g.accepted };
    const topRate = g.rates[0] ?? 0;
    const lineY = (k: number) => g.rowTop(k) + g.r - 8;
    const tl = createTimeline({ autoplay: false, defaults: { ease: "out(3)" } });
    utils.set(q(".bar,.barg,.tok,.frag"), { opacity: 0 });
    q(".mv").forEach((m, i) => utils.set(m, { y: -(g.bids[i].y + BH + 24), opacity: 0 }));
    utils.set(q(".line"), { opacity: 0, y: lineY(0) });
    utils.set(q(".shine"), { x: -90 });
    utils.set(q(".tcol"), { opacity: 0.5 });
    q(".bar,.barg").forEach((b) => (b.style.transformOrigin = "left center"));
    utils.set(q(".bar,.barg"), { scaleX: 0 });
    q(".frag").forEach((f) => utils.set(f, { x: 0, y: 0 }));

    if (!still) tl.add(el, { opacity: [0, 1], duration: 450, ease: "inOut(2)" }, 0);
    // Bidding
    tl.call(() => onReadout({ phase: 0, bids: 0, lots: 0, rate: topRate, funded: 0 }), 0);
    g.bids.forEach((_, i) => {
      const at = 200 + i * 240;
      tl.add(q(".mv")[i], { opacity: 1, duration: 160, ease: "linear" }, at);
      tl.add(q(".mv")[i], { y: 0, duration: 800, ease: spring({ bounce: 0.3, duration: 700 }) }, at);
      tl.call(() => onReadout({ phase: 0, bids: i + 1, lots: 0, rate: topRate, funded: 0 }), at + 120);
    });
    const tR = 200 + N * 240 + 900;
    // Reveal
    tl.call(() => onReadout({ phase: 1, bids: N, lots: 0, rate: topRate, funded: 0 }), tR);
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
    tl.call(() => onReadout({ phase: 2, bids: N, lots: 0, rate: topRate, funded: 0 }), tC);
    const sweep = Math.max(700, Math.max(0, g.clearRow) * 420);
    tl.add(q(".line"), { opacity: 1, duration: 300 }, tC);
    if (g.clearRow >= 0) {
      tl.add(q(".line"), { y: lineY(g.clearRow), duration: sweep, ease: "inOut(2)" }, tC + 300);
      tl.call(() => onReadout({ phase: 2, bids: N, lots: 0, rate: g.rateBps ?? topRate, funded: 0 }), tC + 300);
      for (let k = 0; k <= g.clearRow; k++) {
        const at = tC + 300 + (g.clearRow === 0 ? sweep * 0.5 : (k / g.clearRow) * sweep * 0.9);
        const cum = Math.min(g.target, g.bids.filter((b) => b.row <= k).length);
        tl.call(() => onReadout({ phase: 2, bids: N, lots: cum, rate: g.rateBps ?? topRate, funded: 0 }), at);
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
    tl.call(() => onReadout({ ...final, funded: 0 }), tF);
    tl.add(q(".tcol"), { opacity: 1, duration: 400 }, tF);
    tl.add(q(".chip-edge"), { stroke: "#E3C878", duration: 400 }, tF + 600);
    wins.forEach((b, n) => {
      const at = tF + n * 150;
      const i = g.bids.indexOf(b);
      const dest = tokenPos(n);
      tl.add(q(".bar")[i], { opacity: 0, duration: 260 }, at);
      tl.add(q(".barg")[i], { opacity: 0.55, duration: 260 }, at);
      tl.add(q(".tok")[i], { opacity: [0, 1], scale: [0.6, 1], duration: 260 }, at);
      // Slide right along the row first, then down or up, so a token never crosses the clearing line.
      tl.add(q(".tok")[i], { x: dest.x - (b.x + BW / 2), scale: 0.62, duration: 520, ease: "inOut(2)" }, at + 240);
      tl.add(q(".tok")[i], { y: dest.y - (b.y + BH / 2), duration: 380, ease: "inOut(2)" }, at + 760);
      tl.call(() => onReadout({ ...final, funded: n + 1 }), at + 1100);
    });
    const tEnd = tF + wins.length * 150 + 1500;
    if (still) {
      // Static frame: the cleared ladder, winners in gilt, with the final caption.
      tl.seek(tF + wins.length * 150 + 1400);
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

  const hatch = (id: string, bg: string, bgOpacity: number, line: string, lineOpacity: number) => (
    <pattern id={`${uid}-${id}`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="4" height="4" fill={bg} fillOpacity={bgOpacity} />
      <line x1="0" y1="0" x2="0" y2="4" stroke={line} strokeOpacity={lineOpacity} strokeWidth="1.6" />
    </pattern>
  );
  return (
    <svg ref={(n) => { root.current = n; measure(n as unknown as HTMLElement); }} viewBox={`0 0 ${VW} ${VH}`} className="block h-auto w-full overflow-hidden" aria-hidden="true" focusable="false">
      <defs>
        {hatch("hi", "#ECEFE8", 0.1, "#ECEFE8", 0.72)}
        {hatch("hg", "#B8913A", 0.45, "#E3C878", 0.95)}
      </defs>
      {g.rates.map((r, k) => (
        <g key={r}>
          {k % 2 === 0 && <rect x="0" y={g.rowTop(k)} width="610" height={g.r} fill="#ECEFE8" opacity="0.045" />}
          <text x="10" y={g.rowTop(k) + (g.r - 8) / 2 + 5} fontSize={fs} fill="#ECEFE8" style={{ fontFamily: "var(--font-condensed)" }}>
            {formatRate(r)}
          </text>
          <text x="600" y={g.rowTop(k) + (g.r - 8) / 2 + 5} fontSize={fs} textAnchor="end" fill="#9DB8B1" style={{ fontFamily: "var(--font-condensed)" }}>
            {g.counts[k]}
          </text>
          <line x1="0" x2="610" y1={g.rowTop(k) + g.r} y2={g.rowTop(k) + g.r} stroke={GREEN} strokeWidth="0.6" opacity="0.7" />
        </g>
      ))}
      <g className="tcol">
        <rect className="chip-edge" x={PANEL.x} y={Y0} width={PANEL.w} height={AVAIL} rx="6" fill="#0c1a2d" stroke={GREEN} strokeWidth="1" />
        <text x={PANEL.x + 12} y={Y0 + 26} fontSize={fs * 0.9} fill="#9DB8B1" style={{ fontFamily: "var(--font-sans)", fontWeight: 500 }}>
          Treasury
        </text>
        <text x={PANEL.x + 12} y={Y0 + 62} fontSize={Math.min(fs * 1.2, 20)} fill={funded ? "#E3C878" : "#ECEFE8"} style={{ fontFamily: "var(--font-display)", fontWeight: 600 }}>
          {`₳ ${(funded * LOT_ADA).toLocaleString("en-US")}`}
        </text>
        <text x={PANEL.x + 12} y={Y0 + 88} fontSize={fs * 0.8} fill="#9DB8B1" style={{ fontFamily: "var(--font-sans)" }}>
          {funded === 1 ? "1 lender" : `${funded} lenders`}
        </text>
        <line x1={PANEL.x + 12} x2={PANEL.x + PANEL.w - 12} y1={Y0 + 104} y2={Y0 + 104} stroke={GREEN} strokeWidth="0.6" />
      </g>
      {g.bids.map((b, i) => (
        <g key={i} className="bid" transform={`translate(${b.x} ${b.y})`}>
          <g className="mv" style={{ transformBox: "fill-box" }}>
            <rect className="bar" width={BW} height={BH} fill={`url(#${uid}-hi)`} stroke="#ECEFE8" strokeOpacity="0.8" strokeWidth="1" />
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
      <clipPath id={`${uid}-lc`}>
          <rect x="0" y="-12" width="610" height="40" />
        </clipPath>
      <g className="line" clipPath={`url(#${uid}-lc)`}>
        <rect x="0" y="-9" width="610" height="18" fill="#E3C878" opacity="0.16" rx="9" />
        <rect x="0" y="-1.5" width="610" height="3" fill="#B8913A" />
        <rect x="0" y="-1.5" width="610" height="3" fill="#E3C878" opacity="0.5" />
        <rect className="shine" x="0" y="-2.5" width="90" height="5" fill="#E3C878" opacity="0.9" />
        {scale > 0.6 && g.rateBps !== null && (
          <text x="606" y="17" fontSize="12" textAnchor="end" fill="#E3C878" style={{ fontFamily: "var(--font-sans)", fontWeight: 500 }}>
            {`Clears ${formatRate(g.rateBps)}`}
          </text>
        )}
      </g>
    </svg>
  );
}

const lent = (n: number) => `₳ ${(n * LOT_ADA).toLocaleString("en-US")}`;

const PILL = ["Taking bids", "Revealing", "Clearing", "Cleared"];

export function HeroStage({ first }: { first: StageSet }) {
  const sets = useMemo(() => [first, ...MORE_SETS], [first]);
  const [idx, setIdx] = useState(0);
  const [still] = useState(reduced);
  const set = sets[idx % sets.length];
  const g = useMemo(() => layout(set.input), [set]);
  const [r, setR] = useState<Readout>({ phase: still ? 3 : 0, bids: 0, lots: 0, rate: 0, funded: 0 });
  const label = `${set.example ? "Example auction" : "Auction"} ${set.loanId.slice(0, 4)} ${g.rateBps === null ? "failed to fill" : `cleared ${formatRate(g.rateBps)}`}`;
  useEffect(() => {
    if (still) setR({ phase: 3, bids: g.bids.length, lots: g.accepted, rate: g.rateBps ?? 0, funded: g.accepted });
  }, [still, g]);
  const phase = r.phase;
  return (
    <figure role="img" aria-label={label} className="m-0 text-paper">
      <div aria-hidden="true" className="flex flex-col items-start gap-2 border-b border-paper/12 px-4 py-3 sm:h-[3.4rem] sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5 sm:py-0">
        <div className="flex min-w-0 items-center gap-3">
          <span className="max-w-[16rem] truncate font-display text-lead font-semibold sm:max-w-none">{set.name ?? "Northgate treasury"}</span>
          <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-caption transition-colors duration-300 ${phase === 3 ? "border-gilt-light/70 text-gilt-light" : phase === 2 ? "border-paper/60 text-paper" : "border-verdigris-light/60 text-verdigris-light"}`}>{PILL[phase]}</span>
        </div>
        <ol className="flex items-center gap-1.5 text-[0.7rem] sm:gap-2">
          {STEPS.map((s, i) => (
            <li key={s} className={`flex items-center gap-1.5 transition-colors duration-300 ${i === phase ? "text-paper" : i < phase ? "text-guilloche-light" : "text-paper/35"}`}>
              <span className={`size-1.5 rounded-full ${i <= phase ? (i === 3 ? "bg-gilt-light" : "bg-verdigris-light") : "bg-paper/25"}`} />
              {s}
            </li>
          ))}
        </ol>
      </div>
      <div className="px-4 pt-4 sm:px-5">
        <Stage key={`${idx}-${still}`} set={set} still={still} funded={r.funded} onDone={() => setIdx((n) => n + 1)} onReadout={setR} />
      </div>
      <div aria-hidden="true" className="mt-3 flex items-end justify-between gap-4 border-t border-paper/12 px-4 py-4 sm:px-5">
        <div className="h-[5.6rem] overflow-hidden sm:h-[3.8rem]">
          {phase === 0 && (
            <>
              <p className="font-display text-h3 leading-none font-semibold sm:text-h2 tabular-nums">{r.bids} sealed bids</p>
              <p className="mt-1.5 text-caption text-guilloche-light">Each lender locks funds and hides a rate.</p>
            </>
          )}
          {phase === 1 && (
            <>
              <p className="font-display text-h3 leading-none font-semibold sm:text-h2">Seals open</p>
              <p className="mt-1.5 text-caption text-guilloche-light">Each bid takes its rate on the ladder.</p>
            </>
          )}
          {phase === 2 && (
            <>
              <p className="font-display text-h3 leading-none font-semibold sm:text-h2 text-gilt-light">
                <AnimatedNumber value={r.rate} format={formatRate} springOptions={{ stiffness: 90, damping: 22 }} />
              </p>
              <p className="mt-1.5 text-caption text-guilloche-light tabular-nums">
                {r.lots} of {g.target} lots filled
              </p>
            </>
          )}
          {phase === 3 && (
            <>
              <p className="font-display text-h3 leading-none font-semibold sm:text-h2 text-gilt-light tabular-nums">{g.rateBps === null ? "No clearing rate" : `${lent(g.accepted)} lent at ${formatRate(g.rateBps)}`}</p>
              <p className="mt-1.5 text-caption text-guilloche-light">{g.rateBps === null ? "Minimum fill not reached. Bids are refunded." : "Winning lots become bond certificates."}</p>
            </>
          )}
        </div>
      </div>
    </figure>
  );
}
