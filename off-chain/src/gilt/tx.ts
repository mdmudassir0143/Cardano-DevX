// Shared plumbing for the Gilt transaction builders: the chain environment
// (provider, slot clock, current time), validity windows in slots, fresh reads
// of the Settings and per-loan UTxOs, script sources (reference or inline),
// and the build itself (Mesh `TxBuilder`, local evaluator by default).
//
// Builders return unsigned transactions; signing and submission stay with the
// caller (wallet, CLI or the e2e harness).

import { scriptAddressOf, scriptHashOf } from "@contracts-library/meshjs";
import {
  type BuiltTx,
  customNetwork,
  deserializeDatum,
  type IEvaluator,
  type IFetcher,
  type NetworkConfig,
  output,
  type PartEntry,
  type PlutusScript,
  type Protocol,
  type SlotConfig,
  slotToBeginUnixTime,
  toMeshUtxo,
  TxBuilder,
  unixTimeToEnclosingSlot,
  type UTxO,
  validity,
  type ValidityPart,
} from "@meshsdk/core";

import { type AuctionDatum, type GiltParams, parseAuctionDatum, parseProtocolSettings, type PlutusJson } from "./datum.js";
import type { GiltDeployment } from "./deploy.js";
import { auctionName } from "./names.js";

// ---------------------------------------------------------------- wallet

/**
 * The paying wallet: change address, payment key hash (the `key` owner /
 * borrower credential) and its UTxOs. A devnet `Account` (cip113/devnet.ts)
 * satisfies it as is.
 */
export interface Wallet {
  address: string;
  keyHash: string;
  wallet: { getUtxos(): Promise<UTxO[]> };
}

// ------------------------------------------------------------ chain env

export interface ChainEnv {
  provider: IFetcher;
  /** The slot clock validity bounds are converted with (devnet: 1 s slots). */
  slotConfig: SlotConfig;
  networkId: 0 | 1;
  /** Current chain time, POSIX ms. */
  now: () => number | Promise<number>;
  /** Upper-bound horizon for transactions with no deadline of their own (default 5 min). */
  ttlMs?: number;
  /** Default: Mesh's local evaluator over the provider. */
  evaluator?: IEvaluator | null;
  /** Fixed parameters / cost models (tests); otherwise read from the provider. */
  params?: Protocol;
  costModels?: number[][];
  /** Submit a signed-ready transaction; only `revealBids`' retry uses it. */
  submit?: (txHex: string) => Promise<string>;
}

let defaultEnv: ChainEnv | null = null;

/** Set the environment used by builders called without an explicit `env`. */
export function setChainEnv(env: ChainEnv | null): void {
  defaultEnv = env;
}

export function chainEnv(env?: ChainEnv): ChainEnv {
  const e = env ?? defaultEnv;
  if (!e) throw new Error("no chain environment: pass `env` or call setChainEnv() first");
  return e;
}

export function networkOf(env: ChainEnv): NetworkConfig {
  const sc = env.slotConfig;
  return customNetwork({
    name: "gilt",
    networkId: env.networkId,
    systemStart: sc.zeroTime,
    slotLengthMs: sc.slotLength,
    epochLength: sc.epochLength,
    zeroSlot: sc.zeroSlot,
  });
}

// -------------------------------------------------------------- validity

/**
 * Time rules as the validators read them (on-chain/lib/gilt/time.ak):
 * `after X` = lower > X, `atOrAfter X` = lower >= X, `before X` = upper < X,
 * `atOrBefore X` = upper <= X. The script sees the POSIX start of each bound
 * slot, so bounds are chosen in slots.
 */
export interface Window {
  after?: number;
  atOrAfter?: number;
  before?: number;
  atOrBefore?: number;
  /** Upper horizon from now (default 5 min); the upper bound is always finite. */
  ttlMs?: number;
}

export const DEFAULT_TTL_MS = 300_000;

