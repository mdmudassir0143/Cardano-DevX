'use client';
// Motion Primitives AnimatedNumber. Local changes: a `format` prop (rates read "8.00%"),
// and a stable motion.span instead of one created on every render.
import { cn } from '@/lib/utils';
import { motion, SpringOptions, useSpring, useTransform } from 'motion/react';
import { useEffect } from 'react';

export type AnimatedNumberProps = {
  value: number;
  className?: string;
  springOptions?: SpringOptions;
  /** Formats the rounded spring value; defaults to a grouped integer. */
  format?: (n: number) => string;
};

export function AnimatedNumber({ value, className, springOptions, format }: AnimatedNumberProps) {
  const spring = useSpring(value, springOptions);
  const display = useTransform(spring, (current) => {
    const n = Math.round(current);
    return format ? format(n) : n.toLocaleString();
  });

  useEffect(() => {
    spring.set(value);
  }, [spring, value]);

  return <motion.span className={cn('tabular-nums', className)}>{display}</motion.span>;
}
