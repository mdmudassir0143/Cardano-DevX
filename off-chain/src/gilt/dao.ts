// The DAO-treasury adapter's effect binding (spec/gilt.md §4.17), mirroring
// `effect_hash` in on-chain/lib/gilt/adapters.ak. A proposal approves one
// Gilt action by listing, in its `results`, the hash of the always-true
// native script `RequireAnyOf [RequireAllOf [], RequireSignature tag]` with
// `tag = blake2b_224(adapter_hash ++ cbor(GiltAction))`.

import type { NativeScript, PartEntry } from "@meshsdk/core";
import { certificate, serializeData, serializeRewardAddress } from "@meshsdk/core";

import { type GiltAction, giltActionToData } from "./datum.js";
import { blake2b224 } from "./hash.js";

/** CBOR of `[2, [[1, []], [0, h'<tag>']]]` up to the 28-byte tag. */
const EFFECT_SCRIPT_PREFIX = "8202828201808200581c";

export function giltActionTag(adapterHash: string, action: GiltAction): string {
  return blake2b224(adapterHash.toLowerCase() + serializeData(giltActionToData(action)));
}

export interface GiltActionEffect {
  tag: string;
  /** The native script (register its stake credential before EndProposal). */
  script: NativeScript;
  /** Its CBOR. */
  cbor: string;
  /** The effect hash the proposal's `results` must list. */
  hash: string;
}

export function giltActionEffect(adapterHash: string, action: GiltAction): GiltActionEffect {
  const tag = giltActionTag(adapterHash, action);
  const cbor = EFFECT_SCRIPT_PREFIX + tag;
  return {
    tag,
    script: { type: "any", scripts: [{ type: "all", scripts: [] }, { type: "sig", keyHash: tag }] },
    cbor,
    hash: blake2b224("00" + cbor),
  };
}

/**
 * Register the effect's stake credential (legacy `stake_registration`, no
 * script witness), so the library proposal can end with it as the winner.
 * Anyone can deregister it again (the script always validates, spec §4.17
 * "Effect griefing"): register it right before the action and re-register
 * if needed.
 */
export function effectRegistrationParts(effectHash: string, networkId: 0 | 1): PartEntry {
  return certificate.legacyStakeRegistration({ stake: serializeRewardAddress(effectHash, true, networkId) });
}
