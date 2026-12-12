import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { coupon, due } from "gilt-off-chain/browser";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("./chain", () => ({ openBorrowSession: async () => mocks.session, loadBounds: async () => (await import("./terms")).EXAMPLE_BOUNDS }));

import { TxToasts } from "../../app/TxToasts";
import { fixtureQuery, fixtures } from "../../fixtures";
import { bech32Encode } from "../../lib/address";
import { formatAdaShort } from "../../lib/format";
import { QueryContext } from "../../lib/query-context";
import { WalletContext } from "../../lib/wallet-context";
import BorrowPage from "./BorrowPage";
import type { BorrowSession } from "./chain";

const POLICY = "ab".repeat(28);
const scriptAddr = bech32Encode("addr_test", [0x70, ...Array.from({ length: 28 }, () => 0x11)]);
const keyAddr = bech32Encode("addr_test", [0x60, ...Array.from({ length: 28 }, () => 0x22)]);

function makeSession(): BorrowSession {
  return {
    keyHash: "22".repeat(28),
    address: keyAddr,
    assets: vi.fn(async () => [{ policy: POLICY, name: "4e4954", quantity: 5_000n }]),
    readProposal: vi.fn(async (ref) => ({ ref, nft: `${"cd".repeat(28)}50524f50` })),
    create: vi.fn(async () => ({ txHash: "ee".repeat(32), loanId: "f".repeat(64) })),
  };
}

function mount(connected = true) {
  mocks.session = connected ? makeSession() : null;
  const world = fixtures.bidding;
  const noop = async () => {};
  const wallet = connected ? ({ status: "connected", name: "eternl", networkId: 0 } as const) : ({ status: "disconnected" } as const);
  render(
    <MemoryRouter initialEntries={["/borrow"]}>
      <QueryContext.Provider value={{ query: fixtureQuery(world), mode: "fixture" }}>
        <WalletContext.Provider value={{ ...wallet, connect: noop, disconnect: () => {} }}>
          <TxToasts>
            {(<Routes><Route path="/borrow" element={<BorrowPage />} /></Routes>) as ReactNode}
          </TxToasts>
        </WalletContext.Provider>
      </QueryContext.Provider>
    </MemoryRouter>,
  );
  return mocks.session as BorrowSession | null;
}

const field = (re: RegExp) => screen.getByLabelText(re);
async function set(user: ReturnType<typeof userEvent.setup>, re: RegExp, value: string) {
  const el = field(re);
  await user.clear(el);
  if (value) await user.type(el, value);
}
const next = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: /^next/i }));

async function toCollateral(user: ReturnType<typeof userEvent.setup>) {
  await next(user);
  await screen.findByRole("heading", { name: /collateral/i, level: 2 });
}

async function fillCollateral(user: ReturnType<typeof userEvent.setup>) {
  await set(user, /policy id/i, POLICY);
  await set(user, /asset name/i, "4e4954");
  await set(user, /quantity/i, "2000");
}

beforeEach(() => vi.clearAllMocks());

