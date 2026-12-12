// Transaction history behind one small interface: which transactions moved an
// asset, the redeemers each ran (with the script and its data), its CIP-20
// message, and the chain tip. Mesh's `IFetcher` has no asset-history call,
// so the indexer is reached directly: Blockfrost (`assets/{unit}/transactions`,
// `txs/{hash}/redeemers`) or Koios (`asset_txs`, `tx_info`). `MemoryHistory`
// serves tests and fixture mode. Browser-safe: `fetch` only.

import type { DatumInput } from "./datum.js";

/** One redeemer of a transaction: the script it ran, for which purpose, with which data. */
export interface TxRedeemer {
  purpose: "spend" | "mint" | "withdraw" | "cert" | "vote" | "propose";
  /** Hash of the script the redeemer runs. */
  scriptHash: string;
  /** The redeemer data, CBOR hex or the detailed-schema JSON. */
  data: DatumInput;
}

/** A transaction that moved or minted an asset, with its block time (POSIX ms). */
export interface AssetTx {
  txHash: string;
  time: number;
}

export interface TxHistorySource {
  /** Every transaction that moved, minted or burnt `unit` (policy ++ name, hex), oldest first. */
  assetTxs(unit: string): Promise<AssetTx[]>;
  /** The redeemers of a transaction. */
  redeemers(txHash: string): Promise<TxRedeemer[]>;
  /** The CIP-20 message lines (label 674 `msg`) of a transaction, or null. */
  message(txHash: string): Promise<string[] | null>;
  /** The latest block's time, POSIX ms. */
  tipTime(): Promise<number>;
}

// ------------------------------------------------------------ in memory

/** A transaction as `MemoryHistory` keeps it. */
export interface HistoryRecord {
  txHash: string;
  /** POSIX ms. */
  time: number;
  /** Every unit the transaction moved, minted or burnt. */
  units: string[];
  redeemers: TxRedeemer[];
  message?: string[];
}

export class MemoryHistory implements TxHistorySource {
  readonly records = new Map<string, HistoryRecord>();
  /** The tip time `tipTime` returns (default: the latest record's time). */
  tip: number | null = null;

  constructor(records: HistoryRecord[] = []) {
    for (const r of records) this.add(r);
  }

  add(r: HistoryRecord): void {
    this.records.set(r.txHash, r);
  }

  async assetTxs(unit: string): Promise<AssetTx[]> {
    return [...this.records.values()]
      .filter((r) => r.units.includes(unit))
      .map((r) => ({ txHash: r.txHash, time: r.time }))
      .sort((a, b) => a.time - b.time);
  }

  async redeemers(txHash: string): Promise<TxRedeemer[]> {
    return this.records.get(txHash)?.redeemers ?? [];
  }

  async message(txHash: string): Promise<string[] | null> {
    return this.records.get(txHash)?.message ?? null;
  }

  async tipTime(): Promise<number> {
    if (this.tip !== null) return this.tip;
    return Math.max(0, ...[...this.records.values()].map((r) => r.time));
  }
}

// --------------------------------------------------------------- shared

type FetchFn = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  statusText?: string;
  json(): Promise<unknown>;
}>;

/** An indexer answered with an error status (429 rate limit, 403 bad key, …). */
export class HistoryError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    message: string,
  ) {
    super(message);
    this.name = "HistoryError";
  }
}

const PURPOSES: Record<string, TxRedeemer["purpose"]> = {
  spend: "spend",
  mint: "mint",
  reward: "withdraw",
  withdraw: "withdraw",
  cert: "cert",
  certify: "cert",
  vote: "vote",
  propose: "propose",
};

function purposeOf(p: unknown): TxRedeemer["purpose"] | null {
  return typeof p === "string" ? (PURPOSES[p.toLowerCase()] ?? null) : null;
}

function msgOf(json: unknown): string[] | null {
  const msg = (json as { msg?: unknown } | null)?.msg;
  if (typeof msg === "string") return [msg];
  if (Array.isArray(msg) && msg.every((m) => typeof m === "string")) return msg as string[];
  return null;
}

const defaultFetch = (): FetchFn => {
  const f = (globalThis as { fetch?: FetchFn }).fetch;
  if (!f) throw new Error("no fetch available: pass one");
  return f.bind(globalThis) as FetchFn;
};

// ------------------------------------------------------------ Blockfrost

export interface BlockfrostOptions {
  /** e.g. https://cardano-preprod.blockfrost.io/api/v0 */
  baseUrl: string;
  /** Sent as the `project_id` header (omit for a keyless, Blockfrost-compatible endpoint). */
  projectId?: string;
  fetch?: FetchFn;
}

