import { useState } from "react";
import { lovelaceFromBalanceCbor } from "../lib/balance";
import { formatAda, shortHash } from "../lib/format";
import { installedWallets, useWallet } from "../lib/wallet-context";

export function WalletButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false);

  if (w.status === "connected") {
    const lovelace = w.balanceHex ? lovelaceFromBalanceCbor(w.balanceHex) : null;
    return (
      <div className="print-edge rounded-paper p-3 text-caption">
        <p className="font-medium text-paper">{w.name}</p>
        {lovelace !== null && <p className="num text-guilloche-light">{formatAda(lovelace)}</p>}
        {w.rewardAddress && (
          <p className="text-guilloche-light" title="Certificates are sent to this stake credential">
            Certificates go to {shortHash(w.rewardAddress)}
          </p>
        )}
        {w.networkId !== 0 && <p className="mt-1 text-paper">Switch your wallet to preprod</p>}
        <button className="mt-2 rounded-control underline underline-offset-2" onClick={w.disconnect}>
          Disconnect
        </button>
      </div>
    );
  }

  const wallets = open ? installedWallets() : [];
  return (
    <div>
      <button
        className="w-full rounded-control bg-paper px-3 py-2 text-body font-medium text-ink hover:bg-paper/90 disabled:opacity-60"
        aria-expanded={open}
        disabled={w.status === "connecting"}
        onClick={() => setOpen((o) => !o)}
      >
        {w.status === "connecting" ? "Connecting" : "Connect wallet"}
      </button>
      {open && (
        <div className="on-paper print-edge mt-3 rounded-popover p-2" role="menu" aria-label="Wallets">
          {wallets.length === 0 ? (
            <p className="p-2 text-caption">No Cardano wallet found in this browser. Install one such as Eternl or Lace, then reload.</p>
          ) : (
            wallets.map((x) => (
              <button
                key={x.id}
                role="menuitem"
                className="block w-full rounded-control px-2 py-2 text-left text-body hover:bg-muted"
                onClick={() => {
                  setOpen(false);
                  void w.connect(x.id);
                }}
              >
                {x.name}
              </button>
            ))
          )}
        </div>
      )}
      {w.status === "disconnected" && w.error && <p className="mt-2 text-caption text-paper">{w.error}</p>}
    </div>
  );
}
