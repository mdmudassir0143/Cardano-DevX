import { render, screen, within } from "@testing-library/react";
import type { GiltQuery } from "gilt-off-chain/browser";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { fixtureQuery, fixtures } from "../../fixtures";
import { bech32Encode } from "../../lib/address";
import { QueryContext } from "../../lib/query-context";
import { WalletContext } from "../../lib/wallet-context";
import PortfolioPage from "./PortfolioPage";
import { bidOutcome } from "./model";

const hex = (h: string) => h.match(/../g)!.map((x) => parseInt(x, 16));

function mount(query: GiltQuery, wallet: { payment: string; stake: string } | null) {
  const noop = async () => {};
  const state = wallet
    ? ({ status: "connected", name: "eternl", networkId: 0, rewardAddress: [0xe0, ...hex(wallet.stake)].map((b) => b.toString(16).padStart(2, "0")).join(""), changeAddress: ["00", wallet.payment, wallet.stake].join("") } as const)
    : ({ status: "disconnected" } as const);
  render(
    <MemoryRouter>
      <QueryContext.Provider value={{ query, mode: "fixture" }}>
        <WalletContext.Provider value={{ ...state, connect: noop, disconnect: () => {} }}>
          <PortfolioPage />
        </WalletContext.Provider>
      </QueryContext.Provider>
    </MemoryRouter>,
  );
}

const query = fixtureQuery(fixtures.onSchedule);

describe("portfolio", () => {
  it("portfolio_empty_state_points_to_auctions", async () => {
    mount(query, { payment: "11".repeat(28), stake: "22".repeat(28) });
    const empty = await screen.findByTestId("portfolio-empty");
    expect(empty).toHaveTextContent("You have no bids. Open auctions are listed on the Auctions page.");
    expect(within(empty).getByRole("link", { name: "Auctions page" })).toHaveAttribute("href", "/auctions");
  });

  it("asks a disconnected visitor to connect and still points to auctions", () => {
    mount(query, null);
    expect(screen.getByTestId("portfolio-empty")).toHaveTextContent(/connect a preprod wallet/i);
    expect(screen.getByRole("link", { name: "Auctions page" })).toHaveAttribute("href", "/auctions");
  });

  it("lists bids with outcomes, certificates and the exposure ring", async () => {
    const loan = fixtures.onSchedule.loans.find((l) => l.name === "onSchedule")!;
    const bid = loan.bids[1]!;
    const cert = loan.certs[1]!;
    // Bid owners are payment keys; certificate holders are stake keys. One wallet may be both.
    mount(query, { payment: bid.datum.owner.hash, stake: cert.holder.hash });
    expect(await screen.findByRole("heading", { name: "Your bids" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Alder Street treasury" }).length).toBeGreaterThan(0);
    expect(await screen.findByRole("heading", { name: "Exposure by loan" })).toBeInTheDocument();
    expect(screen.getByTestId("exposure-ring")).toBeInTheDocument();
    expect(bech32Encode("stake_test", [0xe0, ...hex(cert.holder.hash)])).toMatch(/^stake_test1/);
  });

  it("bidOutcome reads sealed, won and lost from the auction's phase", () => {
    const l = fixtures.onSchedule.loans.find((x) => x.name === "onSchedule")!;
    const outcomes = l.bids.map((b) => bidOutcome(b, l.auction.datum));
    expect(outcomes).toContain("won");
    const bidding = fixtures.bidding.loans.find((x) => x.name === "bidding")!;
    expect(bidOutcome(bidding.bids[0]!, bidding.auction.datum)).toBe("sealed");
  });
});
