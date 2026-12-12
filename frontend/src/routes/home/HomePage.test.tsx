import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { CommandPalette } from "../../app/CommandPalette";
import { fixtureQuery, fixtures } from "../../fixtures";
import { loans } from "../../fixtures/loans";
import { Hero } from "./Hero";
import HomePage from "./HomePage";
import { heroLoan } from "./model";
import { Lifecycle } from "./Lifecycle";

const meshLoaded = vi.hoisted(() => vi.fn());
vi.mock("@meshsdk/core", () => {
  meshLoaded();
  return {};
});

const wrap = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe("landing", () => {
  it("hero_replays_first_cleared_loan_or_labels_example", () => {
    const hero = heroLoan(loans)!;
    expect(hero.loanId).toBe(loans.find((l) => l.name === "cleared")!.loanId);
    const { unmount } = wrap(<Hero loan={hero} />);
    expect(screen.getByRole("img", { name: new RegExp(`^Auction ${hero.loanId.slice(0, 4)} cleared 7\\.25%`) })).toBeInTheDocument();
    unmount();
    wrap(<Hero loan={null} />);
    expect(screen.getByRole("img", { name: /^Example auction a1f3 cleared 8\.00%/ })).toBeInTheDocument();
  });

  it("open_auctions_is_a_table_with_sealed_until_clearing", () => {
    wrap(<HomePage />);
    const table = screen.getByRole("table");
    const rowOf = (name: string) => within(table).getByRole("link", { name }).closest("tr")!;
    expect(within(rowOf("Harbour DAO treasury")).getByText("Sealed")).toBeInTheDocument();
    expect(within(rowOf("Linden Guild grants pool")).getByText("Sealed")).toBeInTheDocument();
    expect(within(rowOf("Quay Collective")).getByText("7.25%")).toBeInTheDocument();
    // No histogram while bidding: only the sealed count shows.
    expect(within(rowOf("Harbour DAO treasury")).queryByRole("img")).not.toBeInTheDocument();
    expect(within(rowOf("Harbour DAO treasury")).getByText("5 sealed bids")).toBeInTheDocument();
  });

  it("lifecycle_steps_are_numbered_in_order", () => {
    wrap(<Lifecycle />);
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.querySelector("h3")?.textContent)).toEqual([
      "Step 1: Request",
      "Step 2: Sealed bids",
      "Step 3: Reveal",
      "Step 4: Clearing",
      "Step 5: Funding",
      "Step 6: Coupons",
    ]);
  });

  it("palette_jumps_to_loan_by_id_prefix_and_treasury_name", async () => {
    const user = userEvent.setup();
    const base = fixtureQuery(fixtures.bidding);
    const list = await base.listAuctions();
    const target = { ...list[0], loanId: `a1f3${list[0].loanId.slice(4)}` };
    const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
    const mount = () =>
      render(
        <MemoryRouter>
          <CommandPalette auctions={[target, ...list.slice(1)]} />
          <Routes>
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>,
      );
    const first = mount();
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("a1f3");
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("where").textContent).toBe(`/auction/${target.loanId}`);
    first.unmount();
    mount();
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("Linden");
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("where").textContent).toMatch(/^\/auction\//);
  });

  it("landing_does_not_load_mesh", () => {
    wrap(<HomePage />);
    expect(meshLoaded).not.toHaveBeenCalled();
  });
});
