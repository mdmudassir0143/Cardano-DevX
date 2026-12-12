// Pure guilloché generators: every curve is a closed-form sum of sines, so the
// same parameters always give the same path strings. Nothing here touches the DOM.

const r2 = (n: number) => (Math.round(n * 100) / 100).toString();

export interface RosetteParams {
  cx: number;
  cy: number;
  rOuter: number;
  rInner: number;
  /** Petals around the ring. */
  lobes: number;
  /** Phase-shifted curves layered into the weave. */
  lines: number;
  phase?: number;
}

/**
 * A rosette is `lines` closed curves of r(t) = mid + amp * wave(lobes * t + shift),
 * each shifted a little further than the last. Where neighbours cross they leave
 * the lace of an engraved banknote medallion. All curves stay between rInner and rOuter.
 */
export function rosette(o: RosetteParams): string[] {
  const { cx, cy, rOuter, rInner, lobes, lines } = o;
  const phase = o.phase ?? 0;
  const mid = (rOuter + rInner) / 2;
  const amp = (rOuter - rInner) / 2;
  const samples = Math.max(180, lobes * 20);
  const out: string[] = [];
  for (let i = 0; i < lines; i++) {
    const shift = phase + (i * Math.PI * 2) / lines;
    let d = "";
    for (let s = 0; s < samples; s++) {
      const t = (s / samples) * Math.PI * 2;
      // A second, slower harmonic keeps the lobes from reading as a plain flower.
      const wave = 0.78 * Math.cos(lobes * t + shift) + 0.22 * Math.cos((lobes * 2 + 1) * t - shift * 2);
      const r = mid + amp * wave;
      d += `${s === 0 ? "M" : "L"}${r2(cx + r * Math.cos(t))} ${r2(cy + r * Math.sin(t))}`;
    }
    out.push(`${d}Z`);
  }
  return out;
}

export interface RibbonParams {
  length: number;
  amp: number;
  /** Full waves along the length. */
  waves: number;
  strands: number;
  phase?: number;
}

/** Interlaced sine strands along a straight run, centred on y = 0: the woven band of a bond border. */
export function ribbon(o: RibbonParams): string[] {
  const { length, amp, waves, strands } = o;
  const phase = o.phase ?? 0;
  const samples = Math.max(120, waves * 16);
  const out: string[] = [];
  for (let i = 0; i < strands; i++) {
    const shift = phase + (i * Math.PI) / strands;
    let d = "";
    for (let s = 0; s <= samples; s++) {
      const x = (s / samples) * length;
      const y = amp * Math.sin((waves * Math.PI * 2 * s) / samples + shift);
      d += `${s === 0 ? "M" : "L"}${r2(x)} ${r2(y)}`;
    }
    out.push(d);
  }
  return out;
}
