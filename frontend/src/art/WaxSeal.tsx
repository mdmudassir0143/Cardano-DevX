// A wax seal as an SVG group. `halves` renders it as two pieces so the reveal can crack it.

interface Props {
  cx: number;
  cy: number;
  r: number;
  halves?: boolean;
}

export function WaxSeal({ cx, cy, r, halves = false }: Props) {
  const rim = r * 0.62;
  const fill = "var(--oxblood)";
  const ring = (
    <>
      <circle cx={cx} cy={cy} r={rim} fill="none" stroke="var(--paper)" strokeOpacity={0.45} strokeWidth={0.6} />
      <path d={`M${cx - r * 0.3} ${cy} h${r * 0.6} M${cx} ${cy - r * 0.3} v${r * 0.6}`} stroke="var(--paper)" strokeOpacity={0.4} strokeWidth={0.6} />
    </>
  );
  if (!halves) {
    return (
      <g data-seal>
        <circle cx={cx} cy={cy} r={r} fill={fill} />
        {ring}
      </g>
    );
  }
  return (
    <g data-seal>
      <path className="seal-half seal-left" d={`M${cx} ${cy - r}A${r} ${r} 0 0 0 ${cx} ${cy + r}L${cx + 0.8} ${cy + r * 0.3}L${cx - 0.6} ${cy - r * 0.2}Z`} fill={fill} />
      <path className="seal-half seal-right" d={`M${cx} ${cy - r}A${r} ${r} 0 0 1 ${cx} ${cy + r}L${cx + 0.8} ${cy + r * 0.3}L${cx - 0.6} ${cy - r * 0.2}Z`} fill={fill} />
      {ring}
    </g>
  );
}
