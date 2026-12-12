import { describe, expect, it } from "vitest";
import { formatAda, formatRate, shortHash } from "./format";

describe("format", () => {
  it("format_amounts_and_rates_exactly", () => {
    expect(formatAda(10_000_000_000_000n)).toBe("₳ 10,000,000");
    expect(formatAda(100_000_000_000n)).toBe("₳ 100,000");
    expect(formatAda(500_000n)).toBe("₳ 0.5");
    expect(formatAda(1_234_567n)).toBe("₳ 1.234567");
    expect(formatAda(0n)).toBe("₳ 0");
    expect(formatAda(9_007_199_254_740_993_000_000n)).toBe("₳ 9,007,199,254,740,993");
    expect(formatRate(50)).toBe("0.50%");
    expect(formatRate(800)).toBe("8.00%");
    expect(formatRate(2000)).toBe("20.00%");
    expect(formatRate(5)).toBe("0.05%");
  });

  it("shortens hashes in the middle", () => {
    expect(shortHash("a1f3b2c4d5e6f7089a1b2c3d4e5f60789c02")).toBe("a1f3…9c02");
    expect(shortHash("abcd")).toBe("abcd");
  });
});
