import { resolveScriptHash } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { bundledBlueprint } from "../blueprint.js";
import { fakeCore } from "../test-support/core.js";
import { applyGiltScripts } from "./scripts.js";

const issuer = { kind: "key" as const, hash: "0c".repeat(28) };
const settings = { policy: "5e".repeat(28), name: "73657474696e6773" };
const seed = { txHash: "aa".repeat(32), outputIndex: 0 };

function blueprintHash(title: string): string {
  const v = bundledBlueprint!.validators.find((x) => x.title === title);
  return v!.hash as string;
}

describe("applyGiltScripts", () => {
  const core = fakeCore();
  const s = applyGiltScripts(core, seed, issuer, settings);

  it("the unparameterized manifest.hold matches the blueprint hash", () => {
    expect(resolveScriptHash(s.manifestHold.code, "V3")).toBe(blueprintHash("manifest.hold.spend"));
  });

  it("every hash is the ledger hash of its applied script", () => {
    const h = (x: { code: string }) => resolveScriptHash(x.code, "V3");
    expect(s.hashes.manifestPolicy).toBe(h(s.manifestNft));
    expect(s.hashes.auction).toBe(h(s.auction));
    expect(s.hashes.bid).toBe(h(s.bid));
    expect(s.hashes.issuance).toBe(h(s.issuance));
    expect(s.hashes.transfer).toBe(h(s.transfer));
    expect(s.hashes.thirdParty).toBe(h(s.thirdParty));
    expect(s.hashes.couponPolicy).toBe(h(s.couponPolicy));
    expect(s.hashes.vault).toBe(h(s.vault));
    expect(s.hashes.collateral).toBe(h(s.collateral));
    expect(s.hashes.cipPolicy).toBe(h(s.issuanceMint));
  });

  it("parameterized hashes differ from the raw blueprint and from each other", () => {
    expect(s.hashes.auction).not.toBe(blueprintHash("auction.auction.spend"));
    expect(new Set(Object.values(s.hashes)).size).toBe(Object.keys(s.hashes).length);
  });

  it("is deterministic and keyed by the manifest seed and issuer", () => {
    expect(applyGiltScripts(core, seed, issuer, settings).hashes).toEqual(s.hashes);
    const other = applyGiltScripts(core, { ...seed, outputIndex: 1 }, issuer, settings);
    expect(other.hashes.manifestPolicy).not.toBe(s.hashes.manifestPolicy);
    expect(other.hashes.auction).not.toBe(s.hashes.auction);
    // transfer takes only registry_node_cs: independent of the manifest seed
    expect(other.hashes.transfer).toBe(s.hashes.transfer);
    const otherIssuer = applyGiltScripts(core, seed, { kind: "script", hash: issuer.hash }, settings);
    expect(otherIssuer.hashes.issuance).not.toBe(s.hashes.issuance);
    expect(otherIssuer.hashes.cipPolicy).not.toBe(s.hashes.cipPolicy);
    expect(otherIssuer.hashes.thirdParty).not.toBe(s.hashes.thirdParty);
  });

  it("builds the GiltManifest datum from the applied hashes", () => {
    expect(s.manifest).toEqual({
      auction: s.hashes.auction,
      bid: s.hashes.bid,
      issuance: s.hashes.issuance,
      cipPolicy: s.hashes.cipPolicy,
      transfer: s.hashes.transfer,
      thirdParty: s.hashes.thirdParty,
      couponPolicy: s.hashes.couponPolicy,
      vault: s.hashes.vault,
      collateral: s.hashes.collateral,
      registryNodeCs: core.core.registryNodeCs,
      plb: core.core.programmableLogicBaseCred.hash,
      settingsPolicy: settings.policy,
      settingsName: settings.name,
    });
  });

  it("applies the adapters", () => {
    const w1 = resolveScriptHash(s.walletAuth("01".repeat(28)).code, "V3");
    const w2 = resolveScriptHash(s.walletAuth("02".repeat(28)).code, "V3");
    expect(w1).not.toBe(w2);
    const d1 = resolveScriptHash(s.daoTreasury("01".repeat(28), null).code, "V3");
    const d2 = resolveScriptHash(s.daoTreasury("01".repeat(28), "02".repeat(28)).code, "V3");
    expect(d1).not.toBe(d2);
    const dOther = applyGiltScripts(core, { ...seed, outputIndex: 1 }, issuer, settings);
    // gilt_auction_policy is baked in
    expect(resolveScriptHash(dOther.daoTreasury("01".repeat(28), null).code, "V3")).not.toBe(d1);
  });
});
