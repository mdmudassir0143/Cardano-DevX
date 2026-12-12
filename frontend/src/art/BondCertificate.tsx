import { useMemo } from "react";
import useMeasure from "react-use-measure";
import { Spotlight } from "@/components/ui/spotlight";
import { Tilt } from "@/components/ui/tilt";
import { formatAda, formatRate, shortHash } from "@/lib/format";
import { ribbon, rosette } from "./guilloche";

interface Props {
  loanId: string;
  treasury: string;
  lot: bigint;
  rateBps: number;
  periods: number;
  start: number;
  /** Coupon periods paid so far, shown as "2 of 3". */
  step: number;
  holder: string;
  specimen?: boolean;
}

const BAND = 20; // height of the woven border band
const INSET = 8; // gap between the foil edge and the band

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Border({ w, h }: { w: number; h: number }) {
  const paths = useMemo(() => {
    const long = ribbon({ length: w - 2 * (INSET + BAND), amp: BAND / 2 - 2, waves: Math.round((w - 2 * (INSET + BAND)) / 22), strands: 7 });
    const tall = ribbon({ length: h - 2 * (INSET + BAND), amp: BAND / 2 - 2, waves: Math.round((h - 2 * (INSET + BAND)) / 22), strands: 7, phase: 0.5 });
    const corner = [...rosette({ cx: 0, cy: 0, rOuter: BAND * 0.95, rInner: BAND * 0.3, lobes: 8, lines: 18 }), ...rosette({ cx: 0, cy: 0, rOuter: BAND * 0.3, rInner: BAND * 0.08, lobes: 5, lines: 6 })];
    const mark = rosette({ cx: 0, cy: 0, rOuter: Math.min(w, h) * 0.34, rInner: Math.min(w, h) * 0.12, lobes: 13, lines: 40 });
    return { long, tall, corner, mark };
  }, [w, h]);
  const o = INSET + BAND / 2;
  const stroke = { fill: "none", stroke: "#5F7F78", strokeWidth: 0.5 } as const;
  return (
    <svg className="pointer-events-none absolute inset-0" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <g transform={`translate(${w / 2} ${h / 2})`} {...stroke} strokeOpacity="0.13">
        {paths.mark.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
      <rect x={INSET} y={INSET} width={w - 2 * INSET} height={h - 2 * INSET} fill="none" stroke="#14263A" strokeWidth="0.8" />
      <rect x={INSET + BAND} y={INSET + BAND} width={w - 2 * (INSET + BAND)} height={h - 2 * (INSET + BAND)} fill="none" stroke="#14263A" strokeWidth="0.8" />
      <rect x={INSET + BAND + 3} y={INSET + BAND + 3} width={w - 2 * (INSET + BAND + 3)} height={h - 2 * (INSET + BAND + 3)} fill="none" stroke="#5F7F78" strokeWidth="0.5" />
      <g {...stroke}>
        {[o, h - o].map((y) => (
          <g key={y} transform={`translate(${INSET + BAND} ${y})`}>
            {paths.long.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>
        ))}
        {[o, w - o].map((x) => (
          <g key={x} transform={`translate(${x} ${INSET + BAND}) rotate(90)`}>
            {paths.tall.map((d, i) => (
              <path key={i} d={d} transform="scale(1 1)" />
            ))}
          </g>
        ))}
        {[[o, o], [w - o, o], [o, h - o], [w - o, h - o]].map(([x, y]) => (
          <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
            {paths.corner.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>
        ))}
      </g>
    </svg>
  );
}

function Term({ id, name, value }: { id: string; name: string; value: string }) {
  return (
    <div className="px-4 text-center">
      <dt className="text-caption text-guilloche-text">{name}</dt>
      <dd data-testid={id} className="num tabular-nums mt-1 font-display text-lead">
        {value}
      </dd>
    </div>
  );
}

export function BondCertificate({ loanId, treasury, lot, rateBps, periods, start, step, holder, specimen = false }: Props) {
  const [ref, b] = useMeasure();
  const w = Math.round(b.width) || 720;
  const h = Math.round(b.height) || 480;

  const face = (
    <div ref={ref} className="on-paper relative mx-auto w-full max-w-[720px] overflow-hidden bg-paper text-ink" style={{ borderRadius: "var(--radius-paper)", padding: 3, backgroundImage: "var(--gilt-foil)" }}>
      <div className="relative bg-paper" style={{ borderRadius: 1 }}>
        <Border w={w - 6} h={h - 6} />
        <div className="relative flex flex-col items-center px-[44px] py-[52px] text-center sm:px-[72px]">
          <p className="font-display text-h3">Gilt</p>
          <p className="mt-1 text-caption text-guilloche-text">Treasury loan bond certificate</p>
          <p data-testid="term-lot" className="num tabular-nums mt-6 font-display text-h1 sm:text-display">
            {formatAda(lot)}
          </p>
          <p className="mt-1 text-body">
            lent at <span data-testid="term-rate" className="num tabular-nums font-display text-lead">{formatRate(rateBps)}</span> a year
          </p>
          <p className="mt-5 max-w-[46ch] text-body">
            This certifies that <span className="font-condensed">{holder.length > 20 ? shortHash(holder) : holder}</span> holds one lot of the loan to {treasury}.
          </p>
          <hr className="double-rule mt-6 w-full max-w-[420px]" />
          <dl className="mt-4 grid grid-cols-1 gap-y-3 sm:grid-cols-3 sm:divide-x sm:divide-guilloche">
            <Term id="term-step" name="Coupon" value={`${step} of ${periods}`} />
            <Term id="term-issued" name="Issued" value={dateFmt.format(new Date(start))} />
            <Term id="term-id" name="Loan" value={shortHash(loanId)} />
          </dl>
          {specimen && (
            <p aria-hidden="true" className="pointer-events-none absolute -rotate-12 select-none font-display text-display text-guilloche opacity-[0.2]" style={{ top: "42%" }}>
              Specimen
            </p>
          )}
          {specimen && <p className="sr-only">Specimen certificate</p>}
        </div>
        {specimen && <Spotlight className="from-white via-white/70 to-transparent" size={260} />}
      </div>
    </div>
  );

  return specimen ? <Tilt rotationFactor={6} className="w-full">{face}</Tilt> : face;
}
