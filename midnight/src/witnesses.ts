// Witnesses for contracts/eligibility.compact. They run on the member's (or
// the operator's) machine; nothing here reaches the Midnight ledger except
// what the circuits disclose.

import type { WitnessContext } from "@midnight-ntwrk/compact-runtime";

import type { Ledger, Witnesses } from "../contracts/managed/eligibility/contract/index.js";

/** Private state: the caller's secret key and, for a member, its audited reserve (lovelace). */
export interface EligibilityPrivateState {
  readonly secretKey: Uint8Array;
  readonly reserve: bigint;
}

export const witnesses: Witnesses<EligibilityPrivateState> = {
  secretKey: ({ privateState }: WitnessContext<Ledger, EligibilityPrivateState>) => [privateState, privateState.secretKey],
  memberReserve: ({ privateState }: WitnessContext<Ledger, EligibilityPrivateState>) => [privateState, privateState.reserve],
  memberPath: ({ privateState, ledger }: WitnessContext<Ledger, EligibilityPrivateState>, leaf: Uint8Array) => {
    const path = ledger.members.findPathForLeaf(leaf);
    // No path: hand back a dummy one; the circuit's `path.leaf == leaf` and
    // `checkRoot` asserts then reject the call with a clear message.
    return [privateState, path ?? { leaf: new Uint8Array(32), path: Array.from({ length: 16 }, () => ({ sibling: { field: 0n }, goes_left: false })) }];
  },
};
