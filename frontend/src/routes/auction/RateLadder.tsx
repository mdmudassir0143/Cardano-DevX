import { ChoiceChips } from "@/components/watermelon/emoji-spree-choice-chips";
import { ScrubSlider } from "@/components/watermelon/scrub-slider";
import { useEffect, useId, useState } from "react";
import { formatRate } from "../../lib/format";

/** Snaps typed basis points to the tick and the maximum; `message` says what changed. */
export function snapRate(raw: number, tickBps: number, maxBps: number): { bps: number; message?: string } {
  if (!Number.isFinite(raw) || raw < 0) return { bps: 0, message: "Enter a rate of 0 or more." };
  if (raw > maxBps) return { bps: maxBps, message: `This rate is above the ${formatRate(maxBps)} maximum. Pick ${formatRate(maxBps)} or lower.` };
  const bps = Math.min(maxBps, Math.round(raw / tickBps) * tickBps);
  return bps === raw ? { bps } : { bps, message: `Rounded to the nearest ${formatRate(tickBps)} tick: ${formatRate(bps)}.` };
}

export function quickRates(tickBps: number, maxBps: number): number[] {
  const set = new Set([0.25, 0.4, 0.5, 0.6, 0.75, 1].map((f) => Math.min(maxBps, Math.max(tickBps, Math.round((maxBps * f) / tickBps) * tickBps))));
  return [...set].sort((a, b) => a - b);
}

export function RateLadder({ valueBps, tickBps, maxBps, onChange }: { valueBps: number; tickBps: number; maxBps: number; onChange: (bps: number) => void }) {
  const id = useId();
  const [draft, setDraft] = useState(String(valueBps));
  const [message, setMessage] = useState<string | undefined>();
  useEffect(() => setDraft(String(valueBps)), [valueBps]);

  const commit = (text: string) => {
    const n = text.trim() === "" ? NaN : Number(text);
    const r = snapRate(n, tickBps, maxBps);
    setMessage(r.message);
    setDraft(String(r.bps));
    onChange(r.bps);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between">
        <label htmlFor={`${id}-bps`} className="text-body font-medium">
          Rate in basis points
        </label>
        <output className="font-figure text-h3" aria-live="polite">
          {formatRate(valueBps)}
        </output>
      </div>
      <input
        id={`${id}-bps`}
        inputMode="numeric"
        value={draft}
        aria-describedby={message ? `${id}-msg` : undefined}
        aria-invalid={message ? true : undefined}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ""))}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && commit((e.target as HTMLInputElement).value)}
        className="num w-full rounded-control border border-guilloche bg-paper px-3 py-2 text-body text-ink"
      />
      <p id={`${id}-msg`} role="status" className="min-h-[1.45em] text-caption text-guilloche-light">
        {message ?? `Ticks of ${formatRate(tickBps)}, up to ${formatRate(maxBps)}.`}
      </p>
      <ScrubSlider
        label="Rate slider"
        min={0}
        max={maxBps}
        step={tickBps}
        value={valueBps}
        format={formatRate}
        onChange={(v) => {
          setMessage(undefined);
          onChange(v);
        }}
      />
      <ChoiceChips
        label="Quick rates"
        items={quickRates(tickBps, maxBps).map((r) => ({ id: String(r), label: formatRate(r) }))}
        value={String(valueBps)}
        onChange={(id) => {
          setMessage(undefined);
          onChange(Number(id));
        }}
      />
    </div>
  );
}
