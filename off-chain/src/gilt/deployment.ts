// The deployment record and its JSON form, without file IO: browser-safe.
// `parseDeployment` re-derives every script from the bundled blueprint and
// checks the saved hashes; `deploymentToJson` is its inverse. The node-only
// `loadDeployment` / `saveDeployment` (./deploy.ts) wrap them with fs.

import type { CoreConfig, CoreDeployment, CoreRefs, Credential, OneShot, SettingsParams } from "@contracts-library/meshjs";
import type { UTxO } from "@meshsdk/core";

import { issuanceMintCompiledCode } from "../cip113/blueprint.js";
import { applyCoreScripts } from "../cip113/scripts.js";
import { applyGiltScripts, type GiltScripts } from "./scripts.js";
import type { RefScripts } from "./tx.js";

export type GiltNetwork = "devnet" | "preprod";

export interface AdapterConfig {
  /** Library smart-wallet policy the `wallet_auth` adapter accepts. */
  walletPolicy: string | null;
  /** Library DAO proposal policy the `dao_treasury` adapter accepts. */
  proposalPolicy: string | null;
  /** Optional smart-wallet policy the DAO treasury must also spend from. */
  treasuryWalletPolicy: string | null;
}

export interface GiltDeployment {
  network: GiltNetwork;
  core: CoreDeployment;
  scripts: GiltScripts;
  manifestRef: UTxO;
  settingsRef: UTxO;
  registered: true;
  // Everything needed to re-derive `scripts` (see parseDeployment).
  manifestSeed: OneShot;
  issuer: Credential;
  settings: SettingsParams;
  settingsPolicy: string;
  adapters: AdapterConfig;
  /** Published reference scripts (see `publishRefScripts` in ./tx.ts); inline when absent. */
  refScripts?: RefScripts;
}

/** The saved form (deploy/<network>.json, frontend/public/deployment.json). */
export interface DeploymentFile {
  version: 1;
  network: GiltNetwork;
  core: { config: CoreConfig; refs: CoreRefs & Record<string, UTxO> };
  manifestSeed: OneShot;
  issuer: Credential;
  settings: SettingsParams;
  settingsPolicy: string;
  adapters: AdapterConfig;
  manifestRef: UTxO;
  settingsRef: UTxO;
  registered: true;
  refScripts?: RefScripts;
  /** Hashes at deploy time; parsing re-derives and compares them. */
  hashes: GiltScripts["hashes"];
}

const HASH_KEYS = [
  "auction",
  "bid",
  "issuance",
  "cipPolicy",
  "transfer",
  "thirdParty",
  "couponPolicy",
  "vault",
  "collateral",
  "manifestPolicy",
] as const satisfies readonly (keyof GiltScripts["hashes"])[];

export function deploymentToJson(d: GiltDeployment): DeploymentFile {
  return {
    version: 1,
    network: d.network,
    core: { config: d.core.config, refs: d.core.refs as DeploymentFile["core"]["refs"] },
    manifestSeed: d.manifestSeed,
    issuer: d.issuer,
    settings: d.settings,
    settingsPolicy: d.settingsPolicy,
    adapters: d.adapters,
    manifestRef: d.manifestRef,
    settingsRef: d.settingsRef,
    registered: d.registered,
    ...(d.refScripts ? { refScripts: d.refScripts } : {}),
    hashes: d.scripts.hashes,
  };
}

/**
 * A deployment from its parsed JSON, every script re-derived from the bundled
 * blueprint. Throws if the file is not a version-1 deployment, or a
 * re-derived hash differs from the saved one (the blueprint changed since the
 * deploy). `source` names the file in error messages.
 */
export function parseDeployment(json: unknown, source = "deployment"): GiltDeployment {
  if (typeof json !== "object" || json === null) throw new Error(`${source}: not a deployment object`);
  const file = json as DeploymentFile;
  if (file.version !== 1) throw new Error(`${source}: unsupported deployment file version ${String(file.version)}`);
  if (file.network !== "devnet" && file.network !== "preprod") throw new Error(`${source}: unknown network ${String(file.network)}`);
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
  const need = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`${source}: missing/invalid ${what}`);
  };
  const isUtxo = (v: unknown) => isObj(v) && isObj(v.input) && isStr(v.input.txHash) && typeof v.input.outputIndex === "number" && isObj(v.output);
  const isOutRef = (v: unknown) => isObj(v) && isStr(v.txHash) && typeof v.outputIndex === "number";
  const f = json as Record<string, unknown>;
  need(isObj(f.core) && isObj(f.core.config), "core.config");
  const fcore = f.core as { config: CoreConfig; refs: unknown };
  need(isObj(fcore.refs) && Object.values(fcore.refs).every(isUtxo) && Object.keys(fcore.refs).length > 0, "core.refs");
  need(isOutRef(f.manifestSeed), "manifestSeed");
  need(isObj(f.issuer) && (f.issuer.kind === "key" || f.issuer.kind === "script") && isStr(f.issuer.hash), "issuer");
  need(isObj(f.settings) && isStr(f.settings.settingsTokenName), "settings.settingsTokenName");
  need(isStr(f.settingsPolicy), "settingsPolicy");
  need(isUtxo(f.manifestRef), "manifestRef");
  need(isUtxo(f.settingsRef), "settingsRef");
  need(f.registered === true, "registered");
  const ad = f.adapters;
  need(isObj(ad) && (["walletPolicy", "proposalPolicy", "treasuryWalletPolicy"] as const).every((k) => ad[k] === null || isStr(ad[k])), "adapters");
  need(isObj(f.hashes), "hashes");
  const savedHashes = f.hashes as Record<string, unknown>;
  for (const k of HASH_KEYS) need(isStr(savedHashes[k]), `hashes.${k}`);
  const core: CoreDeployment = {
    config: file.core.config,
    core: applyCoreScripts(file.core.config),
    refs: file.core.refs,
    issuanceMintCode: issuanceMintCompiledCode,
  };
  const scripts = applyGiltScripts(core, file.manifestSeed, file.issuer, {
    policy: file.settingsPolicy,
    name: file.settings.settingsTokenName,
  });
  for (const k of HASH_KEYS) {
    const v = file.hashes[k];
    const now = scripts.hashes[k];
    if (now !== v) {
      throw new Error(`${source}: ${k} hash ${v} does not match the bundled blueprint (${now}); redeploy`);
    }
  }
  return {
    network: file.network,
    core,
    scripts,
    manifestRef: file.manifestRef,
    settingsRef: file.settingsRef,
    registered: true,
    manifestSeed: file.manifestSeed,
    issuer: file.issuer,
    settings: file.settings,
    settingsPolicy: file.settingsPolicy,
    adapters: file.adapters,
    ...(file.refScripts ? { refScripts: file.refScripts } : {}),
  };
}
