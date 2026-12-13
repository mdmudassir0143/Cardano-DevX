// The query seam. Live mode: a deployment JSON loads and a provider (Blockfrost
// or Koios) backs `createQuery`. Fixture mode: no deployment, a failed load, or
// `?fixture=<name>`; the same `GiltQuery` interface is served from fixtures.
// Mesh and off-chain are imported dynamically, only in live mode.

import type { GiltDeployment, GiltQuery } from "gilt-off-chain/browser";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { fixtureQuery, fixtures, type FixtureName } from "../fixtures";
import { AppLoader } from "../components/Loader";
import { type AppEnv, chooseProvider, readEnv } from "./env";

export interface GiltContextValue {
  query: GiltQuery;
  mode: "live" | "fixture";
  deployment?: GiltDeployment;
  fixtureName?: FixtureName;
}

export const QueryContext = createContext<GiltContextValue | null>(null);

export function useGilt(): GiltContextValue {
  const v = useContext(QueryContext);
  if (!v) throw new Error("useGilt must be used inside <QueryProvider>");
  return v;
}

export type LoadLive = (env: AppEnv) => Promise<{ query: GiltQuery; deployment: GiltDeployment }>;

/** Fetches the deployment JSON and builds a live query over the configured provider. */
export const loadLiveDefault: LoadLive = async (env) => {
  if (!env.deploymentUrl) throw new Error("no deployment configured");
  const res = await fetch(env.deploymentUrl);
  if (!res.ok) throw new Error(`deployment ${res.status}`);
  const json: unknown = await res.json();
  const [off, mesh] = await Promise.all([import("gilt-off-chain/browser"), import("@meshsdk/core")]);
  const deployment = off.parseDeployment(json, env.deploymentUrl);
  const choice = chooseProvider(env);
  // Mesh's Koios provider turns every failed UTxO lookup into an empty list, which the app would show
  // as "no auctions". Read UTxOs here instead and throw on a bad status.
  const koios = (url: string) => {
    const p = new mesh.KoiosProvider(url);
    const toUTxO = (p as unknown as { toUTxO: (u: unknown, address: string) => import("@meshsdk/core").UTxO }).toUTxO.bind(p);
    p.fetchAddressUTxOs = async (address: string, asset?: string) => {
      const res = await fetch(`${url}/address_info`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ _addresses: [address] }) });
      if (!res.ok) throw new Error(`Koios ${res.status}`);
      const data = (await res.json()) as { utxo_set?: unknown[] }[];
      const utxos = data.flatMap((i) => i.utxo_set ?? []).map((u) => toUTxO(u, address));
      return asset === undefined ? utxos : utxos.filter((u) => u.output.amount.some((a) => a.unit === asset));
    };
    return p;
  };
  // A URL (not a project id) selects Mesh's custom-endpoint mode, used for the key-adding proxy.
  const fetcher = choice.kind === "blockfrost" ? new mesh.BlockfrostProvider(choice.projectId ?? choice.baseUrl) : koios(choice.baseUrl);
  const history =
    choice.kind === "blockfrost"
      ? off.blockfrostHistory({ baseUrl: choice.baseUrl, ...(choice.projectId ? { projectId: choice.projectId } : {}) })
      : off.koiosHistory({ baseUrl: choice.baseUrl });
  const query = off.createQuery(deployment, { fetcher, network: "preprod", history });
  return { query, deployment };
};

const isFixtureName = (n: string | null): n is FixtureName => n !== null && n in fixtures;

export function QueryProvider({ children, env, loadLive = loadLiveDefault }: { children: ReactNode; env?: AppEnv; loadLive?: LoadLive }) {
  const appEnv = useMemo(() => env ?? readEnv(), [env]);
  const [params] = useSearchParams();
  const forced = params.get("fixture");
  const forcedName = isFixtureName(forced) ? forced : undefined;
  const wantLive = !forcedName && appEnv.deploymentUrl !== undefined;
  const [live, setLive] = useState<{ query: GiltQuery; deployment: GiltDeployment } | "failed" | undefined>();
  const loadRef = useRef(loadLive);

  useEffect(() => {
    if (!wantLive) return;
    let cancelled = false;
    loadRef.current(appEnv).then(
      (v) => !cancelled && setLive(v),
      () => !cancelled && setLive("failed"),
    );
    return () => {
      cancelled = true;
    };
  }, [wantLive, appEnv]);

  const value = useMemo<GiltContextValue | null>(() => {
    if (wantLive && live === undefined) return null; // still deciding
    if (wantLive && live !== "failed" && live) return { query: live.query, mode: "live", deployment: live.deployment };
    const name = forcedName ?? "cleared";
    return { query: fixtureQuery(fixtures[name]), mode: "fixture", fixtureName: name };
  }, [wantLive, live, forcedName]);

  if (!value) return <AppLoader label="Loading the deployment" />;
  return <QueryContext.Provider value={value}>{children}</QueryContext.Provider>;
}

export interface LiveResult<T> {
  data?: T;
  error?: Error;
  /** Seconds since the last good data; 0 while the latest poll succeeded. */
  staleSeconds: number;
}

const MAX_BACKOFF_MS = 60_000;

/**
 * Polls `fn` every `everyMs` (default 15 s). A failure keeps the last good
 * data, reports the error and retries with doubling delays up to a minute.
 */
export function useLive<T>(key: string, fn: (q: GiltQuery) => Promise<T>, everyMs = 15_000): LiveResult<T> {
  const { query } = useGilt();
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const [state, setState] = useState<{ data?: T; error?: Error; lastGood?: number }>({});
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    setState({});
    const tick = async () => {
      try {
        const data = await fnRef.current(query);
        if (cancelled) return;
        failures = 0;
        setState({ data, lastGood: Date.now() });
      } catch (e) {
        if (cancelled) return;
        failures += 1;
        const error = e instanceof Error ? e : new Error(String(e));
        setState((s) => ({ ...s, error }));
      }
      if (!cancelled) timer = setTimeout(() => void tick(), failures === 0 ? everyMs : Math.min(everyMs * 2 ** failures, MAX_BACKOFF_MS));
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [query, key, everyMs]);

  const failing = state.error !== undefined;
  useEffect(() => {
    if (!failing) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [failing]);

  const staleSeconds = failing && state.lastGood !== undefined ? Math.max(0, Math.floor((now - state.lastGood) / 1000)) : 0;
  return { ...(state.data !== undefined ? { data: state.data } : {}), ...(state.error ? { error: state.error } : {}), staleSeconds };
}
