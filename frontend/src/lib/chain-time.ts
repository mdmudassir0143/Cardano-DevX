import { useEffect, useRef, useState } from "react";
import { useGilt } from "./query-context";

const RESYNC_MS = 20_000;

/**
 * Chain time in POSIX ms: the last tip time plus a monotonic offset
 * (`performance.now`), resynced every 20 s. The browser clock is never read,
 * so a skewed laptop clock cannot enable an action early.
 */
export function useChainNow(): number {
  const { query } = useGilt();
  const anchor = useRef<{ tip: number; at: number } | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      try {
        const tip = await query.tipTime();
        if (cancelled) return;
        anchor.current = { tip, at: performance.now() };
        setNow(tip);
      } catch {
        // keep running on the last anchor; the next resync retries
      }
    };
    void sync();
    const resync = setInterval(() => void sync(), RESYNC_MS);
    const tick = setInterval(() => {
      const a = anchor.current;
      if (a) setNow(a.tip + (performance.now() - a.at));
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(resync);
      clearInterval(tick);
    };
  }, [query]);

  return now;
}
