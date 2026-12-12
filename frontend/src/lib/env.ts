// Build-time configuration (frontend/.env.example). Blockfrost when a project
// id is set, Koios otherwise. `readEnv` takes the raw record so tests can pass
// their own; the app passes `import.meta.env`.

export type NetworkName = "preprod";

export interface AppEnv {
  network: NetworkName;
  blockfrostProjectId?: string;
  koiosUrl: string;
  /** URL of the deployment JSON; unset means fixture mode. */
  deploymentUrl?: string;
}

export type ProviderChoice = { kind: "blockfrost"; projectId: string } | { kind: "koios"; baseUrl: string };

export const DEFAULT_KOIOS_URL = "https://preprod.koios.rest/api/v1";

/** Browsers cannot call Koios directly (no CORS headers), so the dev and preview servers proxy it at /koios. */
const proxiedKoios = () => (typeof location !== "undefined" && /^https?:/.test(location.origin) ? `${location.origin}/koios` : DEFAULT_KOIOS_URL);

type Raw = Record<string, string | boolean | undefined>;

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

export function readEnv(raw: Raw = import.meta.env as Raw): AppEnv {
  const projectId = text(raw.VITE_BLOCKFROST_PROJECT_ID);
  const deploymentUrl = text(raw.VITE_DEPLOYMENT);
  return {
    network: "preprod",
    ...(projectId ? { blockfrostProjectId: projectId } : {}),
    koiosUrl: text(raw.VITE_KOIOS_URL) ?? proxiedKoios(),
    ...(deploymentUrl ? { deploymentUrl } : {}),
  };
}

export function chooseProvider(env: AppEnv): ProviderChoice {
  return env.blockfrostProjectId ? { kind: "blockfrost", projectId: env.blockfrostProjectId } : { kind: "koios", baseUrl: env.koiosUrl };
}

export const explorerTxUrl = (hash: string) => `https://preprod.cardanoscan.io/transaction/${hash}`;
