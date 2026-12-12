import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BidView, GiltQuery } from "gilt-off-chain/browser";
import { createHash } from "node:crypto";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ deriveSalt: vi.fn(), commitment: vi.fn(), session: null as unknown }));
vi.mock("gilt-off-chain/browser", async (orig) => ({ ...(await orig<typeof import("gilt-off-chain/browser")>()), deriveSalt: mocks.deriveSalt, commitment: mocks.commitment }));
vi.mock("./chain", () => ({ openSession: async () => mocks.session }));

import { TxToasts } from "../../app/TxToasts";
import { fixtureQuery, fixtures, TIP_TIME, type FixtureLoan, type FixtureName } from "../../fixtures";
import { DAY, HOUR } from "../../fixtures/phases";
import { shortHash } from "../../lib/format";
import { QueryContext } from "../../lib/query-context";
import { WalletContext } from "../../lib/wallet-context";
import AuctionPage from "./AuctionPage";
import type { Session } from "./chain";

const S = "5".repeat(64);

function makeSession(keyHash: string): Session {
  const done = async () => ({ txHash: "ee".repeat(32) });
  return {
    keyHash,
    address: "addr_test1q",
    signData: vi.fn(async () => ({ signature: "ab" })),
    commit: vi.fn(async (_id: string, bids: { rateBps: number; salt: string }[]) => ({ txHash: "cc".repeat(32), outRefs: bids.map((_, i) => ({ txHash: "dd".repeat(32), outputIndex: i })) })),
    reveal: vi.fn(done),
    close: vi.fn(done),
    cancel: vi.fn(done),
    fund: vi.fn(done),
    refund: vi.fn(done),
    settle: vi.fn(done),
  };
}

type Patch = (l: FixtureLoan) => FixtureLoan;
function queryFor(name: FixtureName, opts: { tip?: number; patch?: Patch } = {}): { query: GiltQuery; loan: FixtureLoan } {
  const w = fixtures[name];
  const loans = w.loans.map((l) => (l.loanId === w.focusLoanId && opts.patch ? opts.patch(l) : l));
  const base = fixtureQuery({ ...w, loans });
  return { query: { ...base, tipTime: async () => opts.tip ?? TIP_TIME }, loan: loans.find((l) => l.loanId === w.focusLoanId)! };
}

function mount(query: GiltQuery, loanId: string, keyHash: string | null, wrap: (c: ReactNode) => ReactNode = (c) => c) {
  mocks.session = keyHash ? makeSession(keyHash) : null;
  const noop = async () => {};
  const wallet = keyHash ? ({ status: "connected", name: "eternl", networkId: 0 } as const) : ({ status: "disconnected" } as const);
  const view = render(
    <MemoryRouter initialEntries={[`/auction/${loanId}`]}>
      <QueryContext.Provider value={{ query, mode: "fixture" }}>
        <WalletContext.Provider value={{ ...wallet, connect: noop, disconnect: () => {} }}>
          <TxToasts>{wrap(<Routes><Route path="/auction/:loanId" element={<AuctionPage />} /></Routes>)}</TxToasts>
        </WalletContext.Provider>
      </QueryContext.Provider>
    </MemoryRouter>,
  );
  return { session: mocks.session as Session | null, ...view };
}

// jsdom hands the hash library a Uint8Array from another realm, so the tests swap
// `commitment` for a deterministic stand-in; the real one is covered in off-chain.
const fakeCommitment = (p: { loanId: string; rateBps: number; salt: string; owner: { hash: string } }) =>
  createHash("sha256").update(`${p.loanId}|${p.rateBps}|${p.salt}|${p.owner.hash}`).digest("hex");

beforeEach(() => {
  mocks.commitment.mockImplementation(fakeCommitment);
  localStorage.clear();
  mocks.deriveSalt.mockReset();
  mocks.deriveSalt.mockImplementation(async (_s: unknown, _l: string, nonce: number) => (nonce + 1).toString(16).padStart(64, "a"));
});
afterEach(() => vi.restoreAllMocks());

const outsider = "9".repeat(56);

