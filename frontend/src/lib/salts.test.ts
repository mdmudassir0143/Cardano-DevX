import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ deriveSalt: vi.fn(), commitment: vi.fn() }));
vi.mock("gilt-off-chain/browser", async (orig) => ({ ...(await orig<typeof import("gilt-off-chain/browser")>()), deriveSalt: mocks.deriveSalt, commitment: mocks.commitment }));

import type { BidView } from "gilt-off-chain/browser";
import { commitmentOf, exportBackup, importBackup, loadBids, mergeBids, recoverSalts, saveBids, type StoredBid } from "./salts";

const KEY = "ab".repeat(28);
const salt = (n: number) => n.toString(16).padStart(64, "0");
const bid = (nonce: number, rateBps = 700): StoredBid => ({ loanId: "L1", rateBps, salt: salt(nonce + 1), nonce });

// jsdom hands the hash library a Uint8Array from another realm, so the tests
// swap `commitment` for a deterministic stand-in; the real one is covered in off-chain.
const fakeCommitment = (p: { loanId: string; rateBps: number; salt: string; owner: { hash: string } }) =>
  createHash("sha256").update(`${p.loanId}|${p.rateBps}|${p.salt}|${p.owner.hash}`).digest("hex");

beforeEach(() => {
  localStorage.clear();
  mocks.commitment.mockImplementation(fakeCommitment);
});

describe("salts", () => {
  it("round trips through localStorage and ignores junk", () => {
    saveBids("L1", [bid(0), bid(1)]);
    expect(loadBids("L1")).toHaveLength(2);
    localStorage.setItem("gilt:bids:L2", "not json");
    expect(loadBids("L2")).toEqual([]);
  });

  it("exports a backup that imports back", async () => {
    saveBids("L1", [bid(0)]);
    const file = new File([await exportBackup("L1").text()], "b.json");
    expect(await importBackup(file)).toEqual([bid(0)]);
    await expect(importBackup(new File(["{}"], "x.json"))).rejects.toThrow("not a Gilt bid backup");
  });

  it("merges by salt", () => {
    expect(mergeBids([bid(0)], [{ ...bid(0), outRef: { txHash: "aa", outputIndex: 0 } }, bid(1)])).toHaveLength(2);
  });

  it("recovers salts by commitment", async () => {
    mocks.deriveSalt.mockImplementation(async (_s: unknown, _l: string, nonce: number) => salt(nonce + 1));
    const mk = (nonce: number, rate: number): BidView => ({
      ref: { txHash: `${nonce}`.repeat(64).slice(0, 64), outputIndex: 0 },
      lovelace: 1n,
      datum: { loanId: "L1", owner: { kind: "key", hash: KEY }, refund: "addr", state: { kind: "Sealed", commitment: commitmentOf({ loanId: "L1", rateBps: rate, salt: salt(nonce + 1) }, KEY) } },
    });
    const sealed = [mk(0, 700), mk(1, 750)];
    const got = await recoverSalts({ keyHash: KEY, signData: async () => ({ signature: "" }) }, "L1", sealed, [0, 700, 750, 800]);
    expect(got.map((g) => [g.nonce, g.rateBps, g.outRef?.txHash])).toEqual([[0, 700, sealed[0].ref.txHash], [1, 750, sealed[1].ref.txHash]]);
  });
});
