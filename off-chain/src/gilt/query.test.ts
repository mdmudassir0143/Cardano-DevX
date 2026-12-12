// Chain queries (query.ts) over the in-memory chain, the CIP-20 display name
// on CreateAuction, and the browser entry's import graph.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { scriptAddressOf } from "@contracts-library/meshjs";
import { type BuiltTxData, type IFetcher, serializeData } from "@meshsdk/core";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { envFor, fakeDeployment, fundedWallet, MockChain, type Clock, withCoreState } from "../test-support/chain.js";
import { record } from "../test-support/history.js";
import { closeAuction, commitBids, createAuction, type OneShot, revealBids, type TermsInput } from "./auction.js";
import { auctionActionToData, bidDatumToData, parseAuctionAction } from "./datum.js";
import type { GiltDeployment } from "./deploy.js";
import { certAddress, claimCoupon, fundWinner } from "./loan.js";
import { coupon as couponOf } from "./math.js";
import { blockfrostHistory, createQuery, type GiltQuery, koiosHistory, MemoryHistory } from "./query.js";
import { ALL_REF_SCRIPTS, type ChainEnv, publishRefScripts, type Wallet } from "./tx.js";

const COLL_POLICY = "c0".repeat(28);
const COLL_NAME = "636f6c6c";
const COLL_UNIT = COLL_POLICY + COLL_NAME;
const COLL_QTY = 10_003n;
const LOT = 100_000_000n;
const T0 = 1_700_000_100_000;
const DAY = 86_400_000;
const COMMIT = T0 + 120_000;
const REVEAL = COMMIT + 120_000;
const LOAN_START = REVEAL + 60_000;
const salt = (n: number) => n.toString(16).padStart(2, "0").repeat(32);

const terms = (over: Partial<TermsInput> = {}): TermsInput => ({
  lot: LOT,
  targetLots: 2,
  minFillLots: 1,
  maxRateBps: 2000,
  intervalMs: DAY,
  periods: 2,
  graceMs: 3_600_000,
  fundingWindowMs: 60_000,
  commitDeadline: COMMIT,
  revealDeadline: REVEAL,
  collateral: { policy: COLL_POLICY, name: COLL_NAME, quantity: COLL_QTY },
  ...over,
});

interface World {
  chain: MockChain;
  clock: Clock;
  env: ChainEnv;
  d: GiltDeployment;
  history: MemoryHistory;
  q: GiltQuery;
  borrower: Wallet;
  l1: Wallet;
  l2: Wallet;
  l3: Wallet;
  keeper: Wallet;
  /** Apply a built transaction to the chain and record it in the history at the clock's time. */
  apply(built: BuiltTxData): void;
}

async function world(): Promise<World> {
  const chain = new MockChain();
  const clock = { now: T0 };
  const env = envFor(chain, clock);
  let d = withCoreState(chain, fakeDeployment(chain));
  const borrower = fundedWallet(chain, "b0".repeat(28), { [COLL_UNIT]: COLL_QTY });
  const l1 = fundedWallet(chain, "11".repeat(28));
  const l2 = fundedWallet(chain, "12".repeat(28));
  const l3 = fundedWallet(chain, "13".repeat(28));
  const keeper = fundedWallet(chain, "4b".repeat(28));
  const pub = await publishRefScripts(d, keeper, env, ALL_REF_SCRIPTS);
  for (const tx of pub.txs) chain.apply(tx);
  d = { ...d, refScripts: pub.refScripts };
  const history = new MemoryHistory();
  let tick = 0;
  const apply = (built: BuiltTxData) => {
    chain.apply(built);
    // Distinct, increasing inclusion times (several txs share one clock reading).
    record(history, built, clock.now + tick++);
  };
  const q = createQuery(d, { fetcher: chain as unknown as IFetcher, network: "devnet", history });
  return { chain, clock, env, d, history, q, borrower, l1, l2, l3, keeper, apply };
}

