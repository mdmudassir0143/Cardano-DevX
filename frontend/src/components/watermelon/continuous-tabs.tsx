"use client";

import { LayoutGroup, motion } from "motion/react";
import { type KeyboardEvent, useId, useRef } from "react";
import { cn } from "@/lib/utils";

export interface TabItem {
  id: string;
  label: string;
}

interface ContinuousTabsProps {
  tabs: TabItem[];
  value: string;
  onChange: (id: string) => void;
  /** Names the tab list for screen readers. */
  label: string;
  /** Id of the one tabpanel element the tabs control. */
  panelId: string;
  className?: string;
}

/** Id of a tab button, for the panel's `aria-labelledby`. */
export const tabButtonId = (panelId: string, id: string) => `${panelId}-tab-${id}`;

/**
 * Watermelon "continuous tabs": a sliding indicator that follows the active
 * tab. Controlled, with the tablist role and arrow-key roving focus.
 */
export function ContinuousTabs({ tabs, value, onChange, label, panelId, className }: ContinuousTabsProps) {
  const group = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (e: KeyboardEvent, i: number) => {
    const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (i + delta + tabs.length) % tabs.length;
    if (!delta && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next = tabs[to]!;
    onChange(next.id);
    refs.current[next.id]?.focus();
  };
  return (
    <LayoutGroup id={group}>
      <div role="tablist" aria-label={label} className={cn("inline-flex max-w-full items-center gap-1 overflow-x-auto border border-guilloche p-1", className)} style={{ borderRadius: 6 }}>
        {tabs.map((tab, i) => {
          const active = tab.id === value;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                refs.current[tab.id] = el;
              }}
              role="tab"
              type="button"
              id={tabButtonId(panelId, tab.id)}
              aria-selected={active}
              aria-controls={panelId}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={(e) => move(e, i)}
              className="relative px-3 py-2 text-body sm:px-4 whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-verdigris-light"
              style={{ borderRadius: 4 }}
            >
              {active && <motion.span layoutId="tab-pill" transition={{ type: "spring", stiffness: 380, damping: 32, mass: 0.9 }} className="absolute inset-0 bg-paper" style={{ borderRadius: 4 }} />}
              <span className={cn("relative z-10 font-medium transition-colors", active ? "text-ink" : "text-guilloche-light hover:text-paper")}>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
