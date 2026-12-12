// One-time Gilt deployment (spec/gilt.md §4.1), in the binding order:
//
//   1. deployCore           the CIP-113 core (vendored harness, ../cip113)
//   2. settings launch      library `settings_typed` holding ProtocolSettings{gilt}
//   3. manifest mint        one-shot manifest NFT into `manifest.hold` with the
//                           GiltManifest datum (every script hash)
//   4. stake registrations  issuance, transfer, third_party (+ wallet_auth /
//                           dao_treasury when configured)
//   5. Register             the instrument's RegistryNode (frozen stance); it
//                           reads the manifest as a reference input, so it
//                           cannot share a transaction with step 3.
//
// After Register the registry-resolved programmable policy is checked against
// the manifest's `cip_policy`; any mismatch fails loudly. The result is saved
// to deploy/<network>.json and re-derived from it by `loadDeployment`.
//
// Node-only (fs). Network calls run on a Yaci devnet today; see
// `NodeContext`.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  type Bond,
  type CoreDeployment,
  type CoreRefs,
  type CoreConfig,
  type Credential,
  type OneShot,
  nodeAddress,
  registerParts,
  type RegistryNode,
  SETTINGS_TOKEN_NAME,
  type SettingsParams,
  launchParts,
  scriptAddressOf,
  settingsScriptAddress,
  settingsTypedScript,
} from "@contracts-library/meshjs";
import {
  deserializeDatum,
  mConStr0,
  mint,
  output,
  type PartEntry,
  referenceInput,
  resolveScriptHash,
  spend,
  type UTxO,
} from "@meshsdk/core";

import { issuanceMintCompiledCode } from "../cip113/blueprint.js";
import { deployCore } from "../cip113/deploy.js";
import {
  type Account,
  buildWith,
  chainNowMs,
  collateralOf,
  devnetSlotConfig,
  registerStakeCredential,
  signAndSubmit,
  waitForTx,
  type YaciProvider,
} from "../cip113/devnet.js";
import { applyCoreScripts } from "../cip113/scripts.js";
import {
  asBytes,
  type GiltManifest,
  type GiltParams,
  manifestToData,
  parseCredential,
  parseManifest,
  type PlutusJson,
  protocolSettingsToData,
} from "./datum.js";
import { MANIFEST_NAME } from "./names.js";
import { applyGiltScripts, type GiltScripts } from "./scripts.js";
import type { ChainEnv, RefScripts } from "./tx.js";

export type GiltParamsTs = GiltParams;
export type GiltNetwork = "devnet" | "preprod";

/**
 * What a deploy needs from the caller: a provider and a funded payer (also
 * the issuer and the Settings authority unless overridden). The vendored core
 * harness drives a Yaci devnet (YaciProvider + the devnet slot clock), which
 * is all Task 12 needs; preprod deployment plugs in here later.
 */
export interface NodeContext {
  network: GiltNetwork;
  provider: YaciProvider;
  payer: Account;
}

export interface AdapterConfig {
  /** Library smart-wallet policy the `wallet_auth` adapter accepts. */
  walletPolicy: string | null;
  /** Library DAO proposal policy the `dao_treasury` adapter accepts. */
  proposalPolicy: string | null;
  /** Optional smart-wallet policy the DAO treasury must also spend from. */
  treasuryWalletPolicy: string | null;
}

export interface DeployOptions {
  /** Registration authority and issuer-trigger credential (default: payer key). */
  issuer?: Credential;
  /** Settings apply delay in ms (default 0). */
  applyDelay?: number;
  adapters?: Partial<AdapterConfig>;
  /** Where to save the deployment (default: <repo>/deploy/<network>.json). */
  path?: string;
  /**
   * Called after each on-chain stage with everything created so far, so a
   * caller can persist it: a failure half-way then leaves a record of the
   * core, Settings and manifest UTxOs it already made.
   */
  onStage?: (stage: DeployStage, progress: Record<string, unknown>) => void;
}

export type DeployStage = "core" | "settings" | "manifest" | "stakes" | "registered";

export interface GiltDeployment {
  network: GiltNetwork;
  core: CoreDeployment;
  scripts: GiltScripts;
  manifestRef: UTxO;
  settingsRef: UTxO;
  registered: true;
  // Everything needed to re-derive `scripts` (see loadDeployment).
  manifestSeed: OneShot;
  issuer: Credential;
  settings: SettingsParams;
  settingsPolicy: string;
  adapters: AdapterConfig;
  /** Published reference scripts (see `publishRefScripts` in ./tx.ts); inline when absent. */
  refScripts?: RefScripts;
}