/** Create (with a display name), commit one bid each, reveal all three; l1 @ 500 and l2 @ 800 win. */
async function revealed(w: World): Promise<{ loanId: string; bids: OneShot[] }> {
  const c = await createAuction(w.d, w.borrower, { ...terms(), display: { name: "Ministry of Bridges", url: "https://bridges.example" } }, { kind: "key" }, w.env);
  w.apply(c.built);
  const loanId = c.loanId;
  w.clock.now = T0 + 10_000;
  const plan: [Wallet, number, number][] = [
    [w.l1, 500, 1],
    [w.l2, 800, 2],
    [w.l3, 1500, 3],
  ];
  const refs: OneShot[] = [];
  for (const [wal, rateBps, n] of plan) {
    const r = await commitBids(w.d, wal, loanId, [{ rateBps, salt: salt(n) }], w.env);
    w.apply(r.built);
    refs.push(r.outRefs[0]);
  }
  w.clock.now = COMMIT + 10_000;
  const bidAddr = scriptAddressOf(w.d.scripts.hashes.bid, 0);
  const out: OneShot[] = [];
  for (const [i, [wal, rateBps, n]] of plan.entries()) {
    const r = await revealBids(w.d, wal, loanId, [{ outRef: refs[i], rateBps, salt: salt(n) }], w.env);
    w.apply(r.built);
    const o = r.built.outputs.find((x) => x.address === bidAddr)!;
    out.push({ txHash: o.txHash, outputIndex: o.outputIndex });
  }
  return { loanId, bids: out };
}

