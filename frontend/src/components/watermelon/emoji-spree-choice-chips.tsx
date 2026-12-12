'use client';
// Watermelon "emoji spree" choice chips, restyled for Gilt. Local changes:
// the emoji and the particle burst are removed (a rate is not a mood), the
// chips are a single-select controlled group (`value`, `onChange`), and the
// spring tap and chip shapes are kept with palette colours and a 6 px radius.
import { type FC } from 'react';
import { motion } from 'motion/react';

export interface ChipItem {
  id: string;
  label: string;
}

interface Props {
  items: ChipItem[];
  value: string | null;
  onChange: (id: string) => void;
  label: string;
}

export const ChoiceChips: FC<Props> = ({ items, value, onChange, label }) => (
  <ul className="flex flex-wrap gap-2" aria-label={label}>
    {items.map((item) => {
      const selected = item.id === value;
      return (
        <li key={item.id}>
          <motion.button
            type="button"
            aria-pressed={selected}
            whileTap={{ scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 260, damping: 18 }}
            onClick={() => onChange(item.id)}
            className={`num rounded-control border border-guilloche px-3 py-1 text-caption whitespace-nowrap ${selected ? 'bg-ink text-paper' : 'bg-paper text-ink'}`}
          >
            {item.label}
          </motion.button>
        </li>
      );
    })}
  </ul>
);