export function slotWindow(
  sc: SlotConfig,
  now: number,
  w: Window,
): { invalidBefore?: number; invalidHereafter: number } {
  const enclosing = (t: number) => unixTimeToEnclosingSlot(t, sc);
  const start = (s: number) => slotToBeginUnixTime(s, sc);
  const current = enclosing(now);

  const lowers: number[] = [];
  if (w.after !== undefined) lowers.push(enclosing(w.after) + 1);
  if (w.atOrAfter !== undefined) {
    const s = enclosing(w.atOrAfter);
    lowers.push(start(s) === w.atOrAfter ? s : s + 1);
  }
  const uppers: number[] = [enclosing(now + (w.ttlMs ?? DEFAULT_TTL_MS))];
  if (w.atOrBefore !== undefined) uppers.push(enclosing(w.atOrBefore));
  if (w.before !== undefined) {
    const s = enclosing(w.before);
    uppers.push(start(s) === w.before ? s - 1 : s);
  }
  const invalidBefore = lowers.length > 0 ? Math.max(...lowers) : undefined;
  const invalidHereafter = Math.min(...uppers);
  if (invalidBefore !== undefined && invalidBefore > current) {
    throw new Error(`too early: valid from ${start(invalidBefore)} (now ${now})`);
  }
  if (invalidHereafter <= current) {
    throw new Error(`too late: the window closed at ${start(invalidHereafter)} (now ${now})`);
  }
  return { invalidBefore, invalidHereafter };
}

export async function validityPart(env: ChainEnv, w: Window): Promise<ValidityPart> {
  const s = slotWindow(env.slotConfig, await env.now(), { ttlMs: env.ttlMs, ...w });
  return validity(s.invalidBefore === undefined ? { invalidHereafter: s.invalidHereafter } : s);
}

/** Merge windows: the tightest of each bound. */
export function mergeWindows(...ws: (Window | undefined)[]): Window {
  const out: Window = {};
  const max = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));
  const min = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.min(a, b));
  for (const w of ws) {
    if (!w) continue;
    out.after = max(out.after, w.after);
    out.atOrAfter = max(out.atOrAfter, w.atOrAfter);
    out.before = min(out.before, w.before);
    out.atOrBefore = min(out.atOrBefore, w.atOrBefore);
    out.ttlMs = min(out.ttlMs, w.ttlMs);
  }
  return out;
}

// ----------------------------------------------------------------- build

export async function buildTx(
  env: ChainEnv,
  w: Wallet,
  parts: PartEntry[],
  after?: BuiltTx[],
): Promise<BuiltTx> {
  const builder = new TxBuilder({
    network: networkOf(env),
    provider: env.provider,
    ...(env.evaluator !== undefined ? { evaluator: env.evaluator } : {}),
    ...(env.params ? { params: env.params } : {}),
    ...(env.costModels ? { costModels: env.costModels } : {}),
  });
  return builder.build(parts, {
    payer: { changeAddress: w.address, utxos: await w.wallet.getUtxos() },
    ...(after && after.length > 0 ? { after } : {}),
  });
}

export async function protocolParams(env: ChainEnv): Promise<Protocol> {
  // No epoch argument: the latest parameters (a fresh devnet has none for epoch 0).
  return env.params ?? env.provider.fetchProtocolParameters();
}

// ---------------------------------------------------------- chain reads

export const scriptAddress = (hash: string, networkId: 0 | 1): string => scriptAddressOf(hash, networkId);

export function lovelaceOf(u: UTxO): bigint {
  return BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
}

/** A UTxO's value in the `output({ value })` form, exactly. */
export function valueOf(u: UTxO): { lovelace: bigint } & Record<string, bigint> {
  const v: Record<string, bigint> = { lovelace: 0n };
  for (const a of u.output.amount) v[a.unit] = (v[a.unit] ?? 0n) + BigInt(a.quantity);
  return v as { lovelace: bigint } & Record<string, bigint>;
}

export interface SettingsRead {
  utxo: UTxO;
  params: GiltParams;
}

/** The current Settings UTxO (re-read: a pause or update moves it). */
export async function readSettings(d: GiltDeployment, env: ChainEnv): Promise<SettingsRead> {
  const unit = d.settingsPolicy + d.settings.settingsTokenName;
  const [utxo] = await env.provider.fetchAddressUTxOs(d.settingsRef.output.address, unit);
  if (!utxo?.output.plutusData) throw new Error(`Settings UTxO (${unit}) not found`);
  const j = deserializeDatum<{ fields: PlutusJson[] }>(utxo.output.plutusData);
  return { utxo, params: parseProtocolSettings(j.fields[0], env.networkId) };
}

export interface AuctionRead {
  utxo: UTxO;
  datum: AuctionDatum;
}

