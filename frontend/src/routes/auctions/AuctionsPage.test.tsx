import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { fixtureQuery, fixtures } from "../../fixtures";
import { loans } from "../../fixtures/loans";
import { QueryContext } from "../../lib/query-context";
import AuctionsPage from "./AuctionsPage";

function mount(query = fixtureQuery(fixtures.cleared)) {
  return render(
    <MemoryRouter>
      <QueryContext.Provider value={{ query, mode: "fixture" }}>
        <AuctionsPage />
      </QueryContext.Provider>
    </MemoryRouter>,
  );
}

const rowOf = (name: string) => screen.getByRole("link", { name }).closest("li")!;

describe("auctions page", () => {
  it("lists every auction, then filters by phase", async () => {
    const user = userEvent.setup();
    mount();
    expect(await screen.findByRole("link", { name: "Harbour DAO treasury" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Auctions" })).getAllByRole("listitem")).toHaveLength(loans.length);

    await user.click(screen.getByRole("tab", { name: "Taking bids" }));
    expect(screen.getByRole("link", { name: "Harbour DAO treasury" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Quay Collective" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Closed" }));
    expect(screen.getByRole("link", { name: "Meridian Grants" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Copperfield Fund" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Harbour DAO treasury" })).not.toBeInTheDocument();
  });

  it("keeps rates sealed until clearing", async () => {
    mount();
    await screen.findByRole("link", { name: "Harbour DAO treasury" });
    expect(within(rowOf("Harbour DAO treasury")).getByText("Sealed")).toBeInTheDocument();
    expect(within(rowOf("Linden Guild grants pool")).getByText("Sealed")).toBeInTheDocument();
    expect(within(rowOf("Quay Collective")).getByText("7.25%")).toBeInTheDocument();
    expect(within(rowOf("Harbour DAO treasury")).getByText("5 sealed bids")).toBeInTheDocument();
    expect(within(rowOf("Harbour DAO treasury")).queryByRole("img")).not.toBeInTheDocument();
  });

  it("links rows to the auction, and cleared rows also to the loan", async () => {
    mount();
    const quay = loans.find((l) => l.display.name === "Quay Collective")!;
    const harbour = loans.find((l) => l.display.name === "Harbour DAO treasury")!;
    await screen.findByRole("link", { name: "Quay Collective" });
    expect(screen.getByRole("link", { name: "Quay Collective" })).toHaveAttribute("href", `/auction/${quay.loanId}`);
    expect(screen.getByRole("link", { name: "Open loan Quay Collective" })).toHaveAttribute("href", `/loan/${quay.loanId}`);
    expect(within(rowOf("Harbour DAO treasury")).queryByRole("link", { name: /Open loan/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Harbour DAO treasury" })).toHaveAttribute("href", `/auction/${harbour.loanId}`);
  });

  it("shows an empty state with a Borrow action", async () => {
    mount({ ...fixtureQuery(fixtures.cleared), listAuctions: async () => [] });
    await waitFor(() => expect(screen.getByText("No auctions yet.")).toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Borrow" })).toHaveAttribute("href", "/borrow");
  });

  it("shows the failure, not an empty state, when the provider fails", async () => {
    mount({ ...fixtureQuery(fixtures.cleared), listAuctions: async () => Promise.reject(new Error("Koios 503")) });
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText("No auctions yet.")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Gilt could not load this yet");
  });
});
