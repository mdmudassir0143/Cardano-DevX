// A CIP-30 browser wallet (Mesh `BrowserWallet`) as the Gilt `Wallet` the
// builders take, plus signing and submission. The payment key hash of the
// change address is the wallet's `key` credential (bid owner, borrower); its
// stake credential is where certificates are held. Browser-safe.

import { type BrowserWallet, deserializeAddress } from "@meshsdk/core";

import type { Credential } from "./datum.js";
import type { Wallet } from "./tx.js";

/** The part of Mesh's `BrowserWallet` the adapter uses (a mock implements just this). */
export type BrowserWalletLike = Pick<BrowserWallet, "getChangeAddress" | "getUtxos" | "getNetworkId" | "signTx" | "submitTx">;

export interface BrowserGiltWallet extends Wallet {
  /** CIP-30 network id (0 testnet, 1 mainnet). */
  networkId: number;
  /** The change address's stake credential (certificates are held there), or null for an enterprise address. */
  stake: Credential | null;
  /** Sign with the wallet; partial by default (other parties may still have to sign). Returns the full signed tx. */
  sign(txHex: string, partial?: boolean): Promise<string>;
  /** Submit a signed transaction through the wallet; returns its hash. */
  submit(signedTx: string): Promise<string>;
  /** `sign` then `submit`. */
  signAndSubmit(txHex: string): Promise<string>;
}

export async function walletFromBrowser(w: BrowserWalletLike | BrowserWallet): Promise<BrowserGiltWallet> {
  const [address, networkId] = await Promise.all([w.getChangeAddress(), w.getNetworkId()]);
  const a = deserializeAddress(address);
  if (!a.pubKeyHash) {
    throw new Error(`the wallet's change address ${address} has no payment key: use a key (not script) wallet`);
  }
  const stake: Credential | null = a.stakeCredentialHash
    ? { kind: "key", hash: a.stakeCredentialHash }
    : a.stakeScriptCredentialHash
      ? { kind: "script", hash: a.stakeScriptCredentialHash }
      : null;
  const sign = (txHex: string, partial = true) => w.signTx(txHex, partial);
  const submit = (signedTx: string) => w.submitTx(signedTx);
  return {
    address,
    keyHash: a.pubKeyHash,
    networkId,
    stake,
    wallet: { getUtxos: () => w.getUtxos() },
    sign,
    submit,
    signAndSubmit: async (txHex) => submit(await sign(txHex)),
  };
}
