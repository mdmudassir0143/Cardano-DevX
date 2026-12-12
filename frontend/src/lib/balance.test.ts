import { describe, expect, it } from "vitest";
import { lovelaceFromBalanceCbor, preprodSlot } from "./balance";

describe("balance", () => {
  it("reads lovelace from a bare uint or a [coin, assets] value", () => {
    expect(lovelaceFromBalanceCbor("1a00989680")).toBe(10_000_000n);
    expect(lovelaceFromBalanceCbor("821a00989680a0")).toBe(10_000_000n);
    expect(lovelaceFromBalanceCbor("05")).toBe(5n);
    expect(lovelaceFromBalanceCbor("1b000009184e72a000")).toBe(10_000_000_000_000n);
    expect(lovelaceFromBalanceCbor("")).toBeNull();
  });
  it("maps POSIX time to a preprod slot", () => {
    expect(preprodSlot(1_655_769_600_000)).toBe(86_400);
    expect(preprodSlot(1_655_769_601_000)).toBe(86_401);
  });
});
