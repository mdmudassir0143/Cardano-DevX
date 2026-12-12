import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { due, type GiltQuery } from "gilt-off-chain/browser";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("./chain", () => ({ openLoanSession: async () => mocks.session }));

import { TxToasts } from "../../app/TxToasts";
import { fixtureQuery, fixtures, TIP_TIME, type FixtureLoan, type FixtureName } from "../../fixtures";
import { DAY } from "../../fixtures/phases";
import { bech32Encode } from "../../lib/address";
import { formatAda } from "../../lib/format";
import { QueryContext } from "../../lib/query-context";
import { WalletContext } from "../../lib/wallet-context";
import type { LoanSession } from "./chain";
import LoanPage from "./LoanPage";
import { collateralHeld, loanModel, paidVsDueRows, recoverShare } from "./model";

const hex = (h: string) => h.match(/../g)!.map((x) => parseInt(x, 16));
const stakeOf = (hash: string) => bech32Encode("stake_test", [0xe0, ...hex(hash)]);

function makeSession(keyHash: string): LoanSession {
  const done = async () => ({ txHash: "ee".repeat(32) });
  return { keyHash, address: "addr_test1q", repay: vi.fn(done), claim: vi.fn(done), graduate: vi.fn(done), redeem: vi.fn(done), release: vi.fn(done), triggerDefault: vi.fn(done), recover: vi.fn(done), transfer: vi.fn(done) };
}

type Patch = (l: FixtureLoan) => FixtureLoan;
function queryFor(name: FixtureName, opts: { tip?: number; patch?: Patch } = {}): { query: GiltQuery; loan: FixtureLoan } {
  const w = fixtures[name];
  const loans = w.loans.map((l) => (l.loanId === w.focusLoanId && opts.patch ? opts.patch(l) : l));
  const base = fixtureQuery({ ...w, loans });
  return { query: { ...base, tipTime: async () => opts.tip ?? TIP_TIME }, loan: loans.find((l) => l.loanId === w.focusLoanId)! };
}

function mount(query: GiltQuery, loanId: string, who: { keyHash: string; stake?: string } | null, wrap: (c: ReactNode) => ReactNode = (c) => c) {
  mocks.session = who ? makeSession(who.keyHash) : null;
  const noop = async () => {};
  const wallet = who ? ({ status: "connected", name: "eternl", networkId: 0, ...(who.stake ? { rewardAddress: stakeOf(who.stake) } : {}) } as const) : ({ status: "disconnected" } as const);
  render(
    <MemoryRouter initialEntries={[`/loan/${loanId}`]}>
      <QueryContext.Provider value={{ query, mode: "fixture" }}>
        <WalletContext.Provider value={{ ...wallet, connect: noop, disconnect: () => {} }}>
          <TxToasts>{wrap(<Routes><Route path="/loan/:loanId" element={<LoanPage />} /></Routes>)}</TxToasts>
        </WalletContext.Provider>
      </QueryContext.Provider>
    </MemoryRouter>,
  );
  return mocks.session as LoanSession | null;
}

const tab = (name: string) => screen.findByRole("tab", { name });
const borrowerOf = (l: FixtureLoan) => l.auction.datum.terms.borrower.hash;

beforeEach(() => localStorage.clear());