describe("chain queries (in-memory chain and history)", () => {
  let w: World;
  beforeEach(async () => {
    w = await world();
  });

  it("listAuctions_returns_only_utxos_holding_an_auction_nft", async () => {
    const c = await createAuction(w.d, w.borrower, { ...terms(), display: { name: "Ministry of Bridges" } }, { kind: "key" }, w.env);
    w.apply(c.built);
    // A stray UTxO at the auction address carrying a copy of the datum but no NFT.
    const auctionAddr = scriptAddressOf(w.d.scripts.hashes.auction, 0);
    const real = w.chain.at(auctionAddr)[0];
    w.chain.mint(auctionAddr, { lovelace: 3_000_000n }, real.output.plutusData);
    w.chain.mint(auctionAddr, { lovelace: 3_000_000n });

    const list = await w.q.listAuctions();
    expect(list).toHaveLength(1);
    expect(list[0].loanId).toBe(c.loanId);
    expect(list[0].auction.utxo.input).toEqual(real.input);
    expect(list[0].auction.datum.phase).toEqual({ kind: "Bidding" });
    expect(list[0].borrower).toEqual({ kind: "key", hash: w.borrower.keyHash });
    expect(list[0].display).toEqual({ name: "Ministry of Bridges" });
  });

  it("listAuctions_survives_failing_history_lookups_and_caches_displays", async () => {
    const c = await createAuction(w.d, w.borrower, { ...terms(), display: { name: "Ministry of Bridges" } }, { kind: "key" }, w.env);
    w.apply(c.built);
    let fail = true;
    let calls = 0;
    const flaky = {
      assetTxs: (u: string) => {
        calls++;
        if (fail) return Promise.reject(new Error("429 rate limited"));
        return w.history.assetTxs(u);
      },
      redeemers: (t: string) => w.history.redeemers(t),
      message: (t: string) => w.history.message(t),
      tipTime: () => w.history.tipTime(),
    };
    const q = createQuery(w.d, { fetcher: w.chain as unknown as IFetcher, network: "devnet", history: flaky });
    const down = await q.listAuctions();
    expect(down).toHaveLength(1);
    expect(down[0].display).toBeUndefined();
    fail = false;
    expect((await q.listAuctions())[0].display).toEqual({ name: "Ministry of Bridges" });
    const before = calls;
    expect((await q.listAuctions())[0].display).toEqual({ name: "Ministry of Bridges" });
    expect(calls).toBe(before); // cached per loan id
  });

  it("readLoan_and_bidsOf_read_the_loan_state", async () => {
    const { loanId } = await revealed(w);
    const before = await w.q.readLoan(loanId);
    expect(before.auction.datum.phase.kind).toBe("Revealing");
    expect(before.vault).toBeUndefined();
    expect(before.collateral).toBeUndefined();
    expect((await w.q.bidsOf(loanId)).map((b) => b.datum.state.kind)).toEqual(["Revealed", "Revealed", "Revealed"]);
    w.clock.now = REVEAL + 10_000;
    w.apply((await closeAuction(w.d, w.keeper, loanId, w.env)).built);
    const after = await w.q.readLoan(loanId);
    expect(after.auction.datum.phase.kind).toBe("Settled");
    expect(after.vault?.datum).toEqual({ loanId, paid: 0n });
    expect(after.collateral?.datum.phase).toEqual({ kind: "Locked", funded: 0 });
    await expect(w.q.readLoan("ab".repeat(28))).rejects.toThrow(/not found/);
  });

  it("bidsByOwner_filters_by_datum_owner", async () => {
    const c = await createAuction(w.d, w.borrower, terms(), { kind: "key" }, w.env);
    w.apply(c.built);
    w.clock.now = T0 + 10_000;
    for (const [wal, rate, n] of [[w.l1, 500, 1], [w.l2, 800, 2]] as const) {
      w.apply((await commitBids(w.d, wal, c.loanId, [{ rateBps: rate, salt: salt(n) }], w.env)).built);
    }
    // l1's datum on a UTxO without the bid token: not a bid.
    const bidAddr = scriptAddressOf(w.d.scripts.hashes.bid, 0);
    const own = w.chain.at(bidAddr).find((u) => u.output.plutusData && u.output.amount.length > 1)!;
    w.chain.mint(bidAddr, { lovelace: LOT }, own.output.plutusData);

    const mine = await w.q.bidsByOwner({ kind: "key", hash: w.l1.keyHash });
    expect(mine).toHaveLength(1);
    expect(mine[0].datum.owner).toEqual({ kind: "key", hash: w.l1.keyHash });
    expect(mine[0].datum.loanId).toBe(c.loanId);
    expect(mine[0].datum.state.kind).toBe("Sealed");
    expect(mine[0].lovelace).toBeGreaterThanOrEqual(LOT);
    expect(await w.q.bidsByOwner({ kind: "key", hash: w.l3.keyHash })).toEqual([]);
    expect(await w.q.bidsOf(c.loanId)).toHaveLength(2);
  });

  it("certsByHolder_filters_by_stake_credential_and_parses_step", async () => {
    const { loanId, bids } = await revealed(w);
    w.clock.now = REVEAL + 10_000;
    w.apply((await closeAuction(w.d, w.keeper, loanId, w.env)).built);
    const f1 = await fundWinner(w.d, w.keeper, bids[0], w.env);
    w.apply(f1.built);
    w.apply((await fundWinner(w.d, w.keeper, bids[1], w.env)).built);

    const l1 = { kind: "key" as const, hash: w.l1.keyHash };
    const certs = await w.q.certsByHolder(l1);
    expect(certs).toHaveLength(1);
    expect(certs[0].step).toBe(0);
    expect(certs[0].holder).toEqual(l1);
    expect(certs[0].datum.loanId).toBe(loanId);
    expect(certs[0].datum.start).toBe(LOAN_START);
    expect(await w.q.certsByHolder({ kind: "key", hash: w.l3.keyHash })).toEqual([]);
    // A stray UTxO at l1's certificate address with a copy of the datum but no certificate token: not a certificate.
    const realCert = w.chain.at(certAddress(w.d, l1, 0))[0];
    w.chain.mint(certAddress(w.d, l1, 0), { lovelace: 3_000_000n }, realCert.output.plutusData);
    expect(await w.q.certsByHolder(l1)).toHaveLength(1);

    // Claim the first coupon: the certificate moves to step 1 and l1 holds one coupon.
    w.clock.now = LOAN_START + DAY;
    w.apply((await claimCoupon(w.d, w.l1, certs[0].ref, w.env)).built);
    const next = await w.q.certsByHolder(l1);
    expect(next.map((c) => c.step)).toEqual([1]);
    const settled = (await w.q.readLoan(loanId)).auction.datum.phase;
    if (settled.kind !== "Settled") throw new Error("not settled");
    expect(await w.q.couponsOf(w.l1.address)).toEqual([{ loanId, amount: settled.coupon, qty: 1n }]);
    expect(settled.coupon).toBe(couponOf(LOT, 800, BigInt(DAY)));
    expect(await w.q.couponsOf(w.l2.address)).toEqual([]);
  });

  it("loanActivity_decodes_events_in_time_order", async () => {
    const { loanId, bids } = await revealed(w);
    w.clock.now = REVEAL + 10_000;
    w.apply((await closeAuction(w.d, w.keeper, loanId, w.env)).built);
    w.apply((await fundWinner(w.d, w.keeper, bids[0], w.env)).built);
    // A transaction touching the auction NFT whose redeemers run no Gilt script: omitted, not guessed.
    const unit = w.d.scripts.hashes.auction + "61" + loanId;
    w.history.add({
      txHash: "99".repeat(32),
      time: T0 + 5,
      units: [unit],
      redeemers: [{ purpose: "spend", scriptHash: "77".repeat(28), data: serializeData(auctionActionToData({ kind: "Close" })) }],
    });
    // A Gilt script redeemer that does not parse as its type: omitted too.
    w.history.add({
      txHash: "98".repeat(32),
      time: T0 + 6,
      units: [unit],
      redeemers: [{ purpose: "spend", scriptHash: w.d.scripts.hashes.auction, data: serializeData(bidDatumToData({ loanId, owner: { kind: "key", hash: w.l1.keyHash }, refund: w.l1.address, state: { kind: "Sealed", commitment: "00".repeat(28) } })) }],
    });

    const events = await w.q.loanActivity(loanId);
    expect(events.map((e) => e.kind)).toEqual(["create", "commit", "commit", "commit", "reveal", "reveal", "reveal", "close", "fund"]);
    const times = events.map((e) => e.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(events.map((e) => e.txHash)).size).toBe(events.length);
    expect(events.some((e) => e.txHash === "99".repeat(32) || e.txHash === "98".repeat(32))).toBe(false);
  });

  it("tipTime_reads_the_history_tip", async () => {
    w.history.tip = T0 + 42_000;
    expect(await w.q.tipTime()).toBe(T0 + 42_000);
  });
});

