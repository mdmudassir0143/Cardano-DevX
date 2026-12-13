// The only module of the auction page that builds transactions. It imports the
// off-chain builders and Mesh, so the page loads it on demand and Mesh stays out
// of the landing route and the shell.

import {
  cancelAuction,
  closeAuction,
  commitBids,
  fundWinner,
  type GiltDeployment,
  type GiltQuery,
  type OutRef,
  refundBid,
  revealBids,
  settleUnrevealed,
  walletFromBrowser,
  type ChainEnv,
} from "gilt-off-chain/browser";
import { BrowserWallet, BlockfrostProvider, KoiosProvider, SLOT_CONFIG_NETWORK } from "@meshsdk/core";
import { chooseProvider, readEnv } from "../../lib/env";

/** What the page needs from the connected wallet and the builders. Every method returns the submitted transaction's hash. */
export interface Session {
  keyHash: string;
  address: string;
  signData(hexMsg: string): Promise<{ signature: string }>;
  commit(loanId: string, bids: { rateBps: number; salt: string }[]): Promise<{ txHash: string; outRefs: OutRef[] }>;
  reveal(loanId: string, bids: { outRef: OutRef; rateBps: number; salt: string }[]): Promise<{ txHash: string }>;
  close(loanId: string): Promise<{ txHash: string }>;
  cancel(loanId: string): Promise<{ txHash: string }>;
  fund(ref: OutRef): Promise<{ txHash: string }>;
  refund(ref: OutRef): Promise<{ txHash: string }>;
  settle(ref: OutRef): Promise<{ txHash: string }>;
}

const EXAMPLE = "This is example data, so nothing can be sent. Open the app with a deployment to commit bids.";

export async function openSession(opts: { walletName: string; deployment?: GiltDeployment; query: GiltQuery }): Promise<Session> {
  const bw = await BrowserWallet.enable(opts.walletName);
  const w = await walletFromBrowser(bw);
  const d = opts.deployment;
  const choice = chooseProvider(readEnv());
  const provider = choice.kind === "blockfrost" ? new BlockfrostProvider(choice.projectId ?? choice.baseUrl) : new KoiosProvider(choice.baseUrl);
  const env: ChainEnv = {
    provider,
    slotConfig: SLOT_CONFIG_NETWORK.preprod,
    networkId: 0,
    now: () => opts.query.tipTime(),
    submit: (txHex) => w.signAndSubmit(txHex),
  };
  const need = (): GiltDeployment => {
    if (!d) throw new Error(EXAMPLE);
    return d;
  };
  const send = async (built: { txHex: string }) => ({ txHash: await w.signAndSubmit(built.txHex) });
  return {
    keyHash: w.keyHash,
    address: w.address,
    signData: (hexMsg) => bw.signData(hexMsg, w.address, false),
    async commit(loanId, bids) {
      const r = await commitBids(need(), w, loanId, bids, env);
      return { txHash: await w.signAndSubmit(r.txHex), outRefs: r.outRefs };
    },
    async reveal(loanId, bids) {
      const r = await revealBids(need(), w, loanId, bids, env);
      return { txHash: r.submitted ?? (await w.signAndSubmit(r.txHex)) };
    },
    close: async (loanId) => send(await closeAuction(need(), w, loanId, env)),
    cancel: async (loanId) => send(await cancelAuction(need(), w, loanId, { kind: "key" }, env)),
    fund: async (ref) => send(await fundWinner(need(), w, ref, env)),
    refund: async (ref) => send(await refundBid(need(), w, ref, env)),
    settle: async (ref) => send(await settleUnrevealed(need(), w, ref, env)),
  };
}
