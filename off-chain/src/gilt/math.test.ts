import { describe, expect, it } from "vitest";

import {
  clear,
  commitment,
  coupon,
  due,
  fee,
  loanId,
  penalty,
  preimageCbor,
  record,
  share,
  wins,
  YEAR_MS,
} from "./math.js";
import { auctionName, collateralName, couponName, decodeCoupon, vaultName } from "./names.js";

// Vectors mirror on-chain/lib/gilt/math.test.ak; the hex constants are the
// values its `commitment_vector` / `loan_id_vector` tests trace and assert.
const base = {
  loanId: "01".repeat(28),
  rateBps: 800,
  salt: "02".repeat(32),
  owner: { kind: "key" as const, hash: "03".repeat(28) },
};

describe("math mirrors on-chain", () => {
  it("commitment matches on-chain vector", () => {
    expect(preimageCbor(base).toUpperCase()).toBe(
      "D8799F581C0101010101010101010101010101010101010101010101010101010119032058200202020202020202020202020202020202020202020202020202020202020202D8799F581C03030303030303030303030303030303030303030303030303030303FFFF",
    );
    expect(commitment(base).toUpperCase()).toBe(
      "EC0D577EC7E13055EE1CE3F756A8DB5D2F559CEFD413BBAADA7290071D42B990",
    );
  });

  it("commitment changes with each field", () => {
    const h = commitment(base);
    expect(commitment({ ...base, loanId: "09".repeat(28) })).not.toBe(h);
    expect(commitment({ ...base, rateBps: 801 })).not.toBe(h);
    expect(commitment({ ...base, salt: "09".repeat(32) })).not.toBe(h);
    expect(commitment({ ...base, owner: { kind: "key", hash: "09".repeat(28) } })).not.toBe(h);
    expect(commitment({ ...base, owner: { kind: "script", hash: "03".repeat(28) } })).not.toBe(h);
    expect(commitment(base)).toBe(h);
    expect(h).toHaveLength(64);
  });

  it("commitment refuses a salt that is not 32 bytes", () => {
    expect(() => commitment({ ...base, salt: "02".repeat(31) })).toThrow();
  });

  it("loan_id vector", () => {
    const id = loanId({ txHash: "04".repeat(32), outputIndex: 1 });
    expect(id.toUpperCase()).toBe("99FA4B2587A87AAFAADD6F73640EF0BF31264EE4EF1C2360CB873F55");
  });

  it("names are prefixed", () => {
    const id = "07".repeat(28);
    expect(auctionName(id)).toBe("61" + id);
    expect(vaultName(id)).toBe("76" + id);
    expect(collateralName(id)).toBe("63" + id);
  });

  it("record assigns seq and keeps sorted", () => {
    const r1 = record([], 300);
    const r2 = record(r1.histogram, 200);
    const r3 = record(r2.histogram, 300);
    expect([r1.seq, r2.seq, r3.seq]).toEqual([0, 0, 1]);
    expect(r3.histogram).toEqual([
      [200, 1],
      [300, 2],
    ]);
    // Pure: the input histogram is not mutated.
    expect(r2.histogram).toEqual([
      [200, 1],
      [300, 1],
    ]);
  });

  it("clearing oversubscribed marginal take", () => {
    expect(clear([[100, 2], [150, 3], [200, 4]], 4, 1)).toEqual({
      kind: "clear",
      rateBps: 150,
      accepted: 4,
      takeAtRate: 2,
    });
  });

  it("clearing exact fill", () => {
    expect(clear([[100, 2], [150, 2]], 4, 1)).toEqual({
      kind: "clear",
      rateBps: 150,
      accepted: 4,
      takeAtRate: 2,
    });
  });

  it("clearing undersubscribed accepts all at max revealed", () => {
    expect(clear([[100, 1], [200, 1]], 5, 2)).toEqual({
      kind: "clear",
      rateBps: 200,
      accepted: 2,
      takeAtRate: 1,
    });
  });

  it("clearing below min fill fails", () => {
    expect(clear([[100, 1]], 5, 2)).toEqual({ kind: "fail" });
  });

  it("clearing empty fails", () => {
    expect(clear([], 5, 1)).toEqual({ kind: "fail" });
  });

  it("wins rules", () => {
    const c = { kind: "clear", rateBps: 150, accepted: 4, takeAtRate: 2 } as const;
    expect(wins(100, 1, c)).toBe(true);
    expect(wins(150, 1, c)).toBe(true);
    expect(wins(150, 2, c)).toBe(false);
    expect(wins(200, 0, c)).toBe(false);
    expect(wins(100, 0, { kind: "fail" })).toBe(false);
  });

  it("coupon example", () => {
    expect(YEAR_MS).toBe(31_536_000_000n);
    expect(coupon(100_000_000n, 1200, 2_628_000_000n)).toBe(1_000_000n);
    // floor division
    expect(coupon(999n, 1, 1n)).toBe(0n);
  });

  it("due final includes principal", () => {
    expect(due(3, 3, 4, 1_000_000n, 100_000_000n)).toBe(412_000_000n);
    expect(due(1, 3, 4, 1_000_000n, 100_000_000n)).toBe(4_000_000n);
  });

  it("fee and penalty floor", () => {
    expect(fee(100_000_000n, 25)).toBe(250_000n);
    expect(fee(999n, 25)).toBe(2n);
    expect(penalty(100_000_000n, 1000)).toBe(10_000_000n);
  });

  it("share last takes remainder", () => {
    expect(share(10n, 3)).toBe(3n);
    expect(share(4n, 1)).toBe(4n);
  });

  it("coupon name roundtrip", () => {
    const id = "05".repeat(28);
    const other = "06".repeat(28);
    const name = couponName(id, 4_000_000n);
    expect(name).toBe("05".repeat(16) + Buffer.from("4000000").toString("hex"));
    expect(decodeCoupon(id, name)).toBe(4_000_000n);
    expect(decodeCoupon(other, name)).toBeNull();
    expect(decodeCoupon(id, "05".repeat(16) + "3031")).toBeNull(); // "01": not canonical
    expect(decodeCoupon(id, "05".repeat(16))).toBeNull();
  });

  it("property: clearing accepts exactly min(target, total) winners", () => {
    // Deterministic pseudo-random cases (same shape as the Aiken fuzzer).
    let s = 12345;
    const rnd = (lo: number, hi: number) => {
      s = (s * 1103515245 + 12345) % 2 ** 31;
      return lo + (s % (hi - lo + 1));
    };
    for (let n = 0; n < 500; n++) {
      const rates = Array.from({ length: rnd(0, 20) }, () => rnd(1, 6));
      const target = rnd(1, 10);
      const minFill = rnd(1, 5);
      let h: [number, number][] = [];
      const bids: [number, number][] = [];
      for (const r of rates) {
        const out = record(h, r);
        h = out.histogram;
        bids.push([r, out.seq]);
      }
      const c = clear(h, target, minFill);
      const winners = bids.filter(([r, q]) => wins(r, q, c)).length;
      if (c.kind === "fail") {
        expect(rates.length < minFill && winners === 0).toBe(true);
      } else {
        expect(c.accepted).toBe(Math.min(rates.length, target));
        expect(winners).toBe(c.accepted);
      }
    }
  });
});
