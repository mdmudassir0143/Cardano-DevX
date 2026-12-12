import { KoiosProvider } from "@meshsdk/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { keylessKoios } from "./koios.js";
import { createProvider, loadEnv } from "./node.js";

const KEYS = ["CARDANO_NETWORK", "MNEMONIC", "INDEXER_URL", "YACI_ADMIN_URL", "DEMETER_API_KEY", "KOIOS_URL"];
let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("loadEnv provider selection", () => {
  it("falls back to the public Koios API without INDEXER_URL or DEMETER_API_KEY", () => {
    process.env.CARDANO_NETWORK = "preprod";
    process.env.MNEMONIC = "word ".repeat(23) + "word";
    const r = loadEnv([]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.env.provider).toEqual({ kind: "koios", url: "https://preprod.koios.rest/api/v1" });
    expect(createProvider(r.env.provider)).toBeInstanceOf(KoiosProvider);
  });

  it("honours KOIOS_URL", () => {
    process.env.CARDANO_NETWORK = "preprod";
    process.env.MNEMONIC = "a b c";
    process.env.KOIOS_URL = "https://koios.example/api/v1";
    const r = loadEnv([]);
    expect(r.ok && r.env.provider).toEqual({ kind: "koios", url: "https://koios.example/api/v1" });
  });

  it("prefers a devnet, then Demeter, over Koios", () => {
    process.env.MNEMONIC = "a b c";
    process.env.DEMETER_API_KEY = "key";
    let r = loadEnv([]);
    expect(r.ok && r.env.provider.kind).toBe("blockfrost");
    process.env.INDEXER_URL = "http://localhost:8080/api/v1/";
    r = loadEnv([]);
    expect(r.ok && r.env.provider.kind).toBe("yaci");
  });

  it("still requires a MNEMONIC", () => {
    const r = loadEnv([]);
    expect(r).toEqual({ ok: false, missing: ["MNEMONIC"] });
  });
});

describe("keylessKoios", () => {
  it("sends no Authorization header", () => {
    const http = (keylessKoios("https://preprod.koios.rest/api/v1") as unknown as { _axiosInstance: { defaults: { headers: Record<string, unknown> } } })._axiosInstance;
    expect(JSON.stringify(http.defaults.headers)).not.toMatch(/Bearer/);
  });
});
