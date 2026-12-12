// The engraved hatch every bar fill uses (the same fine diagonal lines as the
// certificate's lot marks), declared once in a hidden SVG so any chart's rects
// can reference it with `url(#id)`.

export const HATCH = {
  /** Settled money: gilt lines. */
  gilt: "url(#gilt-hatch-gilt)",
  ink: "url(#gilt-hatch-ink)",
  green: "url(#gilt-hatch-green)",
  /** Default and penalty state only. */
  oxblood: "url(#gilt-hatch-oxblood)",
} as const;

const tile = (id: string, line: string) => (
  <pattern key={id} id={id} width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="3" height="3" fill="#ECEFE8" />
    <line x1="0" y1="0" x2="0" y2="3" stroke={line} strokeWidth="1.5" />
  </pattern>
);

export function HatchDefs() {
  return (
    <svg aria-hidden="true" width="0" height="0" className="absolute" focusable="false">
      <defs>
        {tile("gilt-hatch-gilt", "#B8913A")}
        {tile("gilt-hatch-ink", "#14263A")}
        {tile("gilt-hatch-green", "#5F7F78")}
        {tile("gilt-hatch-oxblood", "#7A2430")}
      </defs>
    </svg>
  );
}
