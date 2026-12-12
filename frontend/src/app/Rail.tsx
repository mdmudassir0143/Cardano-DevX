import { NavLink } from "react-router-dom";
import { SlidingNumber } from "@/components/ui/sliding-number";
import { preprodSlot } from "../lib/balance";
import { useChainNow } from "../lib/chain-time";
import { WalletButton } from "./WalletButton";

const links = [
  { to: "/auctions", label: "Auctions" },
  { to: "/borrow", label: "Borrow" },
  { to: "/portfolio", label: "Portfolio" },
];

export function SlotClock() {
  const now = useChainNow();
  if (!now) return <div className="text-caption text-guilloche-light">Waiting for the chain tip.</div>;
  return (
    <div className="text-caption text-guilloche-light" role="group" aria-label="Current slot">
      <span>Slot </span>
      <span className="num inline-flex align-bottom text-paper">
        <SlidingNumber value={preprodSlot(now)} />
      </span>
    </div>
  );
}

export function Rail() {
  return (
    <aside className="flex shrink-0 flex-col gap-6 border-b border-guilloche p-5 md:sticky md:top-0 md:h-screen md:w-[248px] md:border-r md:border-b-0" aria-label="Gilt">
      <NavLink to="/" className="font-display text-h2 leading-none text-paper" aria-label="Gilt home">
        Gilt
      </NavLink>
      <nav aria-label="Main" className="flex gap-4 md:flex-col md:gap-1">
        {links.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            className={({ isActive }) =>
              `rounded-control px-2 py-2 text-body transition-colors hover:bg-accent ${isActive ? "border-l-2 border-verdigris-light font-medium text-paper" : "border-l-2 border-transparent text-guilloche-light"}`
            }
          >
            {l.label}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto flex flex-col gap-4">
        <SlotClock />
        <p className="print-edge self-start rounded-control px-2 py-1 text-caption text-paper">Preprod</p>
        <WalletButton />
      </div>
    </aside>
  );
}
