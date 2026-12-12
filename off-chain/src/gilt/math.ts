// Off-chain mirror of on-chain/lib/gilt/math.ak: identity, commitments,
// histogram, uniform-rate clearing, coupon schedule and fee arithmetic. Every
// function returns exactly what its Aiken counterpart does (math.test.ts runs
// the same vectors as on-chain/lib/gilt/math.test.ak).

import { serializeData } from "@meshsdk/core";

import { type CommitPreimage, commitPreimageToData, type OutRef, outRefToData } from "./datum.js";
import { blake2b224, blake2b256 } from "./hash.js";

export * from "./pure-math.js";

/** `loan_id = blake2b_224(cbor.serialise(seed: OutputReference))`. */
export function loanId(seed: OutRef): string {
  return blake2b224(serializeData(outRefToData(seed)));
}

/** `cbor.serialise(CommitPreimage)`. */
export function preimageCbor(p: CommitPreimage): string {
  return serializeData(commitPreimageToData(p));
}

/** `blake2b_256(cbor.serialise(CommitPreimage { loan_id, rate_bps, salt, owner }))`. */
export function commitment(p: CommitPreimage): string {
  if (!/^[0-9a-fA-F]{64}$/.test(p.salt)) throw new Error("salt must be exactly 32 bytes");
  return blake2b256(preimageCbor(p));
}

