// Adapted from input-output-hk/contracts-library (main):
//   https://raw.githubusercontent.com/input-output-hk/contracts-library/main/offchain/meshjs/e2e/src/devnet.ts
// Copyright 2026 Input Output (Hong Kong) Ltd. Licensed under the Apache
// License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
// Changes: only the helpers ./deploy.ts and the Gilt deploy use are kept; the
// store URL is set by `makeProvider(url)` instead of being read from the
// environment at import time; no reachability probe runs on import.

import {
  type Action,
  certificate,
  customNetwork,
  deserializeAddress,
  type IEvaluator,
  type IFetcher,
  KoiosProvider,
  MeshTxBuilder,
  MeshWallet,
  type ISubmitter,
  type PartsInput,
  pubKeyAddress,
  SLOT_CONFIG_NETWORK,
  type SlotConfig,
  serializeAddressObj,
  serializeRewardAddress,
  TxBuilder,
  type UTxO,
  YaciProvider,
} from "@meshsdk/core";
import { keylessKoios } from "../koios.js";
import { OfflineEvaluatorScalus } from "@meshsdk/core-cst";

export type { YaciProvider };

/** Any provider the core harness can drive: the devnet's Yaci or preprod's Koios. */
export type HarnessProvider = YaciProvider | KoiosProvider;
type Fetch = IFetcher & ISubmitter;

/**
 * Preprod mode: set by `makePreprodProvider`. The harness then reads the tip,
 * the slot clock and the cost models from Koios and builds for preprod, not
 * the devnet.
 */
let koios: KoiosProvider | null = null;

/** A KoiosProvider for `url` (default: the public preprod API); switches the harness to preprod. */
export function makePreprodProvider(url = "https://preprod.koios.rest/api/v1"): KoiosProvider {
  koios = keylessKoios(url);
  return koios;
}

export const NETWORK_ID = 0;

let STORE_URL = "http://localhost:8080/api/v1/";

