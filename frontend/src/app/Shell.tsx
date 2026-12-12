import { Outlet } from "react-router-dom";
import { useGilt, useLive } from "../lib/query-context";
import { CommandPalette } from "./CommandPalette";
import { FixtureBadge } from "./FixtureBadge";
import { Rail } from "./Rail";
import { StaleNotice } from "./StaleNotice";

function Palette() {
  const { data, error, staleSeconds } = useLive("palette", (q) => q.listAuctions(), 30_000);
  return (
    <div className="w-full max-w-sm">
      <CommandPalette auctions={data ?? []} />
      <StaleNotice error={error} staleSeconds={staleSeconds} hasData={data !== undefined} />
    </div>
  );
}

export function Shell() {
  const { mode } = useGilt();
  return (
    <div className="flex min-h-screen flex-col bg-ink text-paper md:flex-row">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-paper focus:p-2 focus:text-ink">
        Skip to content
      </a>
      <Rail />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-guilloche px-6 py-3">
          <Palette />
          {mode === "fixture" && <FixtureBadge />}
        </header>
        <main id="main" className="flex-1 px-6 py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