export function blockfrostHistory(opts: BlockfrostOptions): TxHistorySource {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? defaultFetch();
  const headers: Record<string, string> = opts.projectId ? { project_id: opts.projectId } : {};
  const datumCache = new Map<string, string>();
  const get = async <T>(path: string, notFound?: T): Promise<T> => {
    const url = `${base}/${path}`;
    const r = await doFetch(url, { headers });
    if (r.status === 404 && notFound !== undefined) return notFound;
    if (!r.ok) throw new HistoryError(r.status, url, `Blockfrost ${r.status} on ${path}`);
    return (await r.json()) as T;
  };
  return {
    async assetTxs(unit) {
      const out: AssetTx[] = [];
      for (let page = 1; ; page++) {
        const rows = await get<{ tx_hash: string; block_time: number }[]>(
          `assets/${unit}/transactions?count=100&page=${page}&order=asc`,
          [],
        );
        for (const r of rows) out.push({ txHash: r.tx_hash, time: r.block_time * 1000 });
        if (rows.length < 100) return out;
      }
    },
    async redeemers(txHash) {
      const rows = await get<{ purpose: string; script_hash: string; redeemer_data_hash: string }[]>(`txs/${txHash}/redeemers`, []);
      const out: TxRedeemer[] = [];
      for (const r of rows) {
        const purpose = purposeOf(r.purpose);
        if (!purpose) continue;
        let cbor = datumCache.get(r.redeemer_data_hash);
        if (cbor === undefined) {
          cbor = (await get<{ cbor: string }>(`scripts/datum/${r.redeemer_data_hash}/cbor`)).cbor;
          datumCache.set(r.redeemer_data_hash, cbor);
        }
        out.push({ purpose, scriptHash: r.script_hash, data: cbor });
      }
      return out;
    },
    async message(txHash) {
      const rows = await get<{ label: string; json_metadata: unknown }[]>(`txs/${txHash}/metadata`, []);
      const row = rows.find((r) => r.label === "674");
      return row ? msgOf(row.json_metadata) : null;
    },
    async tipTime() {
      return (await get<{ time: number }>("blocks/latest")).time * 1000;
    },
  };
}

// ----------------------------------------------------------------- Koios

export interface KoiosOptions {
  /** e.g. https://preprod.koios.rest/api/v1 */
  baseUrl: string;
  /** Optional bearer token (higher rate limits). */
  token?: string;
  fetch?: FetchFn;
}

const KOIOS_PAGE = 1000;

export function koiosHistory(opts: KoiosOptions): TxHistorySource {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? defaultFetch();
  const headers: Record<string, string> = {
    accept: "application/json",
    ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
  };
  const call = async <T>(path: string, body?: unknown): Promise<T> => {
    const url = `${base}/${path}`;
    const r = await doFetch(
      url,
      body === undefined
        ? { headers }
        : { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) },
    );
    if (!r.ok) throw new HistoryError(r.status, url, `Koios ${r.status} on ${path}`);
    return (await r.json()) as T;
  };
  return {
    async assetTxs(unit) {
      const body = { _asset_policy: unit.slice(0, 56), _asset_name: unit.slice(56), _history: true };
      const out: AssetTx[] = [];
      for (let offset = 0; ; offset += KOIOS_PAGE) {
        const rows = await call<{ tx_hash: string; block_time: number }[]>(`asset_txs?limit=${KOIOS_PAGE}&offset=${offset}`, body);
        for (const r of rows) out.push({ txHash: r.tx_hash, time: r.block_time * 1000 });
        if (rows.length < KOIOS_PAGE) break;
      }
      return out.sort((a, b) => a.time - b.time);
    },
    async redeemers(txHash) {
      const rows = await call<
        { plutus_contracts?: { script_hash: string; input?: { redeemer?: { purpose?: string; datum?: { bytes?: string; value?: unknown } } } }[] | null }[]
      >("tx_info", {
        _tx_hashes: [txHash],
        _inputs: false,
        _metadata: false,
        _assets: false,
        _withdrawals: false,
        _certs: false,
        _scripts: true,
        _bytecode: false,
      });
      const out: TxRedeemer[] = [];
      for (const c of rows[0]?.plutus_contracts ?? []) {
        const r = c.input?.redeemer;
        const purpose = purposeOf(r?.purpose);
        const data = r?.datum?.bytes ?? (r?.datum?.value as DatumInput | undefined);
        if (!purpose || data === undefined || data === null) continue;
        out.push({ purpose, scriptHash: c.script_hash, data });
      }
      return out;
    },
    async message(txHash) {
      const rows = await call<{ metadata?: Record<string, unknown> | null }[]>("tx_metadata", { _tx_hashes: [txHash] });
      const m = rows[0]?.metadata?.["674"];
      return m === undefined ? null : msgOf(m);
    },
    async tipTime() {
      const rows = await call<{ block_time: number }[]>("tip");
      if (!rows[0]) throw new HistoryError(200, `${base}/tip`, "Koios returned no tip");
      return rows[0].block_time * 1000;
    },
  };
}