describe("CreateAuction display metadata", () => {
  it("createAuction_attaches_cip20_display_name", async () => {
    const w = await world();
    const c = await createAuction(w.d, w.borrower, { ...terms(), display: { name: "Ministry of Bridges", url: "https://bridges.example/loan" } }, { kind: "key" }, w.env);
    const meta = (c.built.prototype as unknown as { auxiliary_data?: { metadata?: Record<string, unknown> } }).auxiliary_data?.metadata;
    expect(meta?.["674"]).toEqual({
      type: "MAP",
      value: [
        [
          { type: "STRING", value: "msg" },
          {
            type: "LIST",
            value: [
              { type: "STRING", value: "Gilt: Ministry of Bridges" },
              { type: "STRING", value: "https://bridges.example/loan" },
            ],
          },
        ],
      ],
    });
    // No display, no metadata.
    const plain = await createAuction(w.d, w.borrower, terms(), { kind: "key" }, w.env);
    expect((plain.built.prototype as unknown as { auxiliary_data?: unknown }).auxiliary_data ?? null).toBeNull();
    // A line that would not fit one 64-byte metadata string is refused, not split.
    await expect(createAuction(w.d, w.borrower, { ...terms(), display: { name: "x".repeat(59) } }, { kind: "key" }, w.env)).rejects.toThrow(/64 bytes/);
  });
});

