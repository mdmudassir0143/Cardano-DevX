import { describe, expect, it } from "vitest";
import { chooseProvider, readEnv } from "./env";

describe("env", () => {
  it("provider_is_blockfrost_when_key_set_else_koios", () => {
    const withKey = readEnv({ VITE_BLOCKFROST_PROJECT_ID: "preprodABC", VITE_KOIOS_URL: "https://k.example/api/v1" });
    expect(chooseProvider(withKey)).toEqual({ kind: "blockfrost", baseUrl: "https://cardano-preprod.blockfrost.io/api/v0", projectId: "preprodABC" });
    // A Blockfrost URL (the same-origin proxy that adds a Demeter key) wins, resolved against the origin, with no key in the browser.
    const proxied = readEnv({ VITE_BLOCKFROST_URL: "/blockfrost", VITE_BLOCKFROST_PROJECT_ID: "preprodABC" });
    expect(chooseProvider(proxied)).toEqual({ kind: "blockfrost", baseUrl: `${location.origin}/blockfrost` });
    const blank = readEnv({ VITE_BLOCKFROST_PROJECT_ID: "  ", VITE_KOIOS_URL: "https://k.example/api/v1" });
    expect(chooseProvider(blank)).toEqual({ kind: "koios", baseUrl: "https://k.example/api/v1" });
    const none = readEnv({});
    // No override: the same-origin /koios proxy, since Koios sends no CORS headers.
    expect(chooseProvider(none)).toEqual({ kind: "koios", baseUrl: `${location.origin}/koios` });
  });

  it("defaults the network to preprod and leaves the deployment unset when blank", () => {
    expect(readEnv({}).network).toBe("preprod");
    expect(readEnv({ VITE_DEPLOYMENT: "" }).deploymentUrl).toBeUndefined();
    expect(readEnv({ VITE_DEPLOYMENT: "/deployment.json" }).deploymentUrl).toBe("/deployment.json");
  });
});
