import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NetworkGuard } from "./NetworkGuard";
import { WalletContext, type WalletState } from "../lib/wallet-context";

const noop = async () => {};
function withWallet(state: WalletState) {
  return render(
    <WalletContext.Provider value={{ ...state, connect: noop, disconnect: () => {} }}>
      <NetworkGuard>
        <button>Commit 2 bids</button>
      </NetworkGuard>
    </WalletContext.Provider>,
  );
}

describe("NetworkGuard", () => {
  it("actions_require_preprod_wallet", () => {
    const a = withWallet({ status: "disconnected" });
    expect(screen.getByText("Connect a preprod wallet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Commit 2 bids" })).not.toBeInTheDocument();
    a.unmount();

    const b = withWallet({ status: "connected", name: "eternl", networkId: 1 });
    expect(screen.getByText("Switch your wallet to preprod")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Commit 2 bids" })).not.toBeInTheDocument();
    b.unmount();

    withWallet({ status: "connected", name: "eternl", networkId: 0 });
    expect(screen.getByRole("button", { name: "Commit 2 bids" })).toBeInTheDocument();
  });
});
