import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { App } from "./App";

const env = { network: "preprod" as const, koiosUrl: "https://k/api/v1" };

describe("App", () => {
  it("renders the rail, network badge and example-data badge in fixture mode", async () => {
    render(
      <MemoryRouter initialEntries={["/auctions"]}>
        <App env={env} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Borrow" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Portfolio" })).toBeInTheDocument();
    expect(screen.getByText("Preprod")).toBeInTheDocument();
    expect(await screen.findByText(/Example data/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Auctions" })).toBeInTheDocument();
  });

  it("serves the landing route without the app shell", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App env={env} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Sealed bids set the rate on treasury loans." })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
  });
});
