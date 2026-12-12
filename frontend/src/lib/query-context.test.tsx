import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaleNotice } from "../app/StaleNotice";
import { FixtureBadge } from "../app/FixtureBadge";
import type { GiltQuery } from "gilt-off-chain/browser";
import { QueryContext, QueryProvider, useGilt, useLive } from "./query-context";

function Mode() {
  return <span>mode:{useGilt().mode}</span>;
}

describe("query context", () => {
  it("fixture_mode_when_deployment_missing_shows_example_badge", async () => {
    render(
      <MemoryRouter>
        <QueryProvider env={{ network: "preprod", koiosUrl: "https://k/api/v1" }}>
          <Mode />
          <FixtureBadge />
        </QueryProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("mode:fixture")).toBeInTheDocument();
    expect(screen.getByText(/example data/i)).toBeInTheDocument();
  });

  it("falls back to fixtures, with the badge, when the deployment file cannot be loaded", async () => {
    const loadLive = vi.fn().mockRejectedValue(new Error("404"));
    render(
      <MemoryRouter>
        <QueryProvider env={{ network: "preprod", koiosUrl: "https://k/api/v1", deploymentUrl: "/deployment.json" }} loadLive={loadLive}>
          <Mode />
          <FixtureBadge />
        </QueryProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("mode:fixture")).toBeInTheDocument();
    expect(loadLive).toHaveBeenCalled();
    expect(screen.getByText(/example data/i)).toBeInTheDocument();
  });

  it("uses live mode, without the badge, when the deployment loads", async () => {
    const query = {} as GiltQuery;
    const loadLive = vi.fn().mockResolvedValue({ query, deployment: { network: "preprod" } });
    render(
      <MemoryRouter>
        <QueryProvider env={{ network: "preprod", koiosUrl: "https://k/api/v1", deploymentUrl: "/deployment.json" }} loadLive={loadLive}>
          <Mode />
          <FixtureBadge />
        </QueryProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("mode:live")).toBeInTheDocument();
    expect(screen.queryByText(/example data/i)).not.toBeInTheDocument();
  });

  it("?fixture=<name> forces fixture mode even with a deployment", async () => {
    const loadLive = vi.fn();
    render(
      <MemoryRouter initialEntries={["/?fixture=late"]}>
        <QueryProvider env={{ network: "preprod", koiosUrl: "k", deploymentUrl: "/deployment.json" }} loadLive={loadLive}>
          <Mode />
        </QueryProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("mode:fixture")).toBeInTheDocument();
    expect(loadLive).not.toHaveBeenCalled();
  });
});

describe("useLive", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function Probe({ q }: { q: GiltQuery }) {
    return (
      <QueryContext.Provider value={{ query: q, mode: "live" }}>
        <Inner />
      </QueryContext.Provider>
    );
  }
  function Inner() {
    const { data, error, staleSeconds } = useLive("auctions", (q) => q.listAuctions(), 1000);
    return (
      <>
        <span>auctions:{data ? data.length : "none"}</span>
        <StaleNotice error={error} staleSeconds={staleSeconds} hasData={data !== undefined} />
      </>
    );
  }

  it("query_errors_keep_last_good_data", async () => {
    const listAuctions = vi.fn().mockResolvedValueOnce([{ loanId: "a" }]).mockRejectedValue(new Error("429 Too Many Requests"));
    render(<Probe q={{ listAuctions } as unknown as GiltQuery} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("auctions:1")).toBeInTheDocument();
    expect(screen.queryByText(/Data is/)).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(listAuctions.mock.calls.length).toBeGreaterThan(1);
    expect(screen.getByText("auctions:1")).toBeInTheDocument();
    expect(screen.getByText(/Data is 12 s old/)).toBeInTheDocument();
  });

  it("backs off between failed polls instead of hammering the provider", async () => {
    const listAuctions = vi.fn().mockRejectedValue(new Error("403"));
    render(<Probe q={{ listAuctions } as unknown as GiltQuery} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(listAuctions.mock.calls.length).toBeLessThanOrEqual(5);
    expect(screen.getByText("auctions:none")).toBeInTheDocument();
    expect(screen.getByText(/could not load/i)).toBeInTheDocument();
  });
});
