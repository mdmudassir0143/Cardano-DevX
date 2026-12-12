import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { registryNodeToData } from "@contracts-library/meshjs";
import { pubKeyAddress, serializeAddressObj, serializeData, type UTxO } from "@meshsdk/core";

const ADDR = serializeAddressObj(pubKeyAddress("0c".repeat(28)), 0);
import { describe, expect, it } from "vitest";

import { manifestToData } from "./datum.js";
import {
  assertRegistration,
  type GiltDeployment,
  loadDeployment,
  manifestMintParts,
  saveDeployment,
  settingsParamsFor,
} from "./deploy.js";
import { deploymentToJson, parseDeployment } from "./deployment.js";
import { applyGiltScripts } from "./scripts.js";
import { fakeCore } from "../test-support/core.js";

const utxo = (n: number): UTxO => ({
  input: { txHash: n.toString(16).padStart(2, "0").repeat(32), outputIndex: n },
  output: { address: ADDR, amount: [{ unit: "lovelace", quantity: "2000000" }] },
});

describe("saveDeployment / loadDeployment", () => {
  it("round-trips and re-derives every script", () => {
    const core = { ...fakeCore(), refs: { protocolParams: utxo(1), cborHex: utxo(2), originNode: utxo(3) } };
    const issuer = { kind: "key" as const, hash: "0c".repeat(28) };
    const settings = settingsParamsFor({ txHash: "5e".repeat(32), outputIndex: 0 }, issuer.hash, 0);
    const scripts = applyGiltScripts(core, { txHash: "aa".repeat(32), outputIndex: 0 }, issuer, {
      policy: "5e".repeat(28),
      name: settings.settingsTokenName,
    });
    const d: GiltDeployment = {
      network: "devnet",
      core,
      scripts,
      manifestRef: utxo(4),
      settingsRef: utxo(5),
      registered: true,
      manifestSeed: { txHash: "aa".repeat(32), outputIndex: 0 },
      issuer,
      settings,
      settingsPolicy: "5e".repeat(28),
      adapters: { walletPolicy: null, proposalPolicy: null, treasuryWalletPolicy: null },
    };
    const path = join(mkdtempSync(join(tmpdir(), "gilt-")), "devnet.json");
    saveDeployment(d, path);
    const back = loadDeployment(path);
    expect(back.scripts.hashes).toEqual(scripts.hashes);
    expect(back.scripts.manifest).toEqual(scripts.manifest);
    expect(back.core.core.registryNodeCs).toBe(core.core.registryNodeCs);
    expect(back.core.refs).toEqual(core.refs);
    expect(back.manifestRef).toEqual(d.manifestRef);
    expect(back.settingsRef).toEqual(d.settingsRef);
    expect(back.settings).toEqual(settings);
    expect(back.registered).toBe(true);
  });

  it("refuses a file whose stored hashes do not match the bundled blueprint", () => {
    const core = { ...fakeCore(), refs: { protocolParams: utxo(1), cborHex: utxo(2), originNode: utxo(3) } };
    const issuer = { kind: "key" as const, hash: "0c".repeat(28) };
    const settings = settingsParamsFor({ txHash: "5e".repeat(32), outputIndex: 0 }, issuer.hash, 0);
    const scripts = applyGiltScripts(core, { txHash: "aa".repeat(32), outputIndex: 0 }, issuer, {
      policy: "5e".repeat(28),
      name: settings.settingsTokenName,
    });
    const d: GiltDeployment = {
      network: "devnet",
      core,
      scripts: { ...scripts, hashes: { ...scripts.hashes, auction: "00".repeat(28) } },
      manifestRef: utxo(4),
      settingsRef: utxo(5),
      registered: true,
      manifestSeed: { txHash: "aa".repeat(32), outputIndex: 0 },
      issuer,
      settings,
      settingsPolicy: "5e".repeat(28),
      adapters: { walletPolicy: null, proposalPolicy: null, treasuryWalletPolicy: null },
    };
    const path = join(mkdtempSync(join(tmpdir(), "gilt-")), "devnet.json");
    saveDeployment(d, path);
    expect(() => loadDeployment(path)).toThrow(/auction/);
  });
});

