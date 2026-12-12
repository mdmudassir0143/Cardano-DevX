import { type AppEnv, chooseProvider } from "./env";

/** Whether a transaction is on chain, asked of the configured provider (Blockfrost or Koios). Network errors count as "not yet". */
export function confirmTx(env: AppEnv, doFetch: typeof fetch = (...a) => fetch(...a)): (txHash: string) => Promise<boolean> {
  const choice = chooseProvider(env);
  return async (txHash) => {
    try {
      if (choice.kind === "blockfrost") {
        const r = await doFetch(`https://cardano-preprod.blockfrost.io/api/v0/txs/${txHash}`, { headers: { project_id: choice.projectId } });
        return r.ok;
      }
      const r = await doFetch(`${choice.baseUrl.replace(/\/+$/, "")}/tx_status`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ _tx_hashes: [txHash] }),
      });
      if (!r.ok) return false;
      const rows = (await r.json()) as { num_confirmations?: number | null }[];
      return (rows[0]?.num_confirmations ?? 0) > 0;
    } catch {
      return false;
    }
  };
}
