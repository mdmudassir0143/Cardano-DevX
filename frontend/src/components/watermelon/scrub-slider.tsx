'use client';
// Watermelon scrub slider, restyled for Gilt. Local changes: controlled
// (`value`, `onChange`, `min`, `max`, `step`), pointer events instead of
// mouse + touch, slider semantics and arrow keys, a formatted value bubble,
// security-print colours and a 2 px paper radius instead of the demo's 3xl card.
import { type FC, type KeyboardEvent, type PointerEvent, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';

interface ScrubSliderProps {
  value: number;
  min?: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  label: string;
  /** Text for the bubble and for assistive tech. */
  format?: (value: number) => string;
  /** Decorative ticks along the track. */
  tickCount?: number;
}

const SPRING = { type: 'spring' as const, stiffness: 200, damping: 25 };
const PAD = 14;

export const ScrubSlider: FC<ScrubSliderProps> = ({ value, min = 0, max, step, onChange, label, format = String, tickCount = 33 }) => {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const reduce = useReducedMotion();
  const frac = max === min ? 0 : (value - min) / (max - min);

  const setFromX = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width <= PAD * 2) return;
    const f = Math.min(1, Math.max(0, (clientX - r.left - PAD) / (r.width - PAD * 2)));
    const snapped = Math.round((min + f * (max - min)) / step) * step;
    const next = Math.min(max, Math.max(min, snapped));
    if (next !== value) onChange(next);
  };

  const onKey = (e: KeyboardEvent) => {
    const big = Math.max(step, Math.round((max - min) / 10 / step) * step);
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : e.key === 'PageUp' ? big : e.key === 'PageDown' ? -big : 0;
    if (e.key === 'Home') onChange(min);
    else if (e.key === 'End') onChange(max);
    else if (delta) onChange(Math.min(max, Math.max(min, value + delta)));
    else return;
    e.preventDefault();
  };

  const left = `calc(${PAD}px + (100% - ${PAD * 2}px) * ${frac})`;

  return (
    <div className="relative w-full select-none pt-9">
      <motion.div animate={{ left }} transition={reduce ? { duration: 0 } : SPRING} className="font-figure pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-control bg-paper px-2 py-0.5 text-lead text-ink" aria-hidden>
        {format(value)}
      </motion.div>
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        onKeyDown={onKey}
        onPointerDown={(e: PointerEvent) => {
          dragging.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          setFromX(e.clientX);
        }}
        onPointerMove={(e) => dragging.current && setFromX(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
        className="relative h-14 cursor-pointer touch-none overflow-hidden rounded-paper border border-guilloche bg-paper"
      >
        <div className="absolute inset-y-3" style={{ left: PAD, right: PAD }}>
          {Array.from({ length: tickCount }, (_, i) => (
            <div key={i} className={`absolute top-0 bottom-0 w-px -translate-x-1/2 ${i / (tickCount - 1) <= frac ? 'bg-verdigris' : 'bg-guilloche/50'}`} style={{ left: `${(i / (tickCount - 1)) * 100}%` }} />
          ))}
        </div>
        <motion.div animate={{ left }} transition={reduce ? { duration: 0 } : SPRING} className="absolute top-2 bottom-2 w-0.5 -translate-x-1/2 rounded-full bg-ink" />
      </div>
    </div>
  );
};