describe("parseDeployment validation", () => {
  const core = { ...fakeCore(), refs: { protocolParams: utxo(1), cborHex: utxo(2), originNode: utxo(3) } };
  const issuer = { kind: "key" as const, hash: "0c".repeat(28) };
  const settings = settingsParamsFor({ txHash: "5e".repeat(32), outputIndex: 0 }, issuer.hash, 0);
  const scripts = applyGiltScripts(core, { txHash: "aa".repeat(32), outputIndex: 0 }, issuer, { policy: "5e".repeat(28), name: settings.settingsTokenName });
  const good = () =>
    JSON.parse(
      JSON.stringify(
        deploymentToJson({
          network: "devnet",
          core,
          scripts,
          manifestRef: utxo(4),
          settingsRef: utxo(5),
          registered: true,
          manifestSeed: { txHash: "aa".repeat(32), outputIndex: 0 },
          issuer,
          settings,
          settingsPolicy: "5e".repeat(28),
          adapters: { walletPolicy: null, proposalPolicy: null, treasuryWalletPolicy: null },
        }),
      ),
    ) as Record<string, any>;

  it("accepts a well-formed file", () => {
    expect(parseDeployment(good(), "t.json").scripts.hashes).toEqual(scripts.hashes);
  });

  const cases: [string, (f: Record<string, any>) => void, RegExp][] = [
    ["settingsPolicy", (f) => delete f.settingsPolicy, /t\.json: missing\/invalid settingsPolicy/],
    ["settings", (f) => (f.settings = {}), /missing\/invalid settings\.settingsTokenName/],
    ["manifestRef", (f) => delete f.manifestRef, /missing\/invalid manifestRef/],
    ["settingsRef", (f) => (f.settingsRef = "x"), /missing\/invalid settingsRef/],
    ["adapters", (f) => delete f.adapters, /missing\/invalid adapters/],
    ["core.refs", (f) => delete f.core.refs, /missing\/invalid core\.refs/],
    ["registered", (f) => (f.registered = false), /missing\/invalid registered/],
    ["hashes", (f) => delete f.hashes, /missing\/invalid hashes/],
    ["a hash key", (f) => delete f.hashes.vault, /missing\/invalid hashes\.vault/],
    ["a non-string hash", (f) => (f.hashes.bid = 5), /missing\/invalid hashes\.bid/],
  ];
  for (const [name, mutate, re] of cases) {
    it(`rejects a file missing/invalid ${name} with a clear error`, () => {
      const f = good();
      mutate(f);
      expect(() => parseDeployment(f, "t.json")).toThrow(re);
    });
  }
});

describe("assertRegistration", () => {
  const core = fakeCore();
  const issuer = { kind: "key" as const, hash: "0c".repeat(28) };
  const scripts = applyGiltScripts(core, { txHash: "aa".repeat(32), outputIndex: 0 }, issuer, {
    policy: "5e".repeat(28),
    name: "73657474696e6773",
  });
  const cs = core.core.registryNodeCs;
  const manifestUtxo = (m = scripts.manifest): UTxO => ({
    ...utxo(9),
    output: { ...utxo(9).output, plutusData: serializeData(manifestToData(m)) },
  });
  const node = (key: string, minting = scripts.hashes.issuance): UTxO => ({
    ...utxo(8),
    output: {
      address: ADDR,
      amount: [
        { unit: "lovelace", quantity: "2000000" },
        { unit: cs + key, quantity: "1" },
      ],
      plutusData: serializeData(
        registryNodeToData({
          key,
          next: "ff".repeat(30),
          mintingLogic: { kind: "script", hash: minting },
          transferLogic: { kind: "script", hash: scripts.hashes.transfer },
          thirdPartyLogic: { kind: "script", hash: scripts.hashes.thirdParty },
          unfrackingLogic: { kind: "key", hash: "" },
          globalStateCs: "",
        }),
      ),
    },
  });

  it("accepts the node keyed by the manifest's cip_policy", () => {
    expect(() =>
      assertRegistration(scripts, cs, [node(""), node(scripts.hashes.cipPolicy)], manifestUtxo()),
    ).not.toThrow();
  });

  it("fails loudly when no node resolves to the manifest's cip_policy", () => {
    expect(() => assertRegistration(scripts, cs, [node("12".repeat(28))], manifestUtxo())).toThrow(/cip_policy/);
  });

  it("fails when the node pins another minting logic", () => {
    expect(() =>
      assertRegistration(scripts, cs, [node(scripts.hashes.cipPolicy, "34".repeat(28))], manifestUtxo()),
    ).toThrow(/minting logic/);
  });

  it("fails when the on-chain manifest differs from the scripts", () => {
    const bad = { ...scripts.manifest, cipPolicy: "56".repeat(28) };
    expect(() => assertRegistration(scripts, cs, [node(scripts.hashes.cipPolicy)], manifestUtxo(bad))).toThrow(
      /manifest.cipPolicy/,
    );
  });
});

describe("manifestMintParts", () => {
  it("mints one manifest NFT to manifest.hold with the manifest datum", () => {
    const core = fakeCore();
    const scripts = applyGiltScripts(core, utxo(7).input, { kind: "key", hash: "0c".repeat(28) }, {
      policy: "5e".repeat(28),
      name: "73657474696e6773",
    });
    const parts = manifestMintParts(scripts, utxo(7), 0) as unknown as Record<string, unknown>[];
    expect(parts.map((p) => p.kind)).toEqual(["spend", "mint", "output"]);
    expect(parts[1].policyId).toBe(scripts.hashes.manifestPolicy);
    expect(parts[1].assets).toEqual({ "6d616e6966657374": "1" });
    const json = JSON.stringify(parts[2], (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    expect(json).toContain(serializeData(manifestToData(scripts.manifest)).slice(0, 40));
  });
});
