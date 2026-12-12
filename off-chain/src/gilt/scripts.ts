// Applies the Gilt validators from the bundled blueprint over a CIP-113 core
// deployment, in dependency order:
//
//   manifest_nft(seed)            -> manifest_policy
//   auction, bid, coupon_policy, vault, collateral (manifest_policy)
//   transfer(registry_node_cs), third_party(registry_node_cs, issuer)
//   issuance(manifest_policy, registry_node_cs, issuer)
//   issuance_mint(Script(issuance), params_policy) -> cip_policy
//   wallet_auth(wallet_policy), dao_treasury(proposal, treasury_wallet?, auction)
//
// No validator bakes another's hash except through the manifest, so every
// hash lands in the GiltManifest datum (on-chain/lib/gilt/types.ak).

import {
  applyScript,
  type CoreDeployment,
  type Credential,
  credentialToData,
  type OneShot,
  scriptHashOf,
} from "@contracts-library/meshjs";
import { applyCborEncoding, mConStr0, mConStr1, type PlutusScript } from "@meshsdk/core";

import { type Blueprint, bundledBlueprint, findValidator } from "../blueprint.js";
import type { GiltManifest } from "./datum.js";

type HashKey =
  | "auction"
  | "bid"
  | "issuance"
  | "cipPolicy"
  | "transfer"
  | "thirdParty"
  | "couponPolicy"
  | "vault"
  | "collateral"
  | "manifestPolicy";

export interface GiltScripts {
  manifestNft: PlutusScript;
  manifestHold: PlutusScript;
  auction: PlutusScript;
  bid: PlutusScript;
  issuance: PlutusScript;
  transfer: PlutusScript;
  thirdParty: PlutusScript;
  couponPolicy: PlutusScript;
  vault: PlutusScript;
  collateral: PlutusScript;
  walletAuth(walletPolicy: string): PlutusScript;
  daoTreasury(proposalPolicy: string, treasuryWalletPolicy: string | null): PlutusScript;
  hashes: Record<HashKey, string>;
  /** The applied CIP-113 `issuance_mint` (the certificate policy, `cipPolicy`). */
  issuanceMint: PlutusScript;
  /** Hash of the always-fail manifest home. */
  manifestHoldHash: string;
  /** The GiltManifest datum these scripts imply. */
  manifest: GiltManifest;
}

/** The bundled blueprint, or a clear error when the on-chain build is missing. */
export function requireBlueprint(): Blueprint {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint bundled: build the on-chain component first (`just build`), then rebuild off-chain.",
    );
  }
  return bundledBlueprint;
}

const outRef = (r: OneShot) => mConStr0([r.txHash, r.outputIndex]);

export function applyGiltScripts(
  core: CoreDeployment,
  manifestSeed: OneShot,
  issuer: Credential,
  settings: { policy: string; name: string },
  blueprint: Blueprint = requireBlueprint(),
): GiltScripts {
  const code = (title: string) => findValidator(blueprint, title);
  const { registryNodeCs, paramsPolicy, programmableLogicBaseCred } = core.core;

  const manifestNft = applyScript(code("manifest.manifest_nft.mint"), [outRef(manifestSeed)]);
  const manifestPolicy = scriptHashOf(manifestNft);
  // Unparameterized: only the double-CBOR framing MeshJS expects.
  const manifestHold: PlutusScript = { code: applyCborEncoding(code("manifest.hold.spend")), version: "V3" };

  const auction = applyScript(code("auction.auction.spend"), [manifestPolicy]);
  const bid = applyScript(code("bid.bid.spend"), [manifestPolicy]);
  const couponPolicy = applyScript(code("gilt_bond.coupon_policy.mint"), [manifestPolicy]);
  const vault = applyScript(code("gilt_bond.vault.spend"), [manifestPolicy]);
  const collateral = applyScript(code("collateral.collateral.spend"), [manifestPolicy]);
  const transfer = applyScript(code("gilt_bond.transfer.withdraw"), [registryNodeCs]);
  const thirdParty = applyScript(code("gilt_bond.third_party.withdraw"), [
    registryNodeCs,
    credentialToData(issuer),
  ]);
  const issuance = applyScript(code("gilt_bond.issuance.withdraw"), [
    manifestPolicy,
    registryNodeCs,
    credentialToData(issuer),
  ]);
  const issuanceHash = scriptHashOf(issuance);
  // Same derivation as the library's `applyBond`: the governed policy is the
  // hash of `issuance_mint` applied to the minting-logic credential.
  const issuanceMint = applyScript(core.issuanceMintCode, [
    credentialToData({ kind: "script", hash: issuanceHash }),
    paramsPolicy,
  ]);

  const hashes: Record<HashKey, string> = {
    auction: scriptHashOf(auction),
    bid: scriptHashOf(bid),
    issuance: issuanceHash,
    cipPolicy: scriptHashOf(issuanceMint),
    transfer: scriptHashOf(transfer),
    thirdParty: scriptHashOf(thirdParty),
    couponPolicy: scriptHashOf(couponPolicy),
    vault: scriptHashOf(vault),
    collateral: scriptHashOf(collateral),
    manifestPolicy,
  };

  const walletAuthCode = code("adapters.wallet_auth.withdraw");
  const daoTreasuryCode = code("adapters.dao_treasury.withdraw");

  return {
    manifestNft,
    manifestHold,
    auction,
    bid,
    issuance,
    transfer,
    thirdParty,
    couponPolicy,
    vault,
    collateral,
    walletAuth: (walletPolicy) => applyScript(walletAuthCode, [walletPolicy]),
    daoTreasury: (proposalPolicy, treasuryWalletPolicy) =>
      applyScript(daoTreasuryCode, [
        proposalPolicy,
        treasuryWalletPolicy === null ? mConStr1([]) : mConStr0([treasuryWalletPolicy]),
        hashes.auction,
      ]),
    hashes,
    issuanceMint,
    manifestHoldHash: scriptHashOf(manifestHold),
    manifest: {
      auction: hashes.auction,
      bid: hashes.bid,
      issuance: hashes.issuance,
      cipPolicy: hashes.cipPolicy,
      transfer: hashes.transfer,
      thirdParty: hashes.thirdParty,
      couponPolicy: hashes.couponPolicy,
      vault: hashes.vault,
      collateral: hashes.collateral,
      registryNodeCs,
      plb: programmableLogicBaseCred.hash,
      settingsPolicy: settings.policy,
      settingsName: settings.name,
    },
  };
}
