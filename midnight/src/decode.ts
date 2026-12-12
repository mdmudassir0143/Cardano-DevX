// Decode the eligibility contract's public state, as the Midnight indexer
// serves it (`ContractAction.state`, hex of a serialized ContractState), into
// the list of Cardano credentials a verified proof marked eligible. This is
// the decoder the Gilt attestor (off-chain/src/gilt/attestor.ts) is given.

import { ContractState } from "@midnight-ntwrk/compact-runtime";

import { ledger } from "../contracts/managed/eligibility/contract/index.js";

export interface EligibleCredential {
  /** Cardano payment key hash or script hash, 56 hex chars. */
  hash: string;
  kind: "key" | "script";
}

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** Every credential in the `eligible` map of a ledger view. */
export function eligibleOf(l: ReturnType<typeof ledger>): EligibleCredential[] {
  const out: EligibleCredential[] = [];
  for (const [cred, isScript] of l.eligible) out.push({ hash: hex(cred), kind: isScript ? "script" : "key" });
  return out;
}

/** Decode indexer state hex (a serialized ContractState) into eligible credentials. Throws on malformed state. */
export function eligibleFromStateHex(stateHex: string): EligibleCredential[] {
  if (!/^([0-9a-fA-F]{2})+$/.test(stateHex)) throw new Error("contract state is not hex");
  const state = ContractState.deserialize(Buffer.from(stateHex, "hex"));
  return eligibleOf(ledger(state.data));
}