describe("auction page", () => {
  it("CommitForm never calls fetch with rate or salt", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, "open");
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, "send");
    const { query, loan } = queryFor("bidding");
    const user = userEvent.setup();
    const { session } = mount(query, loan.loanId, outsider);

    const rate = await screen.findByRole("textbox", { name: "Rate in basis points" });
    await user.clear(rate);
    await user.type(rate, "735");
    await user.tab();
    await user.click(screen.getByRole("button", { name: "More lots" }));
    const commit = await screen.findByRole("button", { name: "Commit 2 bids" });
    await waitFor(() => expect(commit).toBeEnabled());
    await user.click(commit);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Your rate stays in this browser until you reveal it.")).toBeInTheDocument();
    expect(within(dialog).getAllByTestId("commitment")).toHaveLength(2);
    expect(dialog).toHaveTextContent("₳ 100,002");
    await user.click(within(dialog).getByRole("button", { name: "Sign and send" }));

    await waitFor(() => expect((session!.commit as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1));
    const sent = (session!.commit as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(sent[1].map((b: { rateBps: number }) => b.rateBps)).toEqual([735, 735]);
    const salts: string[] = sent[1].map((b: { salt: string }) => b.salt);
    expect(new Set(salts).size).toBe(2);

    // Only the session builder saw the rate and salts; the page made no request of its own.
    const wire = JSON.stringify([...fetchSpy.mock.calls.map((c) => [String(c[0]), c[1]?.body]), ...xhrOpen.mock.calls.map((c) => String(c[1])), ...xhrSend.mock.calls.map((c) => String(c[0]))]);
    expect(wire).not.toContain("735");
    for (const s of salts) expect(wire).not.toContain(s);
    expect(localStorage.getItem(`gilt:bids:${loan.loanId}`)).toContain(salts[0]);
    expect(screen.getByText("Committing 2 bids")).toBeInTheDocument();
  });

  it("Reveal uses derived salt when storage empty", async () => {
    const bidKey = { kind: "key" as const, hash: "" };
    const { query, loan } = queryFor("revealing", {
      patch: (l) => {
        const target = l.bids.find((b) => b.datum.state.kind === "Sealed")!;
        bidKey.hash = target.datum.owner.hash;
        const bids: BidView[] = l.bids.map((b) => (b === target ? { ...b, datum: { ...b.datum, state: { kind: "Sealed", commitment: mocks.commitment({ loanId: l.loanId, rateBps: 760, salt: S, owner: { kind: "key", hash: target.datum.owner.hash } }) } } } : b));
        return { ...l, bids };
      },
    });
    mocks.deriveSalt.mockImplementation(async () => S);
    const user = userEvent.setup();
    const { session } = mount(query, loan.loanId, bidKey.hash);
    const reveal = await screen.findByRole("button", { name: "Reveal my bids" });
    await waitFor(() => expect(reveal).toBeEnabled());
    expect(localStorage.length).toBe(0);
    await user.click(reveal);
    const target = loan.bids.find((b) => b.datum.state.kind === "Sealed")!;
    await waitFor(() => expect(session!.reveal).toHaveBeenCalledTimes(1));
    expect(session!.reveal).toHaveBeenCalledWith(loan.loanId, [{ outRef: target.ref, rateBps: 760, salt: S }]);
    expect(mocks.deriveSalt).toHaveBeenCalled();
  });

  it("Histogram hidden while Bidding", async () => {
    const nine = (l: FixtureLoan): FixtureLoan => ({ ...l, bids: Array.from({ length: 9 }, (_, i) => ({ ...l.bids[i % l.bids.length], ref: { txHash: String(i).repeat(64), outputIndex: 0 } })) });
    const { query, loan } = queryFor("bidding", { patch: nine });
    mount(query, loan.loanId, null);
    expect(await screen.findByText("9 sealed bids")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Rate histogram" })).not.toBeInTheDocument();
    expect(screen.getByTestId("phase-announce")).toHaveTextContent("Bidding is open");
  });

  it("shows the histogram once reveal opens", async () => {
    const { query, loan } = queryFor("revealing");
    mount(query, loan.loanId, null);
    expect(await screen.findByRole("img", { name: "Rate histogram" })).toBeInTheDocument();
    expect(screen.getByText(/The gilt line is where the auction would clear now/)).toBeInTheDocument();
  });

  it("reveal_rejects_salt_that_does_not_match_commitment", async () => {
    const { query, loan } = queryFor("revealing");
    const target = loan.bids.find((b) => b.datum.state.kind === "Sealed")!;
    const user = userEvent.setup();
    const { session } = mount(query, loan.loanId, target.datum.owner.hash);
    const backup = { gilt: "bid-backup", version: 1, loanId: loan.loanId, bids: [{ loanId: loan.loanId, outRef: target.ref, rateBps: 760, salt: "b".repeat(64), nonce: 0 }] };
    await user.upload(await screen.findByLabelText("Bid backup file"), new File([JSON.stringify(backup)], "backup.json", { type: "application/json" }));
    expect(await screen.findByText("Restored 1 bid from the file.")).toBeInTheDocument();
    const reveal = screen.getByRole("button", { name: "Reveal my bids" });
    await waitFor(() => expect(reveal).toBeEnabled());
    await user.click(reveal);
    expect(await screen.findByRole("alert")).toHaveTextContent(`This backup does not match bid ${shortHash(target.ref.txHash)}. Re-derive from your wallet.`);
    expect(session!.reveal).not.toHaveBeenCalled();
  });

  it("countdown_uses_chain_time_not_browser_clock", async () => {
    const owner = (l: FixtureLoan) => l.bids[0].datum.owner.hash;
    const first = queryFor("bidding", { tip: fixtures.bidding.loans.find((l) => l.name === "bidding")!.auction.datum.terms.commitDeadline - HOUR });
    const deadline = first.loan.auction.datum.terms.commitDeadline;
    vi.spyOn(Date, "now").mockReturnValue(deadline + HOUR); // the laptop clock is an hour past the deadline
    const a = mount(first.query, first.loan.loanId, owner(first.loan));
    const commitButton = await screen.findByRole("button", { name: "Commit 1 bid" });
    await waitFor(() => expect(commitButton).toBeEnabled()); // session loaded
    expect(screen.getByRole("button", { name: "Reveal my bids" })).toBeDisabled();
    a.unmount();

    const later = queryFor("bidding", { tip: deadline + HOUR });
    mount(later.query, later.loan.loanId, owner(later.loan));
    await waitFor(() => expect(screen.getByRole("button", { name: "Reveal my bids" })).toBeEnabled());
  });

  it("cleared_view_marks_wins_and_offers_fund_or_refund", async () => {
    const open = (l: FixtureLoan): FixtureLoan => {
      const phase = l.auction.datum.phase;
      return phase.kind === "Settled" ? { ...l, auction: { ...l.auction, datum: { ...l.auction.datum, phase: { ...phase, loanStart: TIP_TIME + DAY } } } } : l;
    };
    const user = userEvent.setup();
    const won = queryFor("cleared", { patch: open });
    const a = mount(won.query, won.loan.loanId, won.loan.bids[0].datum.owner.hash);
    expect(await screen.findByText(/Cleared at 7\.25%/)).toBeInTheDocument();
    expect(await screen.findByText("Won at 6.50%")).toBeInTheDocument();
    expect(screen.getByTestId("win-stamp")).toBeInTheDocument();
    const fund = screen.getByRole("button", { name: "Fund bid" });
    await waitFor(() => expect(fund).toBeEnabled());
    await user.click(fund);
    await waitFor(() => expect((a.session!.fund as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(won.loan.bids[0].ref));
    a.unmount();

    const lost = queryFor("cleared", { patch: open });
    const b = mount(lost.query, lost.loan.loanId, lost.loan.bids[4].datum.owner.hash);
    expect(await screen.findByText("Lost at 8.00%")).toBeInTheDocument();
    expect(screen.queryByTestId("win-stamp")).not.toBeInTheDocument();
    const refund = screen.getByRole("button", { name: "Refund bid" });
    await waitFor(() => expect(refund).toBeEnabled());
    await user.click(refund);
    await waitFor(() => expect((b.session!.refund as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(lost.loan.bids[4].ref));
  });

  it("borrower_sees_cancel_before_commit_deadline_and_close_after_reveal_deadline", async () => {
    const bidding = queryFor("bidding");
    const user = userEvent.setup();
    const a = mount(bidding.query, bidding.loan.loanId, bidding.loan.auction.datum.terms.borrower.hash);
    const cancel = await screen.findByRole("button", { name: "Cancel auction" });
    await waitFor(() => expect(cancel).toBeEnabled());
    expect(screen.queryByRole("button", { name: "Close auction" })).not.toBeInTheDocument();
    await user.click(cancel);
    await waitFor(() => expect(a.session!.cancel).toHaveBeenCalledWith(bidding.loan.loanId));
    a.unmount();

    const early = queryFor("revealing");
    const b = mount(early.query, early.loan.loanId, early.loan.auction.datum.terms.borrower.hash);
    const closeEarly = await screen.findByRole("button", { name: "Close auction" });
    expect(closeEarly).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Cancel auction" })).not.toBeInTheDocument();
    b.unmount();

    const rv = fixtures.revealing.loans.find((l) => l.name === "revealing")!;
    const late = queryFor("revealing", { tip: rv.auction.datum.terms.revealDeadline + HOUR });
    const c = mount(late.query, late.loan.loanId, late.loan.auction.datum.terms.borrower.hash);
    const close = await screen.findByRole("button", { name: "Close auction" });
    await waitFor(() => expect(close).toBeEnabled());
    await user.click(close);
    await waitFor(() => expect(c.session!.close).toHaveBeenCalledWith(late.loan.loanId));
  });
});
