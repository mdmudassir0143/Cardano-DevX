import { useNavigate } from "react-router-dom";
import { Outlet } from "react-router-dom";
import ActionSearchBar, { type CommandItem } from "@/components/kokonutui/action-search-bar";
import { useGilt, useLive } from "../lib/query-context";
import { shortHash } from "../lib/format";
import { FixtureBadge } from "./FixtureBadge";
import { Rail } from "./Rail";
import { StaleNotice } from "./StaleNotice";

/** Jump targets: the three pages, then every auction by treasury name or loan id. */
function Palette() {
  const navigate = useNavigate();
  const { data, error, staleSeconds } = useLive("palette", (q) => q.listAuctions(), 30_000);
  const items: CommandItem[] = [
    { id: "p-auctions", label: "Auctions", group: "Pages", href: "/auctions" },
    { id: "p-borrow", label: "Borrow", group: "Pages", href: "/borrow" },
    { id: "p-portfolio", label: "Portfolio", group: "Pages", href: "/portfolio" },
    ...(data ?? []).map((a) => ({
      id: `l-${a.loanId}`,
      label: a.display?.name ?? `Borrower ${shortHash(a.borrower.hash)}`,
      group: "Loans and auctions",
      keywords: [a.loanId, shortHash(a.loanId)],
      href: a.auction.datum.phase.kind === "Settled" ? `/loan/${a.loanId}` : `/auction/${a.loanId}`,
    })),
  ];
  return (
    <div>
      <ActionSearchBar
        items={items}
        shortcut
        label="Jump to a loan or treasury"
        placeholder="Jump to a loan id or treasury"
        onSelect={(item) => {
          if (item.href) void navigate(item.href);
        }}
      />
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
