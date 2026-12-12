import { describe, expect, it } from "vitest";
import { collateralErrors, EMPTY_DRAFT, EXAMPLE_BOUNDS, maxRateBps, ratioPct, scaled, termsErrors, toNumbers } from "./terms";

const draft = { ...EMPTY_DRAFT, policy: "ab".repeat(28), assetName: "4e4954", quantity: "2000" };

describe("terms", () => {
  it("scaled parses decimals exactly", () => {
    expect(scaled("8.25", 2)).toBe(825n);
    expect(scaled("100000", 6)).toBe(100_000_000_000n);
    expect(scaled("0.1234567", 6)).toBeNull();
    expect(scaled("abc", 2)).toBeNull();
  });
  it("max rate is in basis points with no float rounding", () => {
    expect(maxRateBps({ ...draft, maxRatePct: "0.29" })).toBe(29);
    expect(maxRateBps({ ...draft, maxRatePct: "8.00" })).toBe(800);
  });
  it("defaults are valid", () => {
    expect(termsErrors(draft, EXAMPLE_BOUNDS)).toEqual({});
    expect(collateralErrors(draft)).toEqual({});
    expect(toNumbers(draft, EXAMPLE_BOUNDS)?.lot).toBe(100_000_000_000n);
  });
  it("ratio is quantity x price over principal", () => {
    expect(ratioPct({ ...draft, lotAda: "100", targetLots: "4", priceAda: "0.25" })).toBe(125);
    expect(ratioPct({ ...draft, priceAda: "" })).toBeNull();
  });
  it("lots up to 10^13 lovelace stay exact", () => {
    const n = toNumbers({ ...draft, lotAda: "10000000" }, EXAMPLE_BOUNDS);
    expect(n?.lot).toBe(10_000_000_000_000n);
  });
});
