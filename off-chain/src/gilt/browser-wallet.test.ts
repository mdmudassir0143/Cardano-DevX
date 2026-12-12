// The CIP-30 BrowserWallet → Gilt `Wallet` adapter, against a mock wallet.

import { pubKeyAddress, scriptAddress, serializeAddressObj, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { type BrowserWalletLike, walletFromBrowser } from "./browser-wallet.js";

const PAY = "a1".repeat(28);
const STAKE = "b2".repeat(28);

function mockWallet(address: string, networkId = 0) {
  const calls: { signTx: [string, boolean | undefined][]; submitTx: string[] } = { signTx: [], submitTx: [] };
  const utxo: UTxO = { input: { txHash: "cd".repeat(32), outputIndex: 1 }, output: { address, amount: [{ unit: "lovelace", quantity: "7000000" }] } };
  const w: BrowserWalletLike = {
    getChangeAddress: async () => address,
    getUtxos: async () => [utxo],
    getNetworkId: async () => networkId,
    signTx: async (tx: string, partial?: boolean) => {
      calls.signTx.push([tx, partial]);
      return tx + "signed";
    },
    submitTx: async (tx: string) => {
      calls.submitTx.push(tx);
      return "ef".repeat(32);
    },
  };
  return { w, calls, utxo };
}

describe("walletFromBrowser", () => {
  it("walletFromBrowser_signs_and_reports_key_hash", async () => {
    const address = serializeAddressObj(pubKeyAddress(PAY, STAKE), 0);
    const { w, calls, utxo } = mockWallet(address);
    const g = await walletFromBrowser(w);
    expect(g.address).toBe(address);
    expect(g.keyHash).toBe(PAY);
    expect(g.stake).toEqual({ kind: "key", hash: STAKE });
    expect(g.networkId).toBe(0);
    expect(await g.wallet.getUtxos()).toEqual([utxo]);
    expect(await g.sign("84a0")).toBe("84a0signed");
    expect(calls.signTx).toEqual([["84a0", true]]);
    expect(await g.signAndSubmit("84a1")).toBe("ef".repeat(32));
    expect(calls.submitTx).toEqual(["84a1signed"]);
  });

  it("refuses a script change address (no payment key to name as owner)", async () => {
    const { w } = mockWallet(serializeAddressObj(scriptAddress("c3".repeat(28)), 0));
    await expect(walletFromBrowser(w)).rejects.toThrow(/payment key/);
  });

  it("an enterprise address has no stake credential", async () => {
    const { w } = mockWallet(serializeAddressObj(pubKeyAddress(PAY), 0));
    expect((await walletFromBrowser(w)).stake).toBeNull();
  });
});
