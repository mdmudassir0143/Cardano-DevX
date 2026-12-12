// Test-only: turn a built transaction into the record an indexer would serve
// (Blockfrost `assets/{unit}/transactions` + `txs/{hash}/redeemers`, Koios
// `asset_txs` + `tx_info`): the units it moved or minted, its redeemers with
// the script each one runs, and its CIP-20 message.

import { type BuiltTxData, deserializeAddress } from "@meshsdk/core";

import type { HistoryRecord, MemoryHistory, TxRedeemer } from "../gilt/query.js";

type Proto = {
  body: { mint?: Record<string, Record<string, string>> | null; withdrawals?: Record<string, string> | null };
  auxiliary_data?: { metadata?: Record<string, Meta> | null } | null;
};
type Meta = { type: string; value: unknown };

const PURPOSE: Record<string, TxRedeemer["purpose"]> = {
  SPEND: "spend",
  MINT: "mint",
  REWARD: "withdraw",
  CERT: "cert",
  VOTE: "vote",
  VOTING_PROPOSAL: "propose",
};

function rewardHash(key: string): string {
  // Prototype withdrawals are keyed by reward address (bech32 or hex bytes).
  if (/^[0-9a-f]+$/i.test(key)) return key.slice(2);
  const a = deserializeAddress(key);
  return a.stakeScriptCredentialHash || a.stakeCredentialHash;
}

/** The record of `built`, included at `time` (POSIX ms). */
export function recordOf(built: BuiltTxData, time: number): HistoryRecord {
  const proto = built.prototype as unknown as Proto;
  const units = new Set<string>();
  for (const u of [...built.inputs, ...built.outputs]) for (const unit of Object.keys(u.value)) if (unit !== "lovelace") units.add(unit);
  const mint = proto.body.mint ?? {};
  for (const [policy, names] of Object.entries(mint)) for (const name of Object.keys(names)) units.add(policy + name);
  const policies = Object.keys(mint).sort();
  const rewards = Object.keys(proto.body.withdrawals ?? {})
    .map(rewardHash)
    .sort();
  const redeemers: TxRedeemer[] = built.redeemers.map((r) => {
    const purpose = PURPOSE[r.tag];
    let scriptHash = "";
    if (r.tag === "SPEND") scriptHash = deserializeAddress(built.inputs[r.index].address).scriptHash;
    else if (r.tag === "MINT") scriptHash = policies[r.index];
    else if (r.tag === "REWARD") scriptHash = rewards[r.index];
    return { purpose, scriptHash, data: r.data };
  });
  const msg = proto.auxiliary_data?.metadata?.["674"];
  let message: string[] | undefined;
  if (msg?.type === "MAP") {
    const entry = (msg.value as [Meta, Meta][]).find(([k]) => k.type === "STRING" && k.value === "msg");
    if (entry && entry[1].type === "LIST") message = (entry[1].value as Meta[]).map((m) => String(m.value));
  }
  return { txHash: built.txHash, time, units: [...units], redeemers, ...(message ? { message } : {}) };
}

/** Record `built` into `history` at `time`. */
export function record(history: MemoryHistory, built: BuiltTxData, time: number): void {
  history.add(recordOf(built, time));
}
