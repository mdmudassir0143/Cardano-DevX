import type { AuctionSummary } from "gilt-off-chain/browser";
import { useNavigate } from "react-router-dom";
import ActionSearchBar, { type CommandItem } from "@/components/kokonutui/action-search-bar";
import { shortHash } from "../lib/format";

type Entry = Pick<AuctionSummary, "loanId" | "auction" | "display">;

/** Jump targets: the three pages, then every auction by treasury name or loan id. */
export function paletteItems(auctions: Entry[]): CommandItem[] {
  return [
    { id: "p-auctions", label: "Auctions", group: "Pages", href: "/auctions" },
    { id: "p-borrow", label: "Borrow", group: "Pages", href: "/borrow" },
    { id: "p-portfolio", label: "Portfolio", group: "Pages", href: "/portfolio" },
    ...auctions.map((a) => ({
      id: `l-${a.loanId}`,
      label: a.display?.name ?? `Borrower ${shortHash(a.auction.datum.terms.borrower.hash)}`,
      group: "Loans and auctions",
      keywords: [a.loanId, shortHash(a.loanId)],
      href: a.auction.datum.phase.kind === "Settled" ? `/loan/${a.loanId}` : `/auction/${a.loanId}`,
    })),
  ];
}

export function CommandPalette({ auctions }: { auctions: Entry[] }) {
  const navigate = useNavigate();
  return (
    <ActionSearchBar
      items={paletteItems(auctions)}
      shortcut
      label="Search loans"
      placeholder="Search loans"
      onSelect={(item) => {
        if (item.href) void navigate(item.href);
      }}
    />
  );
}
