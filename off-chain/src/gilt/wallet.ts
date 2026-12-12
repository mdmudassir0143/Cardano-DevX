// Smart-wallet helpers (design §6a.1, spec/gilt.md §4.17 Demo 1).
//
// A library smart wallet counts only the UTxO carrying its NFT, so a
// smart-wallet borrower's `payout` is the council's native M-of-N script
// address (the same keys as the wallet's floor). Fund pays principal there,
// in parallel and tagged; `sweepToWallet` later moves those UTxOs into the
// wallet with one library `Deposit`.

import { invokeWithdrawalScript, walletDepositRedeemer } from "@contracts-library/meshjs";
import {
  guard,
  type NativeScript,
  output,
  type PartEntry,
  type PlutusScript,
  serializeNativeScript,
  spend,
  type UTxO,
} from "@meshsdk/core";

import type { BuiltResult } from "./auction.js";
import type { GiltDeployment } from "./deploy.js";
import { buildTx, type ChainEnv, chainEnv, validityPart, valueOf, type Wallet } from "./tx.js";

/** The council's native M-of-N script over the members' payment keys. */
export function councilScript(memberKeyHashes: string[], required: number): NativeScript {
  if (required < 1 || required > memberKeyHashes.length) throw new Error(`cannot require ${required} of ${memberKeyHashes.length}`);
  return { type: "atLeast", required, scripts: memberKeyHashes.map((keyHash) => ({ type: "sig", keyHash })) };
}

/** The council's payout address (enterprise, no stake). */
export function councilAddress(script: NativeScript, networkId: 0 | 1): string {
  return serializeNativeScript(script, undefined, networkId).address;
}

export interface SweepOptions {
  /** The library smart-wallet script (its hash = the wallet policy). */
  walletScript: PlutusScript;
  /** Signatures the council script requires (default 2, the demo's 2-of-3). */
  required?: number;
  /** Depositor scripts listed in the wallet datum (each runs as withdraw-0). */
  depositorScripts?: PlutusScript[];
}

/**
 * Sweep the council payout UTxOs `from` into the smart wallet (library
 * `Deposit`): every `from` UTxO is spent with the council's native script
 * (M-of-N over `councilWallets`' keys; the first `required` of them sign and
 * the first pays the fee), and the wallet UTxO is recreated with its datum
 * unchanged and everything swept added. The PayoutTag datums on `from` are
 * dropped: they only guard the paying transaction.
 */
export async function sweepToWallet(
  d: GiltDeployment,
  councilWallets: Wallet[],
  walletUtxo: UTxO,
  from: UTxO[],
  opts: SweepOptions,
  env?: ChainEnv,
): Promise<BuiltResult> {
  void d;
  const e = chainEnv(env);
  if (councilWallets.length === 0) throw new Error("sweepToWallet: no council wallets");
  if (from.length === 0) throw new Error("sweepToWallet: nothing to sweep");
  const required = opts.required ?? 2;
  const script = councilScript(councilWallets.map((w) => w.keyHash), required);
  const address = councilAddress(script, e.networkId);
  for (const u of from) {
    if (u.output.address !== address) throw new Error(`${u.input.txHash}#${u.input.outputIndex} is not at the council address ${address}`);
  }
  const raw = walletUtxo.output.plutusData;
  if (!raw) throw new Error("the wallet UTxO has no inline datum");
  const total = valueOf(walletUtxo);
  for (const u of from) for (const [unit, q] of Object.entries(valueOf(u))) total[unit] = (total[unit] ?? 0n) + q;
  const parts: PartEntry[] = [
    from.map((utxo) => spend.native({ utxo, script })),
    councilWallets.slice(0, required).map((w) => guard.pubKey({ keyHash: w.keyHash })),
    (opts.depositorScripts ?? []).map(invokeWithdrawalScript),
    spend.plutus({
      utxo: walletUtxo,
      script: opts.walletScript,
      redeemer: { data: (tx) => walletDepositRedeemer(tx.output("wallet")) },
    }),
    output({
      label: "wallet",
      address: walletUtxo.output.address,
      value: total,
      datum: { type: "inline", data: { type: "CBOR", content: raw } },
    }),
    await validityPart(e, {}),
  ];
  const built = await buildTx(e, councilWallets[0], parts);
  return { txHex: built.tx, txHash: built.txHash, built };
}
