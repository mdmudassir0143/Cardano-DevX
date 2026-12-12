// Blake2b over hex, the hashes the validators use (crypto.blake2b_224/256).
import { blake2b } from "@meshsdk/core-cst";

export function blake2b224(hex: string): string {
  return blake2b.hash(hex, 28);
}

export function blake2b256(hex: string): string {
  return blake2b.hash(hex, 32);
}
