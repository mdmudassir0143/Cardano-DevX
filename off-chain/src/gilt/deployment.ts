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
  if (!file.core?.config || !file.manifestSeed || !file.issuer || !file.settings || !file.hashes) {
    throw new Error(`${source}: missing core, manifestSeed, issuer, settings or hashes`);
  }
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
  for (const [k, v] of Object.entries(file.hashes)) {
    const now = scripts.hashes[k as keyof GiltScripts["hashes"]];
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
