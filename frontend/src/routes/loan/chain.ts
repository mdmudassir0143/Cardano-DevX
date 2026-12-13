// The only module of the loan page that builds transactions. It imports the
// off-chain builders and Mesh, so the page loads it on demand and Mesh stays out
// of the landing route and the shell.

import {
  claimCoupon,
  type ChainEnv,
  graduate,
  type GiltDeployment,
  type GiltQuery,
  type OutRef,
  recover,
  redeemCoupons,
  releaseCollateral,
  repay,
  transferCert,
  triggerDefault,
  walletFromBrowser,
} from "gilt-off-chain/browser";
import { BlockfrostProvider, BrowserWallet, KoiosProvider, SLOT_CONFIG_NETWORK } from "@meshsdk/core";
import { chooseProvider, readEnv } from "../../lib/env";

/** What the page needs from the connected wallet and the builders. Every method returns the submitted transaction's hash. */
export interface LoanSession {
  keyHash: string;
  address: string;
  repay(loanId: string, lovelace: bigint): Promise<{ txHash: string }>;
  claim(cert: OutRef): Promise<{ txHash: string }>;
  graduate(cert: OutRef): Promise<{ txHash: string }>;
  redeem(loanId: string): Promise<{ txHash: string }>;
  release(loanId: string): Promise<{ txHash: string }>;
  triggerDefault(loanId: string): Promise<{ txHash: string }>;
  recover(cert: OutRef): Promise<{ txHash: string }>;
  transfer(cert: OutRef, toStakeHash: string): Promise<{ txHash: string }>;
}

const EXAMPLE = "This is example data, so nothing can be sent. Open the app with a deployment to service a loan.";

export async function openLoanSession(opts: { walletName: string; deployment?: GiltDeployment; query: GiltQuery }): Promise<LoanSession> {
  const bw = await BrowserWallet.enable(opts.walletName);
  const w = await walletFromBrowser(bw);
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
    if (!opts.deployment) throw new Error(EXAMPLE);
    return opts.deployment;
  };
  const send = async (built: { txHex: string }) => ({ txHash: await w.signAndSubmit(built.txHex) });
  return {
    keyHash: w.keyHash,
    address: w.address,
    repay: async (loanId, lovelace) => send(await repay(need(), w, loanId, lovelace, { kind: "key" }, env)),
    claim: async (cert) => send(await claimCoupon(need(), w, cert, env)),
    graduate: async (cert) => send(await graduate(need(), w, cert, env)),
    async redeem(loanId) {
      const d = need();
      // This loan's coupons are named `take(loan_id, 16) ++ decimal`, under the coupon policy.
      const prefix = d.scripts.hashes.couponPolicy + loanId.slice(0, 32);
      const utxos = (await w.wallet.getUtxos()).filter((u) => u.output.amount.some((a) => a.unit.startsWith(prefix)));
      if (utxos.length === 0) throw new Error("This wallet holds no coupons of this loan. Claim a coupon first.");
      return send(await redeemCoupons(d, w, loanId, utxos, env));
    },
    release: async (loanId) => send(await releaseCollateral(need(), w, loanId, { kind: "key" }, env)),
    triggerDefault: async (loanId) => send(await triggerDefault(need(), w, loanId, env)),
    recover: async (cert) => send(await recover(need(), w, cert, env)),
    transfer: async (cert, toStakeHash) => send(await transferCert(need(), w, cert, toStakeHash, env)),
  };
}
