import { FIXTURE_LABELS } from "../fixtures";
import { useGilt } from "../lib/query-context";

/** The visible marker for fixture mode: nothing on screen is chain data. */
export function FixtureBadge() {
  const { mode, fixtureName } = useGilt();
  if (mode !== "fixture") return null;
  return (
    <p className="print-edge inline-block rounded-control px-3 py-1 text-caption text-paper" title="Nothing here is read from the chain">
      Example data{fixtureName ? `: ${FIXTURE_LABELS[fixtureName].toLowerCase()}` : ""}
    </p>
  );
}