/** Pull the most informative message out of an error (axios bodies, etc.). */
function describeError(err: unknown): string {
  const e = err as { response?: { data?: unknown }; message?: unknown } | string;
  if (typeof e === "string") return e;
  if (e?.response?.data !== undefined) {
    const data = e.response.data;
    return typeof data === "string" ? data : JSON.stringify(data);
  }
  if (e?.message !== undefined) return String(e.message);
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

/**
 * A YaciProvider for the devnet at `storeUrl` (its Blockfrost-compatible API,
 * e.g. the root `.env`'s INDEXER_URL), patched for live cost models and Yaci
 * Store's 200-on-submit.
 */
export function makeProvider(storeUrl: string, adminUrl?: string): YaciProvider {
  STORE_URL = storeUrl.endsWith("/") ? storeUrl : `${storeUrl}/`;
  const provider = adminUrl ? new YaciProvider(STORE_URL, adminUrl) : new YaciProvider(STORE_URL);
  const patch = provider as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  patch.fetchCostModels = fetchCostModels;
  patch.submitTx = async (...args: unknown[]) => {
    const txHex = args[0] as string;
    try {
      const res = await fetch(`${STORE_URL}tx/submit`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: txHex,
      });
      const body = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${body}`);
      try {
        return JSON.parse(body) as string;
      } catch {
        return body;
      }
    } catch (err) {
      throw new Error(`submitTx rejected: ${describeError(err)}`);
    }
  };
  return provider;
}

let costModels: Promise<[number[], number[], number[]]> | null = null;
function fetchCostModels(): Promise<[number[], number[], number[]]> {
  costModels ??= (async () => {
    if (koios) {
      const [v1, v2, v3] = await koios.fetchCostModels();
      if (!v1 || !v2 || !v3) throw new Error("fetchCostModels: Koios returned no Plutus cost models");
      return [v1, v2, v3] as [number[], number[], number[]];
    }
    const res = await fetch(`${STORE_URL}epochs/latest/parameters`);
    if (!res.ok) throw new Error(`fetchCostModels: HTTP ${res.status}`);
    const data = (await res.json()) as {
      cost_models_raw?: { PlutusV1: number[]; PlutusV2: number[]; PlutusV3: number[] };
      cost_models?: Record<string, Record<string, number>>;
    };
    const raw = data.cost_models_raw;
    if (raw?.PlutusV1 && raw.PlutusV2 && raw.PlutusV3) {
      return [raw.PlutusV1, raw.PlutusV2, raw.PlutusV3];
    }
    const models = data.cost_models;
    if (!models?.PlutusV1 || !models.PlutusV2 || !models.PlutusV3) {
      throw new Error("fetchCostModels: devnet params carry no cost models");
    }
    const toList = (model: Record<string, number>) =>
      Object.entries(model)
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([, value]) => value);
    return [toList(models.PlutusV1), toList(models.PlutusV2), toList(models.PlutusV3)];
  })();
  return costModels;
}

/** Evaluates locally (Scalus) against the chain the harness points at. */
class DevnetEvaluator implements IEvaluator {
  readonly acceptsKnownUtxos = true;
  private inner?: Promise<OfflineEvaluatorScalus>;

  constructor(private readonly fetcher: IFetcher) {}

  evaluateTx(
    tx: string,
    additionalUtxos?: UTxO[],
    additionalTxs?: string[],
  ): Promise<Omit<Action, "data">[]> {
    this.inner ??= (async () => {
      const { zeroTime, zeroSlot, slotLength } = await devnetSlotConfig();
      return new OfflineEvaluatorScalus(
        this.fetcher,
        koios ? "preprod" : "testnet",
        { zeroTime, zeroSlot, slotLength },
        await fetchCostModels(),
      );
    })();
    return this.inner.then((e) => e.evaluateTx(tx, additionalUtxos, additionalTxs));
  }
}

/** A MeshTxBuilder that evaluates every script locally against the devnet. */
export function newTxBuilder(provider: Fetch): MeshTxBuilder {
  return new MeshTxBuilder({
    fetcher: provider,
    submitter: provider,
    evaluator: new DevnetEvaluator(provider),
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Tip {
  slot: number;
  time: number;
}

async function chainTip(): Promise<Tip> {
  if (koios) {
    const b = await koios.fetchLatestBlock();
    return { slot: Number(b.slot), time: b.time };
  }
  const res = await fetch(`${STORE_URL}blocks/latest`);
  if (!res.ok) throw new Error(`blocks/latest failed: ${res.status}`);
  const b = (await res.json()) as Tip;
  return { slot: b.slot, time: b.time };
}

/** Current devnet wall-clock, in POSIX milliseconds. */
export async function chainNowMs(): Promise<number> {
  return (await chainTip()).time * 1000;
}

/** Slot config for the devnet (1 s slots from its genesis). */
export async function devnetSlotConfig(): Promise<SlotConfig> {
  if (koios) return SLOT_CONFIG_NETWORK.preprod;
  const tip = await chainTip();
  const slotLength = 1000;
  return {
    zeroTime: tip.time * 1000 - tip.slot * slotLength,
    zeroSlot: 0,
    slotLength,
    startEpoch: 0,
    epochLength: 432000,
  };
}

/** Wait for a submitted transaction to land (its outputs are queryable). */
export async function waitForTx(
  provider: Fetch,
  txHash: string,
  timeoutMs = koios ? 300_000 : 90_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const outs = await provider.fetchUTxOs(txHash);
      if (outs.length > 0) return;
    } catch {
      // not indexed yet
    }
    await sleep(2000);
  }
  throw new Error(`tx ${txHash} not on-chain within ${timeoutMs}ms`);
}

export interface Account {
  wallet: MeshWallet;
  address: string;
  /** Payment key hash, for use as a `key` credential in a datum. */
  keyHash: string;
  /** The enterprise (no-stake) address for the same payment key. */
  enterpriseAddress: string;
}

/** Wrap an initialized MeshWallet as an `Account`. */
export async function accountOf(wallet: MeshWallet): Promise<Account> {
  const address = await wallet.getChangeAddress();
  const { pubKeyHash } = deserializeAddress(address);
  const enterpriseAddress = serializeAddressObj(pubKeyAddress(pubKeyHash), NETWORK_ID);
  return { wallet, address, keyHash: pubKeyHash, enterpriseAddress };
}

/** The first collateral UTxO of an account. */
export async function collateralOf(account: Account): Promise<UTxO> {
  const [collateral] = await account.wallet.getCollateral();
  if (!collateral) throw new Error("the payer wallet has no collateral UTxO (a pure-ADA 5 ADA output)");
  return collateral;
}

/** Sign with the account's wallet and submit through it. Returns the tx hash. */
export async function signAndSubmit(account: Account, tx: string): Promise<string> {
  return account.wallet.submitTx(await account.wallet.signTx(tx, true));
}

/** A Mesh `TxBuilder` on the devnet's slot clock (network id 0). */
export async function devnetTxBuilder(provider: Fetch): Promise<TxBuilder> {
  if (koios) return new TxBuilder({ network: "preprod", provider });
  const slots = await devnetSlotConfig();
  return new TxBuilder({
    network: customNetwork({
      networkId: NETWORK_ID,
      systemStart: slots.zeroTime,
      slotLengthMs: slots.slotLength,
      epochLength: slots.epochLength,
    }),
    provider,
  });
}

/** Build `parts` with `payer` paying; returns the unsigned transaction. */
export async function buildWith(
  provider: Fetch,
  payer: Account,
  parts: PartsInput,
  utxos?: UTxO[],
): Promise<string> {
  const builder = await devnetTxBuilder(provider);
  const { tx } = await builder.build(parts, {
    payer: { changeAddress: payer.address, utxos: utxos ?? (await payer.wallet.getUtxos()) },
  });
  return tx;
}

/**
 * Register a script stake credential with the legacy `stake_registration`
 * certificate (tag 0), which needs no script approval.
 */
export async function registerStakeCredential(
  provider: Fetch,
  payer: Account,
  scriptHash: string,
  utxos?: UTxO[],
): Promise<void> {
  const builder = await devnetTxBuilder(provider);
  const { tx } = await builder.build(
    certificate.legacyStakeRegistration({
      stake: serializeRewardAddress(scriptHash, true, NETWORK_ID),
    }),
    { payer: { changeAddress: payer.address, utxos: utxos ?? (await payer.wallet.getUtxos()) } },
  );
  const hash = await payer.wallet.submitTx(await payer.wallet.signTx(tx, true));
  await waitForTx(provider, hash);
}
