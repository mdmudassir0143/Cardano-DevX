import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const anime = vi.hoisted(() => ({ animate: vi.fn(), createTimeline: vi.fn() }));
vi.mock("animejs", async (orig) => {
  const actual = await orig<typeof import("animejs")>();
  anime.animate.mockImplementation(actual.animate as never);
  anime.createTimeline.mockImplementation(actual.createTimeline as never);
  return { ...actual, animate: anime.animate, createTimeline: anime.createTimeline };
});

import { ClearingStage, type ClearingInput } from "./ClearingStage";

const histogram: [number, number][] = [[500, 1], [650, 1], [800, 3], [950, 2], [1100, 1], [1250, 1]];
const base: ClearingInput = { histogram, targetLots: 4, minFillLots: 3 };

const reducedMotion = (on: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: on && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("ClearingStage", () => {
  it("clearing_line_settles_on_clearing_rate", () => {
    render(<ClearingStage input={base} play="static" label="Auction a1f3 cleared 8.00%" />);
    const line = screen.getByTestId("clearing-line");
    expect(line.getAttribute("data-rate")).toBe("800"); // math.clear: 1 + 1 + 2 of 3 reaches 4 at 8.00%
    expect(line.getAttribute("y")).toBe(screen.getByTestId("rung-800").getAttribute("data-y"));
    expect(screen.getByTestId("rate-readout")).toHaveTextContent("8.00%");
    expect(screen.getByTestId("lots-readout")).toHaveTextContent("4 of 4 lots");
  });

  it("uses the supplied clearing when given", () => {
    render(<ClearingStage input={{ ...base, clearing: { rateBps: 950, accepted: 6, takeAtRate: 2 } }} play="static" label="x" />);
    expect(screen.getByTestId("clearing-line").getAttribute("data-rate")).toBe("950");
  });

  it("winners_get_gilt_edge_and_marginal_rung_shows_partial_take", () => {
    render(<ClearingStage input={base} play="static" label="x" />);
    const won = (rate: number) => within(screen.getByTestId(`rung-${rate}`)).queryAllByTestId("lot-won").length;
    const lost = (rate: number) => within(screen.getByTestId(`rung-${rate}`)).queryAllByTestId("lot-lost").length;
    expect([won(500), won(650)]).toEqual([1, 1]);
    expect([won(800), lost(800)]).toEqual([2, 1]); // takeAtRate 2 of 3
    expect([won(950), lost(950), lost(1250)]).toEqual([0, 2, 1]);
    expect(screen.getAllByTestId("lot-won")[0].getAttribute("stroke")).toMatch(/^url\(#gilt-foil/);
    expect(screen.getByTestId("rung-800")).toHaveTextContent("2 of 3 lots");
  });

  it("failed_auction_shows_no_clearing_line_and_says_min_fill_not_reached", () => {
    render(<ClearingStage input={{ histogram: [[500, 1], [700, 1]], targetLots: 6, minFillLots: 4 }} play="static" label="Auction failed" />);
    expect(screen.queryByTestId("clearing-line")).toBeNull();
    expect(screen.queryAllByTestId("lot-won")).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent(/minimum fill not reached/i);
  });

  it("an explicit fail overrides the histogram", () => {
    render(<ClearingStage input={{ ...base, clearing: { fail: true } }} play="static" label="x" />);
    expect(screen.queryByTestId("clearing-line")).toBeNull();
  });

  it("reduced_motion_renders_final_frame_without_animating", () => {
    reducedMotion(true);
    const onDone = vi.fn();
    render(<ClearingStage input={base} play="loop" label="x" onDone={onDone} />);
    expect(anime.animate).not.toHaveBeenCalled();
    expect(anime.createTimeline).not.toHaveBeenCalled();
    expect(screen.getByTestId("clearing-line").getAttribute("data-rate")).toBe("800");
    expect(screen.getByTestId("rate-readout")).toHaveTextContent("8.00%");
  });

  it("builds the sequence in a scope and reverts it on unmount", () => {
    reducedMotion(false);
    const { unmount } = render(<ClearingStage input={base} play="once" label="x" />);
    expect(anime.createTimeline).toHaveBeenCalled();
    expect(() => unmount()).not.toThrow();
  });
});