const MANIFEST_LOVELACE = 5_000_000n;
/** Settings UTxO lovelace: room for `current` and a pending `next` ProtocolSettings. */
const SETTINGS_LOVELACE = 5_000_000n;

/** <repo>/deploy/<network>.json (src/gilt and dist/gilt sit at the same depth). */
export function defaultDeploymentPath(network: GiltNetwork): string {
  return fileURLToPath(new URL(`../../../deploy/${network}.json`, import.meta.url));
}

/** Library Settings parameters for a Gilt Settings instance owned by `authKeyHash`. */
export function settingsParamsFor(seed: OneShot, authKeyHash: string, applyDelay: number): SettingsParams {
  const auth = { kind: "key", hash: authKeyHash } as const;
  return {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

// --------------------------------------------------------------- tx parts

/** Mint the one-shot manifest NFT into `manifest.hold` with the GiltManifest datum. */
export function manifestMintParts(scripts: GiltScripts, seed: UTxO, networkId: 0 | 1): PartEntry[] {
  return [
    spend.pubKey({ utxo: seed }),
    mint.plutus({
      script: scripts.manifestNft,
      redeemer: { data: mConStr0([]) },
      assets: { [MANIFEST_NAME]: 1n },
    }),
    output({
      address: scriptAddressOf(scripts.manifestHoldHash, networkId),
      value: { lovelace: MANIFEST_LOVELACE, [scripts.hashes.manifestPolicy + MANIFEST_NAME]: 1n },
      datum: { type: "inline", data: manifestToData(scripts.manifest) },
    }),
  ];
}

/** The origin node every fresh core deployment starts with (see deployCore). */
export const ORIGIN_NODE: RegistryNode = {
  key: "",
  next: "ff".repeat(30),
  mintingLogic: { kind: "key", hash: "" },
  transferLogic: { kind: "key", hash: "" },
  thirdPartyLogic: { kind: "key", hash: "" },
  unfrackingLogic: { kind: "key", hash: "" },
  globalStateCs: "",
};

/**
 * Register the instrument: the library's registry insert (frozen stance:
 * Gilt transfer / third-party, no unfracking), plus the manifest as a
 * reference input for the issuance `Register` mode. `registerParts` reads
 * only the fields set here from its `Bond`.
 */
export function registerGiltParts(
  core: CoreDeployment,
  scripts: GiltScripts,
  issuer: Credential,
  manifestRef: UTxO,
  covering: UTxO,
  coveringNode: RegistryNode,
): PartEntry[] {
  const bond = {
    config: { issuer },
    issuance: scripts.issuance,
    transfer: scripts.transfer,
    thirdParty: scripts.thirdParty,
    cipPolicy: scripts.hashes.cipPolicy,
  } as unknown as Bond;
  return [
    ...registerParts({ deployment: core, bond, covering, coveringNode }),
    referenceInput({ utxo: manifestRef }),
  ];
}

// ------------------------------------------------------------ verification

/**
 * The registry node keyed by the manifest's `cip_policy` must exist, carry
 * the node NFT, and pin the manifest's issuance / transfer / third-party
 * credentials; and the manifest UTxO must hold exactly the datum the scripts
 * imply. Throws with the first mismatch.
 */
export function assertRegistration(
  scripts: GiltScripts,
  registryNodeCs: string,
  nodeUtxos: UTxO[],
  manifestUtxo: UTxO,
): void {
  const onChain = manifestUtxo.output.plutusData;
  if (!onChain) throw new Error("manifest UTxO has no inline datum");
  const manifest: GiltManifest = parseManifest(onChain);
  for (const [k, v] of Object.entries(scripts.manifest)) {
    if (manifest[k as keyof GiltManifest] !== v) {
      throw new Error(`manifest.${k} on chain is ${manifest[k as keyof GiltManifest]}, expected ${v}`);
    }
  }
  const unit = registryNodeCs + manifest.cipPolicy;
  const node = nodeUtxos.find((u) => u.output.amount.some((a) => a.unit === unit && a.quantity === "1"));
  if (!node?.output.plutusData) {
    throw new Error(`no registry node for the manifest's cip_policy ${manifest.cipPolicy}`);
  }
  const fields = parseNodeFields(node.output.plutusData);
  const key = asBytes(fields[0]);
  if (key !== manifest.cipPolicy) {
    throw new Error(`registry resolves programmable policy ${key}, but the manifest's cip_policy is ${manifest.cipPolicy}`);
  }
  const pinned = (i: number, name: string, hash: string) => {
    const c = parseCredential(fields[i]);
    if (c.kind !== "script" || c.hash !== hash) {
      throw new Error(`registry node ${name} is ${c.kind}:${c.hash}, expected script:${hash}`);
    }
  };
  pinned(2, "minting logic", manifest.issuance);
  pinned(3, "transfer logic", manifest.transfer);
  pinned(4, "third-party logic", manifest.thirdParty);
}

function parseNodeFields(datum: string): PlutusJson[] {
  // RegistryNode { key, next, minting, transfer, third_party, unfracking, global_state_cs }
  const j = deserializeDatum<{ fields?: PlutusJson[] }>(datum);
  if (!Array.isArray(j.fields) || j.fields.length !== 7) throw new Error("not a RegistryNode datum");
  return j.fields;
}

// ------------------------------------------------------------------ deploy

async function outputAt(provider: YaciProvider, txHash: string, address: string): Promise<UTxO> {
  const outs = await provider.fetchUTxOs(txHash);
  const found = outs.find((u) => u.output.address === address);
  if (!found) throw new Error(`no output at ${address} in ${txHash}`);
  return found;
}

/** Seeds must not drag tokens into the launch / mint (an ADA-only UTxO, at least 5 ADA). */
const SEED_MIN_LOVELACE = 5_000_000n;

async function freshUtxo(payer: Account, exclude: UTxO): Promise<UTxO> {
  const key = (u: UTxO) => `${u.input.txHash}#${u.input.outputIndex}`;
  const ada = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
  const candidates = (await payer.wallet.getUtxos())
    .filter((x) => key(x) !== key(exclude))
    .filter((x) => x.output.amount.every((a) => a.unit === "lovelace") && ada(x) >= SEED_MIN_LOVELACE)
    .sort((a, b) => (ada(b) > ada(a) ? 1 : ada(b) < ada(a) ? -1 : 0));
  if (!candidates[0]) throw new Error("payer has no spare ADA-only UTxO of at least 5 ADA");
  return candidates[0];
}

async function submit(ctx: NodeContext, parts: PartEntry[]): Promise<string> {
  const tx = await buildWith(ctx.provider, ctx.payer, parts);
  const hash = await signAndSubmit(ctx.payer, tx);
  await waitForTx(ctx.provider, hash);
  return hash;
}

export async function deployGilt(
  ctx: NodeContext,
  params: GiltParamsTs,
  options: DeployOptions = {},
): Promise<GiltDeployment> {
  if (ctx.network !== "devnet") {
    throw new Error(`deployGilt: only the devnet core harness is wired up (got ${ctx.network})`);
  }
  const networkId = 0 as const;
  const issuer: Credential = options.issuer ?? { kind: "key", hash: ctx.payer.keyHash };
  const adapters: AdapterConfig = {
    walletPolicy: options.adapters?.walletPolicy ?? null,
    proposalPolicy: options.adapters?.proposalPolicy ?? null,
    treasuryWalletPolicy: options.adapters?.treasuryWalletPolicy ?? null,
  };

  // 1. CIP-113 core.
  const { funding: _funding, refs, ...rest } = await deployCore(ctx.provider, ctx.payer);
  const core: CoreDeployment = { ...rest, refs };
  const progress: Record<string, unknown> = { network: ctx.network, core: { config: core.config, refs: core.refs }, issuer, adapters };
  const stage = (name: DeployStage, more: Record<string, unknown> = {}) => {
    Object.assign(progress, more);
    options.onStage?.(name, progress);
  };
  stage("core");
  const collateral = await collateralOf(ctx.payer);

  // 2. Settings.
  const settingsSeed = await freshUtxo(ctx.payer, collateral);
  const settings = settingsParamsFor(settingsSeed.input, ctx.payer.keyHash, options.applyDelay ?? 0);
  const settingsScript = settingsTypedScript(settings);
  const settingsPolicy = resolveScriptHash(settingsScript.code, settingsScript.version);
  const settingsTx = await submit(
    ctx,
    launchParts({
      script: settingsScript,
      seedUtxo: settingsSeed,
      datum: { current: protocolSettingsToData(params), next: null, nextApply: null },
      applyAuth: settings.applyAuth,
      networkId,
      // Every propose / apply keeps this lovelace while the datum grows (a
      // pending `next` doubles it): the library's 1.5 ADA default cannot hold
      // a proposal, so a pause could never be proposed.
      minUtxoLovelace: SETTINGS_LOVELACE,
    }),
  );
  const settingsRef = await outputAt(ctx.provider, settingsTx, settingsScriptAddress(settingsScript, networkId));
  stage("settings", { settings, settingsPolicy, settingsRef });

  // 3. Manifest.
  const manifestSeed = await freshUtxo(ctx.payer, collateral);
  const scripts = applyGiltScripts(core, manifestSeed.input, issuer, {
    policy: settingsPolicy,
    name: settings.settingsTokenName,
  });
  const manifestTx = await submit(ctx, manifestMintParts(scripts, manifestSeed, networkId));
  const manifestRef = await outputAt(
    ctx.provider,
    manifestTx,
    scriptAddressOf(scripts.manifestHoldHash, networkId),
  );
  stage("manifest", { manifestSeed: manifestSeed.input, manifestRef, hashes: scripts.hashes });

  // 4. Stake credentials (legacy registration: no publish redeemer needed).
  const stakes = [scripts.hashes.issuance, scripts.hashes.transfer, scripts.hashes.thirdParty];
  if (adapters.walletPolicy) stakes.push(resolveScriptHash(scripts.walletAuth(adapters.walletPolicy).code, "V3"));
  if (adapters.proposalPolicy) {
    stakes.push(
      resolveScriptHash(scripts.daoTreasury(adapters.proposalPolicy, adapters.treasuryWalletPolicy).code, "V3"),
    );
  }
  for (const hash of stakes) await registerStakeCredential(ctx.provider, ctx.payer, hash);
  stage("stakes", { stakes });

  // 5. Register against the origin node, then verify.
  await submit(
    ctx,
    registerGiltParts(core, scripts, issuer, manifestRef, core.refs.originNode, ORIGIN_NODE),
  );
  const nodes = await ctx.provider.fetchAddressUTxOs(nodeAddress(core));
  assertRegistration(scripts, core.core.registryNodeCs, nodes, manifestRef);
  stage("registered");

  const deployment: GiltDeployment = {
    network: ctx.network,
    core,
    scripts,
    manifestRef,
    settingsRef,
    registered: true,
    manifestSeed: { txHash: manifestSeed.input.txHash, outputIndex: manifestSeed.input.outputIndex },
    issuer,
    settings,
    settingsPolicy,
    adapters,
  };
  saveDeployment(deployment, options.path ?? defaultDeploymentPath(ctx.network));
  return deployment;
}

// ------------------------------------------------------------ persistence

interface DeploymentFile {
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
  /** Hashes at deploy time; loading re-derives and compares them. */
  hashes: GiltScripts["hashes"];
}

export function saveDeployment(d: GiltDeployment, path: string): void {
  const file: DeploymentFile = {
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
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(file, null, 2) + "\n");
}

/**
 * Load a saved deployment and re-derive every script from the bundled
 * blueprint. Throws if a re-derived hash differs from the saved one (the
 * blueprint changed since the deploy).
 */
export function loadDeployment(path: string): GiltDeployment {
  const file = JSON.parse(readFileSync(path, "utf8")) as DeploymentFile;
  if (file.version !== 1) throw new Error(`unsupported deployment file version ${file.version}`);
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
      throw new Error(`${path}: ${k} hash ${v} does not match the bundled blueprint (${now}); redeploy`);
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

// Devnet plumbing Task-level callers need alongside deployGilt.
export { accountOf, makeProvider } from "../cip113/devnet.js";

/**
 * The chain environment of the auction / loan builders on a Yaci devnet: its
 * 1 s slot clock (derived from the tip, as the devnet evaluator does), the
 * tip time as "now", and a `submit` that signs with `payer` (used by
 * `revealBids`' BadInputsUTxO retry).
 */
export async function devnetEnv(provider: YaciProvider, payer?: Account): Promise<ChainEnv> {
  return {
    provider,
    slotConfig: await devnetSlotConfig(),
    networkId: 0,
    now: chainNowMs,
    ...(payer ? { submit: (tx: string) => signAndSubmit(payer, tx) } : {}),
  };
}
export type { Account } from "../cip113/devnet.js";
