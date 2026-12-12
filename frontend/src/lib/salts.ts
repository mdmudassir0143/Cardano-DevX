// Bid salts. A salt lives in this browser's localStorage and in backup files the
// user downloads; it never goes into a request. If both are lost the salts are
// re-derived from the wallet (deriveSalt) and matched back by commitment.

import { type BidView, commitment, deriveSalt, type OutRef } from "gilt-off-chain/browser";

export interface StoredBid {
  loanId: string;
  outRef?: OutRef;
  rateBps: number;
  salt: string;
  nonce: number;
}

/** The part of the connected wallet that salts need. */
export interface SaltWallet {
  keyHash: string;
  signData(hexMsg: string): Promise<{ signature: string }>;
}

const storageKey = (loanId: string) => `gilt:bids:${loanId}`;
const HEX64 = /^[0-9a-fA-F]{64}$/;

function valid(b: unknown, loanId?: string): b is StoredBid {
  if (typeof b !== "object" || b === null) return false;
  const x = b as Record<string, unknown>;
  const ref = x.outRef as Record<string, unknown> | undefined;
  return (
    typeof x.loanId === "string" &&
    (loanId === undefined || x.loanId === loanId) &&
    Number.isInteger(x.rateBps) &&
    (x.rateBps as number) >= 0 &&
    typeof x.salt === "string" &&
    HEX64.test(x.salt) &&
    Number.isInteger(x.nonce) &&
    (x.nonce as number) >= 0 &&
    (ref === undefined || (typeof ref.txHash === "string" && Number.isInteger(ref.outputIndex)))
  );
}

/** Replaces the stored bids of one loan. localStorage only. */
export function saveBids(loanId: string, bids: StoredBid[]): void {
  try {
    localStorage.setItem(storageKey(loanId), JSON.stringify(bids));
  } catch {
    // storage full or blocked: the salts stay re-derivable from the wallet
  }
}

export function loadBids(loanId: string): StoredBid[] {
  try {
    const raw = localStorage.getItem(storageKey(loanId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((b): b is StoredBid => valid(b, loanId)) : [];
  } catch {
    return [];
  }
}

/** Adds `incoming` to `existing`; a bid with a salt already held is replaced, so a re-derived outRef wins. */
export function mergeBids(existing: StoredBid[], incoming: StoredBid[]): StoredBid[] {
  const bySalt = new Map(existing.map((b) => [b.salt.toLowerCase(), b]));
  for (const b of incoming) bySalt.set(b.salt.toLowerCase(), b);
  return [...bySalt.values()].sort((a, b) => a.nonce - b.nonce);
}

export function exportBackup(loanId: string): Blob {
  return new Blob([JSON.stringify({ gilt: "bid-backup", version: 1, loanId, bids: loadBids(loanId) }, null, 2)], { type: "application/json" });
}

export async function importBackup(file: File): Promise<StoredBid[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error("This file is not a Gilt bid backup. Choose the JSON file you downloaded from the auction page.");
  }
  const bids = (parsed as { bids?: unknown } | null)?.bids;
  if (!Array.isArray(bids) || bids.length === 0 || !bids.every((b) => valid(b))) {
    throw new Error("This file is not a Gilt bid backup. Choose the JSON file you downloaded from the auction page.");
  }
  return bids as StoredBid[];
}

/** The commitment a stored bid opens, for the wallet that owns it. */
export const commitmentOf = (b: Pick<StoredBid, "loanId" | "rateBps" | "salt">, keyHash: string): string =>
  commitment({ loanId: b.loanId, rateBps: b.rateBps, salt: b.salt, owner: { kind: "key", hash: keyHash } });

/**
 * Re-derives salts from the wallet (nonces 0..n, n the number of own sealed
 * bids) and matches each against the sealed commitments over every admissible
 * rate. Returns the bids it could open, with their outRefs.
 */
export async function recoverSalts(wallet: SaltWallet, loanId: string, sealed: BidView[], rates: number[]): Promise<StoredBid[]> {
  const mine = sealed.filter((b) => b.datum.state.kind === "Sealed" && b.datum.owner.kind === "key" && b.datum.owner.hash.toLowerCase() === wallet.keyHash.toLowerCase());
  const open = new Map(mine.map((b) => [b.datum.state.kind === "Sealed" ? b.datum.state.commitment.toLowerCase() : "", b]));
  const found: StoredBid[] = [];
  for (let nonce = 0; nonce < mine.length && open.size > 0; nonce++) {
    const salt = await deriveSalt(wallet.signData, loanId, nonce);
    for (const rateBps of rates) {
      const c = commitmentOf({ loanId, rateBps, salt }, wallet.keyHash).toLowerCase();
      const bid = open.get(c);
      if (bid) {
        open.delete(c);
        found.push({ loanId, outRef: bid.ref, rateBps, salt, nonce });
        break;
      }
    }
  }
  return found;
}