describe("browser entry", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const entry = resolve(root, "dist/browser.js");
  beforeAll(() => {
    execFileSync(resolve(root, "node_modules/.bin/tsc"), ["-p", resolve(root, "tsconfig.json")], { cwd: root, stdio: "pipe" });
  }, 180_000);

  it("browser_entry_has_no_node_imports", () => {
    expect(existsSync(entry)).toBe(true);
    const BUILTINS = new Set(["fs", "path", "url", "crypto", "child_process", "os", "stream", "util", "buffer", "process", "module", "worker_threads", "net", "http", "https", "zlib"]);
    const seen = new Set<string>();
    const bad: string[] = [];
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = readFileSync(file, "utf8");
      const specs = [...src.matchAll(/(?:import|export)\s[^'"]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|^\s*import\s*["']([^"']+)["']/gm)].map(
        (m) => m[1] ?? m[2] ?? m[3],
      );
      for (const s of specs) {
        if (s.startsWith("node:") || BUILTINS.has(s.split("/")[0])) bad.push(`${file.slice(root.length + 1)} imports ${s}`);
        else if (s.startsWith(".")) visit(resolve(dirname(file), s));
      }
      if (/\bprocess\.env\b|\bBuffer\./.test(src)) bad.push(`${file.slice(root.length + 1)} uses a Node global (process.env / Buffer)`);
    };
    visit(entry);
    expect(seen.size).toBeGreaterThan(5);
    expect(bad).toEqual([]);
    // The node-only modules stay out of the graph.
    for (const f of ["dist/gilt/deploy.js", "dist/gilt/keeper.js", "dist/node.js", "dist/cli.js", "dist/cip113/devnet.js"]) {
      expect(seen.has(resolve(root, f))).toBe(false);
    }
  });
});

describe("history adapters (mock fetch, documented response shapes)", () => {
  type Call = { url: string; method?: string; headers?: Record<string, string>; body?: string };
  const mockFetch = (routes: Record<string, unknown>, calls: Call[]) => async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    calls.push({ url, ...init });
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    if (key === undefined) return { ok: false, status: 404, json: async () => ({}) };
    const v = routes[key];
    if (typeof v === "number") return { ok: false, status: v, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => v };
  };
  const close = serializeData(auctionActionToData({ kind: "Close" }));
  const unit = "aa".repeat(28) + "61" + "bb".repeat(28);

  it("blockfrostHistory_maps_asset_txs_redeemers_message_and_tip", async () => {
    const calls: Call[] = [];
    const h = blockfrostHistory({
      baseUrl: "https://bf.example/api/v0/",
      projectId: "preprodKEY",
      fetch: mockFetch(
        {
          [`assets/${unit}/transactions?count=100&page=1&order=asc`]: [{ tx_hash: "t1", tx_index: 0, block_height: 1, block_time: 1_700_000_000 }],
          "txs/t1/redeemers": [{ tx_index: 0, purpose: "spend", script_hash: "aa".repeat(28), redeemer_data_hash: "dh" }],
          "scripts/datum/dh/cbor": { cbor: close },
          "txs/t1/metadata": [{ label: "674", json_metadata: { msg: ["Gilt: Bridges"] } }],
          "blocks/latest": { time: 1_700_000_100 },
          "txs/t2/redeemers": 429,
        },
        calls,
      ),
    });
    expect(await h.assetTxs(unit)).toEqual([{ txHash: "t1", time: 1_700_000_000_000 }]);
    expect(await h.redeemers("t1")).toEqual([{ purpose: "spend", scriptHash: "aa".repeat(28), data: close }]);
    expect(await h.message("t1")).toEqual(["Gilt: Bridges"]);
    expect(await h.message("t9")).toBeNull();
    expect(await h.tipTime()).toBe(1_700_000_100_000);
    expect(calls[0].headers).toEqual({ project_id: "preprodKEY" });
    expect(calls[0].url).toBe(`https://bf.example/api/v0/assets/${unit}/transactions?count=100&page=1&order=asc`);
    await expect(h.redeemers("t2")).rejects.toMatchObject({ name: "HistoryError", status: 429 });
  });

  it("koiosHistory_maps_asset_txs_redeemers_message_and_tip", async () => {
    const calls: Call[] = [];
    const h = koiosHistory({
      baseUrl: "https://preprod.koios.rest/api/v1",
      fetch: mockFetch(
        {
          "asset_txs?limit=1000&offset=0": [
            { tx_hash: "t2", epoch_no: 1, block_height: 2, block_time: 1_700_000_050 },
            { tx_hash: "t1", epoch_no: 1, block_height: 1, block_time: 1_700_000_000 },
          ],
          tx_info: [
            {
              tx_hash: "t1",
              plutus_contracts: [
                { address: "addr", script_hash: "aa".repeat(28), input: { redeemer: { purpose: "spend", datum: { hash: "x", value: { constructor: 3, fields: [] } } } } },
                { address: "addr", script_hash: "cc".repeat(28), input: { redeemer: { purpose: "reward", datum: { hash: "y", value: { constructor: 0, fields: [] } } } } },
              ],
            },
          ],
          tx_metadata: [{ tx_hash: "t1", metadata: { "674": { msg: ["Gilt: Bridges", "https://b.example"] } } }],
          tip: [{ block_time: 1_700_000_100 }],
        },
        calls,
      ),
    });
    expect(await h.assetTxs(unit)).toEqual([
      { txHash: "t1", time: 1_700_000_000_000 },
      { txHash: "t2", time: 1_700_000_050_000 },
    ]);
    expect(JSON.parse(calls[0].body!)).toEqual({ _asset_policy: "aa".repeat(28), _asset_name: "61" + "bb".repeat(28), _history: true });
    expect(calls[0].method).toBe("POST");
    const rs = await h.redeemers("t1");
    expect(rs.map((r) => [r.purpose, r.scriptHash])).toEqual([["spend", "aa".repeat(28)], ["withdraw", "cc".repeat(28)]]);
    expect(parseAuctionAction(rs[0].data)).toEqual({ kind: "Close" });
    expect(await h.message("t1")).toEqual(["Gilt: Bridges", "https://b.example"]);
    expect(await h.tipTime()).toBe(1_700_000_100_000);
  });
});
