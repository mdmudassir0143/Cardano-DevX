import { describe, expect, it } from "vitest";

import { giltActionEffect, giltActionTag } from "./dao.js";
import { giltActionToData } from "./datum.js";
import { resolveNativeScriptHash, serializeData } from "@meshsdk/core";
import { loanId } from "./math.js";

// Golden vectors from on-chain/validators/adapters.test.ak
// (`effect_golden_release`, `effect_golden_create`).
const adapter = "ad" + "00".repeat(27);
const outref1 = { txHash: "00".repeat(32), outputIndex: 1 };

describe("giltActionEffect", () => {
  it("release effect matches the on-chain golden vector", () => {
    const id = loanId(outref1);
    expect(id).toBe("0a423bb14bbcc3088c13c33676679de890ec9f90855d5055b77bc636");
    const action = { loanId: id, action: "63" + id + "d87a80" };
    expect(serializeData(giltActionToData(action))).toBe(
      "d8799fd8799f581c0a423bb14bbcc3088c13c33676679de890ec9f90855d5055b77bc636ff5820630a423bb14bbcc3088c13c33676679de890ec9f90855d5055b77bc636d87a80ff",
    );
    expect(giltActionTag(adapter, action)).toBe(
      "834961c3da2bf7fc32581df6b7a1434a5b02c52eb8f65a21d7474972",
    );
    expect(giltActionEffect(adapter, action).hash).toBe(
      "96ef2ff84a87e6ede6c6ae5cf99d5af72f58a8d0a6f49beef4db6577",
    );
  });

  it("create effect matches the on-chain golden vector", () => {
    const action = {
      loanId: null,
      action: "d8799f5820" + "00".repeat(32) + "01ff",
    };
    expect(serializeData(giltActionToData(action))).toBe(
      "d8799fd87a805827d8799f5820000000000000000000000000000000000000000000000000000000000000000001ffff",
    );
    expect(giltActionTag(adapter, action)).toBe(
      "f75b35c26bbc04f9579a775bd380428a614bb75653ac61f8bf15e664",
    );
    const effect = giltActionEffect(adapter, action);
    expect(effect.hash).toBe("538a7c8ceef9b12a6b6cb0e7889ae4b1759a759f72b73230c7601f03");
    // Mesh's own native-script hashing agrees with the on-chain derivation.
    expect(resolveNativeScriptHash(effect.script)).toBe(effect.hash);
    expect(effect.cbor).toBe(
      "8202828201808200581cf75b35c26bbc04f9579a775bd380428a614bb75653ac61f8bf15e664",
    );
  });
});
