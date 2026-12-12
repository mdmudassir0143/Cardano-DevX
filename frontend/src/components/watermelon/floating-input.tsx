'use client';
// Watermelon floating input, restyled for Gilt. Local changes: controlled
// (the label floats whenever `value` is non-empty), `id`-linked hint and error
// text under the field, `aria-invalid` and `aria-describedby`, a unit suffix,
// paper colours and a 6 px control radius instead of the demo's rounded-lg.
import { type InputHTMLAttributes, type ReactNode, useId, useState } from 'react';
import { cn } from '@/lib/utils';

interface FloatingInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  /** Always-visible rule for the field, such as the protocol bound. */
  hint?: ReactNode;
  /** What is wrong and how to fix it; replaces nothing, it sits under the hint. */
  error?: string | undefined;
  /** Shown inside the right edge, such as "hours". */
  unit?: string;
}

export function FloatingInput({ label, value, onValueChange, hint, error, unit, className, id, ...props }: FloatingInputProps) {
  const auto = useId();
  const fid = id ?? auto;
  const [focused, setFocused] = useState(false);
  const lifted = focused || value !== '';
  const describe = [hint ? `${fid}-hint` : '', error ? `${fid}-err` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className="relative">
      <div className="relative">
        <input
          id={fid}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={describe}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => onValueChange(e.target.value)}
          placeholder=" "
          className={cn(
            'num peer w-full rounded-control border bg-paper px-3 pb-1.5 pt-4 text-lead text-ink outline-none transition-colors',
            error ? 'border-oxblood' : 'border-guilloche focus:border-ink',
            unit && 'pr-16',
            className,
          )}
          {...props}
        />
        <label
          htmlFor={fid}
          className={cn(
            'pointer-events-none absolute left-3 origin-left text-guilloche-text transition-all duration-150',
            lifted ? 'top-1 text-caption' : 'top-3 text-body',
          )}
        >
          {label}
        </label>
        {unit && <span className="pointer-events-none absolute right-3 top-3 text-body text-guilloche-text">{unit}</span>}
      </div>
      {hint && (
        <p id={`${fid}-hint`} className="mt-1 text-caption text-guilloche-text">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${fid}-err`} role="alert" className="mt-0.5 border-l-2 border-oxblood pl-2 text-caption text-oxblood">
          {error}
        </p>
      )}
    </div>
  );
}
