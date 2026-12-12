// Test-only in-memory chain (excluded from the build, see tsconfig.json): a
// fetcher over a mutable UTxO set, fixed protocol parameters and cost models,
// and a settable clock. `apply(built)` spends a built transaction's inputs and
// adds its outputs, so builders can be chained offline while Mesh's local
// evaluator runs the real validators against the mocked state.

import { registryNodeToData, SETTINGS_TOKEN_NAME, scriptAddressOf, type SettingsParams } from "@contracts-library/meshjs";
import {
  type BuiltTxData,
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  type IFetcher,
  pubKeyAddress,
  serializeAddressObj,
  serializeData,
  type SlotConfig,
  toMeshUtxo,
  type UTxO,
} from "@meshsdk/core";

import type { GiltParams } from "../gilt/datum.js";
import { manifestToData, settingsDatumFor } from "../gilt/datum.js";
import type { GiltDeployment } from "../gilt/deploy.js";
import { MANIFEST_NAME } from "../gilt/names.js";
import { applyGiltScripts } from "../gilt/scripts.js";
import type { ChainEnv, Wallet } from "../gilt/tx.js";
import { protocolParamsToData } from "../cip113/data.js";
import { fakeCore } from "./core.js";

const key = (txHash: string, i: number) => `${txHash}#${i}`;

export class MockChain implements Partial<IFetcher> {
  readonly utxos = new Map<string, UTxO>();
  private counter = 0;

  /** A fresh, unique transaction hash. */
  nextHash(): string {
    this.counter += 1;
    return this.counter.toString(16).padStart(64, "e");
  }

  add(u: UTxO): UTxO {
    this.utxos.set(key(u.input.txHash, u.input.outputIndex), u);
    return u;
  }

  /** A UTxO at `address` holding `amount`, with an optional inline datum (CBOR). */
  mint(address: string, amount: Record<string, bigint>, plutusData?: string): UTxO {
    return this.add({
      input: { txHash: this.nextHash(), outputIndex: 0 },
      output: {
        address,
        amount: Object.entries(amount).map(([unit, q]) => ({ unit, quantity: q.toString() })),
        ...(plutusData ? { plutusData } : {}),
      },
    });
  }

  apply(built: BuiltTxData): void {
    for (const i of built.inputs) this.utxos.delete(key(i.txHash, i.outputIndex));
    for (const o of built.outputs) this.add(toMeshUtxo(o));
  }

  at(address: string): UTxO[] {
    return [...this.utxos.values()].filter((u) => u.output.address === address);
  }

  async fetchAddressUTxOs(address: string, asset?: string): Promise<UTxO[]> {
    return this.at(address).filter((u) => !asset || u.output.amount.some((a) => a.unit === asset));
  }

  async fetchUTxOs(hash: string, index?: number): Promise<UTxO[]> {
    return [...this.utxos.values()].filter(
      (u) => u.input.txHash === hash && (index === undefined || u.input.outputIndex === index),
    );
  }

  async fetchProtocolParameters(): Promise<typeof DEFAULT_PROTOCOL_PARAMETERS> {
    return DEFAULT_PROTOCOL_PARAMETERS;
  }

  async fetchCostModels(): Promise<number[][]> {
    return COST_MODELS;
  }
}

export const COST_MODELS = [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST];

export const SLOTS: SlotConfig = {
  zeroTime: 1_700_000_000_000,
  zeroSlot: 0,
  slotLength: 1000,
  startEpoch: 0,
  epochLength: 432_000,
};

export function keyAddress(hash: string): string {
  return serializeAddressObj(pubKeyAddress(hash), 0);
}

export interface Clock {
  now: number;
}

export function envFor(chain: MockChain, clock: Clock): ChainEnv {
  return {
    provider: chain as unknown as IFetcher,
    slotConfig: SLOTS,
    networkId: 0,
    now: () => clock.now,
    params: DEFAULT_PROTOCOL_PARAMETERS,
    costModels: COST_MODELS,
  };
}

/** A key wallet over the mock chain, funded with `lovelace` (and any extra assets). */
export function fundedWallet(chain: MockChain, hash: string, extra: Record<string, bigint> = {}): Wallet {
  const address = keyAddress(hash);
  chain.mint(address, { lovelace: 5_000_000n });
  chain.mint(address, { lovelace: 2_000_000_000n });
  if (Object.keys(extra).length > 0) chain.mint(address, { lovelace: 5_000_000n, ...extra });
  return { address, keyHash: hash, wallet: { getUtxos: async () => chain.at(address) } };
}