describe("borrow page", () => {
  it("terms_show_protocol_bounds_inline", async () => {
    const user = userEvent.setup();
    mount();
    // The bound is visible before the field is touched.
    expect(screen.getAllByText(/protocol minimum: 1 hour/i).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/multiple of 0\.25%, up to 100\.00%/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^next/i })).toBeEnabled();

    await set(user, /reveal window/i, "0.5");
    expect(screen.getByText(/below the protocol minimum of 1 hour/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^next/i })).toBeDisabled();

    await set(user, /reveal window/i, "24");
    await set(user, /maximum rate/i, "8.10");
    expect(screen.getByText(/round to a multiple of 0\.25%/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^next/i })).toBeDisabled();
  });

  it("collateral_ratio_uses_user_price_and_is_labelled", async () => {
    const user = userEvent.setup();
    mount();
    await set(user, /lot size/i, "100");
    await set(user, /target lots/i, "4");
    await set(user, /minimum fill/i, "2");
    await toCollateral(user);
    expect(screen.getByText("Your price, not an oracle")).toBeInTheDocument();
    await fillCollateral(user);
    expect(screen.getByRole("button", { name: /^next/i })).toBeEnabled();
    expect(screen.queryByRole("img", { name: /collateral ratio/i })).toBeNull();
    await set(user, /price of one unit/i, "0.25");
    // 2000 units x 0.25 = 500; principal 4 x 100 = 400; 125%.
    expect(await screen.findByRole("img", { name: /collateral ratio 125%/i })).toBeInTheDocument();
    await set(user, /price of one unit/i, "0.5");
    expect(await screen.findByRole("img", { name: /collateral ratio 250%/i })).toBeInTheDocument();
  });

  it("schedule_matches_due_k", async () => {
    const user = userEvent.setup();
    mount();
    await set(user, /lot size/i, "1000");
    await set(user, /target lots/i, "5");
    await set(user, /minimum fill/i, "3");
    await set(user, /maximum rate/i, "7.50");
    await set(user, /number of periods/i, "4");
    await set(user, /days per period/i, "30");
    await toCollateral(user);
    await fillCollateral(user);
    await next(user);
    await screen.findByRole("heading", { name: /review/i, level: 2 });
    const rows = within(screen.getByRole("table", { name: /cumulative amount due/i })).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    const lot = 1_000_000_000n;
    const c = coupon(lot, 750, BigInt(30 * 86_400_000));
    rows.forEach((row, i) => {
      expect(within(row).getByText(formatAdaShort(due(i + 1, 4, 5, c, lot)))).toBeInTheDocument();
    });
  });

  it("refuses_smart_wallet_script_hash_as_payout", async () => {
    const user = userEvent.setup();
    mount();
    await toCollateral(user);
    await fillCollateral(user);
    await next(user);
    await screen.findByRole("heading", { name: /review/i, level: 2 });
    await user.click(screen.getByRole("radio", { name: /smart wallet/i }));
    await user.type(screen.getByLabelText(/smart wallet address/i), scriptAddr);
    await user.clear(screen.getByLabelText(/payout address/i));
    await user.type(screen.getByLabelText(/payout address/i), scriptAddr);
    expect(await screen.findByText(/use the council address, then sweep to the wallet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create auction/i })).toBeDisabled();
  });

  it("dao_auth_reads_proposal_from_pasted_outref", async () => {
    const user = userEvent.setup();
    const session = mount()!;
    await toCollateral(user);
    await fillCollateral(user);
    await next(user);
    await screen.findByRole("heading", { name: /review/i, level: 2 });
    await user.click(screen.getByRole("radio", { name: /dao/i }));
    await user.type(screen.getByLabelText(/proposal output/i), `${"9a".repeat(32)}#2`);
    await user.click(screen.getByRole("button", { name: /read proposal/i }));
    await waitFor(() => expect(session.readProposal).toHaveBeenCalledWith({ txHash: "9a".repeat(32), outputIndex: 2 }));
    expect(await screen.findByText(/proposal found/i)).toBeInTheDocument();
  });

  it("create_passes_display_name_metadata", async () => {
    const user = userEvent.setup();
    const session = mount()!;
    await set(user, /name shown to bidders/i, "Bridge fund");
    await toCollateral(user);
    await fillCollateral(user);
    await next(user);
    await screen.findByRole("heading", { name: /review/i, level: 2 });
    await waitFor(() => expect(screen.getByRole("button", { name: /create auction/i })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: /create auction/i }));
    await waitFor(() => expect(session.create).toHaveBeenCalledTimes(1));
    const arg = (session.create as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(arg.display).toEqual({ name: "Bridge fund" });
    expect(arg.auth).toEqual({ kind: "key" });
    expect(arg.collateral).toEqual({ policy: POLICY, name: "4e4954", quantity: 2000n });
    expect(await screen.findByRole("link", { name: /open the auction/i })).toHaveAttribute("href", `/auction/${"f".repeat(64)}`);
  });

  it("create_needs_a_preprod_wallet", async () => {
    const user = userEvent.setup();
    mount(false);
    await toCollateral(user);
    await fillCollateral(user);
    await next(user);
    await screen.findByRole("heading", { name: /review/i, level: 2 });
    expect(screen.getByRole("button", { name: /create auction/i })).toBeDisabled();
    expect(screen.getAllByText(/connect a preprod wallet/i).length).toBeGreaterThan(0);
  });
});