describe("loan page", () => {
  it("repay_is_capped_at_due_with_funded_lots", async () => {
    // Quay Collective: 4 lots accepted, 2 funded. The cap follows the funded count.
    const { query, loan } = queryFor("cleared");
    const t = loan.auction.datum.terms;
    const p = loan.auction.datum.phase;
    if (p.kind !== "Settled") throw new Error("fixture");
    const fundedCap = due(t.periods, t.periods, 2, p.coupon, t.lot);
    expect(p.accepted).toBe(4);
    expect(fundedCap).toBeLessThan(due(t.periods, t.periods, 4, p.coupon, t.lot));

    const session = mount(query, loan.loanId, { keyHash: "ab".repeat(28) })!;
    expect(await screen.findByTestId("repay-cap")).toHaveTextContent(formatAda(fundedCap));
    const input = await screen.findByLabelText(/amount to repay/i);
    await userEvent.type(input, "99999999");
    expect(screen.getByRole("alert")).toHaveTextContent(`Pay ${formatAda(fundedCap)} or less`);
    const repay = screen.getByRole("button", { name: "Repay" });
    await waitFor(() => expect(repay).toBeDisabled());
    await userEvent.click(screen.getByRole("button", { name: /pay the full/i }));
    await waitFor(() => expect(repay).toBeEnabled());
    await userEvent.click(repay);
    await waitFor(() => expect(session.repay).toHaveBeenCalledWith(loan.loanId, fundedCap));
  });

  it("repay_disabled_after_release_with_reason", async () => {
    const { query, loan } = queryFor("released");
    mount(query, loan.loanId, { keyHash: borrowerOf(loan) });
    expect(await screen.findByTestId("repay-reason")).toHaveTextContent(/collateral was released.*closed/i);
    expect(screen.queryByRole("button", { name: "Repay" })).not.toBeInTheDocument();
    expect(screen.getByTestId("loan-status")).toHaveTextContent("Released");
  });

  it("paid_vs_due_uses_funded_lots_and_shades_grace", async () => {
    const { query, loan } = queryFor("late");
    const t = loan.auction.datum.terms;
    const p = loan.auction.datum.phase;
    if (p.kind !== "Settled") throw new Error("fixture");
    mount(query, loan.loanId, null);
    // Due follows the funded count in every row.
    for (let k = 1; k <= t.periods; k++) {
      expect(await screen.findByTestId(`due-${k}`)).toHaveTextContent(formatAda(due(k, t.periods, loan.funded, p.coupon, t.lot)));
    }
    // One step is past due and underpaid: its row says so, and the page status is Late.
    expect(screen.getByTestId("paid-2")).toHaveTextContent(/in grace, underpaid/);
    expect(screen.getByTestId("paid-1")).not.toHaveTextContent(/grace/);
    expect(screen.getByTestId("loan-status")).toHaveTextContent("Late");
    // The pure rows agree.
    const m = loanModel({ auction: loan.auction, ...(loan.vault ? { vault: loan.vault } : {}), ...(loan.collateral ? { collateral: loan.collateral } : {}) }, TIP_TIME)!;
    expect(paidVsDueRows(m, TIP_TIME).filter((r) => r.grace).map((r) => r.step)).toEqual([2]);
  });

  it("recover_shows_share_before_signing", async () => {
    const patch: Patch = (l) => {
      const c = l.collateral!;
      return { ...l, collateral: { ...c, utxo: { ...c.utxo, output: { ...c.utxo.output, amount: c.utxo.output.amount.map((a) => (a.unit.length > 20 ? { ...a, quantity: "10003" } : a)) } } } };
    };
    const { query, loan } = queryFor("defaulted", { patch });
    expect(recoverShare(10_003n, 4)).toBe(2500n);
    expect(collateralHeld({ auction: loan.auction, collateral: loan.collateral! })).toBe(10_003n);
    const holder = loan.certs[0]!.holder.hash;
    const session = mount(query, loan.loanId, { keyHash: "ab".repeat(28), stake: holder })!;
    await userEvent.click(await tab("Collateral"));
    expect(await screen.findByTestId("recover-share-0")).toHaveTextContent("You receive 2,500");
    expect(session.recover).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Recover" }));
    await waitFor(() => expect(session.recover).toHaveBeenCalledWith(loan.certs[0]!.ref));
  });

  it("trigger_default_only_when_overdue", async () => {
    // Osier Works is past a due date but inside the grace period.
    const early = queryFor("late");
    mount(early.query, early.loan.loanId, { keyHash: "ab".repeat(28) });
    await userEvent.click(await tab("Collateral"));
    const trigger = await screen.findByRole("button", { name: /hold to trigger default/i });
    await waitFor(() => expect(trigger).toBeDisabled());
    expect(screen.getByText(/inside its grace period/i)).toBeInTheDocument();
  });

  it("trigger_default_enables_after_the_grace_on_chain_time", async () => {
    const t = queryFor("late", { tip: TIP_TIME + 2 * DAY });
    mount(t.query, t.loan.loanId, { keyHash: "ab".repeat(28) });
    await userEvent.click(await tab("Collateral"));
    const trigger = await screen.findByRole("button", { name: /hold to trigger default/i });
    await waitFor(() => expect(trigger).toBeEnabled());
  });

  it("irreversible_actions_need_hold_to_confirm", async () => {
    const { query, loan } = queryFor("repaid");
    const session = mount(query, loan.loanId, { keyHash: borrowerOf(loan) })!;
    await userEvent.click(await tab("Collateral"));
    const release = await screen.findByRole("button", { name: /hold to release/i });
    await waitFor(() => expect(release).toBeEnabled());
    // A plain click, and a hold cut short, send nothing.
    await userEvent.click(release);
    fireEvent.keyDown(release, { key: " " });
    await new Promise((r) => setTimeout(r, 300));
    fireEvent.keyUp(release, { key: " " });
    await new Promise((r) => setTimeout(r, 1400));
    expect(session.release).not.toHaveBeenCalled();
    // Held for the full duration, it goes.
    fireEvent.keyDown(release, { key: " " });
    await waitFor(() => expect(session.release).toHaveBeenCalledWith(loan.loanId), { timeout: 3000 });
  });

  it("certificate_transfer_preserves_loan_and_asks_for_stake_address", async () => {
    const { query, loan } = queryFor("onSchedule");
    const cert = loan.certs[0]!;
    const session = mount(query, loan.loanId, { keyHash: "ab".repeat(28), stake: cert.holder.hash })!;
    await userEvent.click(await tab("Certificates"));
    await userEvent.click(await screen.findByRole("button", { name: /open certificate/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/one lot of loan/i)).toHaveTextContent(loan.loanId.slice(0, 4));
    const input = within(dialog).getByLabelText("Recipient stake address");
    // A payment address is refused with what to paste instead.
    await userEvent.type(input, bech32Encode("addr_test", [0x00, ...hex("11".repeat(28)), ...hex("22".repeat(28))]));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/not a stake address/i);
    expect(within(dialog).getByRole("button", { name: "Transfer" })).toBeDisabled();
    const to = "cd".repeat(28);
    await userEvent.clear(input);
    await userEvent.type(input, stakeOf(to));
    await userEvent.click(within(dialog).getByRole("button", { name: "Transfer" }));
    await waitFor(() => expect(session.transfer).toHaveBeenCalledWith(cert.ref, to));
  });
});