export async function readAuction(d: GiltDeployment, env: ChainEnv, loanId: string): Promise<AuctionRead> {
  const h = d.scripts.hashes.auction;
  const [utxo] = await env.provider.fetchAddressUTxOs(scriptAddress(h, env.networkId), h + auctionName(loanId));
  if (!utxo?.output.plutusData) throw new Error(`auction ${loanId} not found`);
  return { utxo, datum: parseAuctionDatum(utxo.output.plutusData, env.networkId) };
}

export async function readUtxo(env: ChainEnv, ref: { txHash: string; outputIndex: number }): Promise<UTxO> {
  const [u] = await env.provider.fetchUTxOs(ref.txHash, ref.outputIndex);
  if (!u) throw new Error(`UTxO ${ref.txHash}#${ref.outputIndex} not found`);
  return u;
}

// ------------------------------------------------------ script sources

/**
 * Scripts that may be published as reference scripts: the Gilt validators by
 * their `GiltScripts` key, plus the CIP-113 core scripts a certificate
 * transaction runs (`plb`, `plg`, `coreTransfer`, `issuanceLogic`).
 */
export type RefScriptKey =
  | "auction"
  | "bid"
  | "vault"
  | "collateral"
  | "couponPolicy"
  | "issuance"
  | "issuanceMint"
  | "transfer"
  | "plb"
  | "plg"
  | "coreTransfer"
  | "issuanceLogic";

export type RefScripts = Partial<Record<RefScriptKey, UTxO>>;

/** Every key, in a publishing order that keeps each transaction small. */
export const ALL_REF_SCRIPTS: RefScriptKey[] = [
  "auction",
  "bid",
  "vault",
  "collateral",
  "couponPolicy",
  "issuance",
  "issuanceMint",
  "transfer",
  "plb",
  "plg",
  "coreTransfer",
  "issuanceLogic",
];

/** The applied script behind a key. */
export function scriptFor(d: GiltDeployment, key: RefScriptKey): PlutusScript {
  const c = d.core.core;
  switch (key) {
    case "plb":
      return c.programmableLogicBase;
    case "plg":
      return c.programmableLogicGlobal;
    case "coreTransfer":
      return c.transfer;
    case "issuanceLogic":
      return c.issuanceLogic;
    default:
      return d.scripts[key];
  }
}

/** The script as a part takes it: the published reference when there is one, else inline. */
export function scriptOf(
  d: GiltDeployment,
  key: RefScriptKey,
): PlutusScript | { reference: UTxO; scriptHash: string; version: "V3" } {
  const ref = d.refScripts?.[key];
  if (ref) return { reference: ref, scriptHash: scriptHashOf(scriptFor(d, key)), version: "V3" };
  return scriptFor(d, key);
}

/**
 * Publish reference scripts at the always-fail `manifest.hold` address, one
 * transaction per script (the auction and bid scripts do not fit one
 * transaction together). Each build chains on the previous one (`after`), so
 * submit them in order. Returns the refs to store as `GiltDeployment.refScripts`.
 */
export async function publishRefScripts(
  d: GiltDeployment,
  w: Wallet,
  env?: ChainEnv,
  keys: RefScriptKey[] = ["auction", "bid"],
): Promise<{ txs: BuiltTx[]; refScripts: RefScripts }> {
  const e = chainEnv(env);
  const address = scriptAddress(d.scripts.manifestHoldHash, e.networkId);
  const txs: BuiltTx[] = [];
  const refScripts: RefScripts = {};
  for (const key of keys) {
    const built = await buildTx(
      e,
      w,
      [output({ label: "ref", address, value: [], scriptRef: scriptFor(d, key) })],
      txs,
    );
    const o = built.outputs.find((x) => x.label === "ref");
    if (!o) throw new Error("publishRefScripts: reference output missing");
    refScripts[key] = builtToUtxo(built, o.outputIndex);
    txs.push(built);
  }
  return { txs, refScripts };
}

/** One output of a built transaction as a Mesh `UTxO` (reference script included). */
export function builtToUtxo(built: BuiltTx, outputIndex: number): UTxO {
  return toMeshUtxo(built.outputs[outputIndex]);
}

/** Refs of the outputs of `built` carrying `label`, in output order. */
export function outRefsLabelled(built: BuiltTx, prefix: string): { txHash: string; outputIndex: number }[] {
  return built.outputs
    .filter((o) => o.label?.startsWith(prefix))
    .map((o) => ({ txHash: o.txHash, outputIndex: o.outputIndex }));
}