export const SETTINGS_POLICY = "5e".repeat(28);

export function giltParams(over: Partial<GiltParams> = {}): GiltParams {
  return {
    feeBps: 100,
    feeAddress: keyAddress("fe".repeat(28)),
    penaltyBps: 200,
    tickBps: 50,
    maxTicks: 40,
    minCommitMs: 60_000,
    minRevealMs: 60_000,
    minFundingMs: 60_000,
    minGraceMs: 30_000,
    sweepDelayMs: 60_000,
    paused: false,
    attestor: null,
    requireAttestation: false,
    ...over,
  };
}

/**
 * A deployment over a fake CIP-113 core, with its manifest and Settings UTxOs
 * placed in `chain`. `walletPolicy` / `proposalPolicy` configure the adapters.
 */
export function fakeDeployment(
  chain: MockChain,
  params: GiltParams = giltParams(),
  adapters: Partial<GiltDeployment["adapters"]> = {},
): GiltDeployment {
  const core = fakeCore();
  const issuer = { kind: "key" as const, hash: "0c".repeat(28) };
  const manifestSeed = { txHash: "aa".repeat(32), outputIndex: 0 };
  const scripts = applyGiltScripts(core, manifestSeed, issuer, { policy: SETTINGS_POLICY, name: SETTINGS_TOKEN_NAME });
  const manifestRef = chain.mint(
    scriptAddressOf(scripts.manifestHoldHash, 0),
    { lovelace: 5_000_000n, [scripts.hashes.manifestPolicy + MANIFEST_NAME]: 1n },
    serializeData(manifestToData(scripts.manifest)),
  );
  const settingsRef = chain.mint(
    scriptAddressOf(SETTINGS_POLICY, 0),
    { lovelace: 5_000_000n, [SETTINGS_POLICY + SETTINGS_TOKEN_NAME]: 1n },
    serializeData(settingsDatumFor(params)),
  );
  return {
    network: "devnet",
    core,
    scripts,
    manifestRef,
    settingsRef,
    registered: true,
    manifestSeed,
    issuer,
    settings: { settingsTokenName: SETTINGS_TOKEN_NAME } as SettingsParams,
    settingsPolicy: SETTINGS_POLICY,
    adapters: {
      walletPolicy: adapters.walletPolicy ?? null,
      proposalPolicy: adapters.proposalPolicy ?? null,
      treasuryWalletPolicy: adapters.treasuryWalletPolicy ?? null,
    },
  };
}

/**
 * Place the CIP-113 core state a certificate transaction reads into `chain`:
 * the protocol-params UTxO (params NFT, `ProtocolParams` datum) and the
 * registry node keyed by the deployment's `cip_policy`, pinning the Gilt
 * issuance / transfer / third-party credentials (the shape `registerGiltParts`
 * writes). Returns the deployment with `core.refs.protocolParams` set.
 */
export function withCoreState(chain: MockChain, d: GiltDeployment): GiltDeployment {
  const c = d.core.core;
  const protocolParams = chain.mint(
    scriptAddressOf(c.paramsPolicy, 0),
    { lovelace: 2_000_000n, [c.paramsPolicy + PROTOCOL_PARAMS_NAME]: 1n },
    serializeData(
      protocolParamsToData({
        programmableLogicGlobalCred: { kind: "script", hash: c.programmableLogicGlobalHash },
        issuanceLogicCred: { kind: "script", hash: c.issuanceLogicHash },
        transferCred: { kind: "script", hash: c.transferHash },
        thirdPartyCred: { kind: "script", hash: c.thirdPartyHash },
        upgradeCred: { kind: "script", hash: c.upgradeMultisigHash },
        pendingUpgradeCred: null,
      }),
    ),
  );
  const h = d.scripts.hashes;
  chain.mint(
    scriptAddressOf(c.registryNodeCs, 0),
    { lovelace: 2_000_000n, [c.registryNodeCs + h.cipPolicy]: 1n },
    serializeData(
      registryNodeToData({
        key: h.cipPolicy,
        next: "ff".repeat(30),
        mintingLogic: { kind: "script", hash: h.issuance },
        transferLogic: { kind: "script", hash: h.transfer },
        thirdPartyLogic: { kind: "script", hash: h.thirdParty },
        unfrackingLogic: { kind: "key", hash: "" },
        globalStateCs: "",
      }),
    ),
  );
  return { ...d, core: { ...d.core, refs: { ...d.core.refs, protocolParams } } };
}

const PROTOCOL_PARAMS_NAME = Buffer.from("ProtocolParams").toString("hex");
