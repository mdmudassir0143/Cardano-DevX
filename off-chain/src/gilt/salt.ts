// Deterministic bid salts, re-derivable from the wallet alone:
// salt = blake2b_256(signData(utf8("gilt-bid:") ++ loan_id ++ u32be(nonce)).signature).
// CIP-30 signData signs with Ed25519, which is deterministic, so the same
// wallet, loan and nonce always give the same salt; it never leaves the
// browser before the reveal.

import { blake2b256 } from "./hash.js";

const PREFIX = "67696c742d6269643a"; // utf8 "gilt-bid:"

/** The hex message a bidder signs for salt `nonce` of loan `loanId`. */
export function saltMessage(loanId: string, nonce: number): string {
  if (!Number.isInteger(nonce) || nonce < 0 || nonce > 0xffffffff) {
    throw new Error(`nonce must be a u32, got ${nonce}`);
  }
  return PREFIX + loanId.toLowerCase() + nonce.toString(16).padStart(8, "0");
}

export async function deriveSalt(
  signData: (hexMsg: string) => Promise<{ signature: string }>,
  loanId: string,
  nonce: number,
): Promise<string> {
  const msg = saltMessage(loanId, nonce);
  const { signature } = await signData(msg);
  return blake2b256(signature);
}
