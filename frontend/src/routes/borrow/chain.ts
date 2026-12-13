// The only module of the borrow page that builds transactions. It imports the
// off-chain builders and Mesh, so the page loads it on demand and Mesh stays out
// of the landing route and the shell.

import {
  createAuction,
  type BorrowerAuth,
  type ChainEnv,
  type GiltDeployment,
  type GiltQuery,
  type OutRef,
  readSettings,
  readUtxo,
  walletFromBrowser,
} from "gilt-off-chain/browser";
import { BlockfrostProvider, BrowserWallet, KoiosProvider, SLOT_CONFIG_NETWORK } from "@meshsdk/core";
import { chooseProvider, readEnv } from "../../lib/env";
import type { Bounds } from "./terms";

export interface WalletAsset {
  policy: string;
  name: string;
  quantity: bigint;
}

export interface ProposalInfo {
  ref: OutRef;
  /** Policy id and asset name of the proposal NFT the UTxO holds. */
  nft: string;
}

export type AuthChoice = { kind: "key" } | { kind: "smartWallet"; address: string } | { kind: "dao"; ref: OutRef };

export interface CreateInput {
  lot: bigint;
  targetLots: number;
  minFillLots: number;
  maxRateBps: number;
  intervalMs: number;
  periods: number;
  graceMs: number;
  fundingWindowMs: number;
  commitDeadline: number;
  revealDeadline: number;
  collateral: { policy: string; name: string; quantity: bigint };
  payout?: string;
  display?: { name: string };
  auth: AuthChoice;
}

export interface BorrowSession {
  keyHash: string;
  address: string;
  assets(): Promise<WalletAsset[]>;
  readProposal(ref: OutRef): Promise<ProposalInfo>;
  create(input: CreateInput): Promise<{ txHash: string; loanId: string }>;
}

const EXAMPLE = "This is example data, so nothing can be sent. Open the app with a deployment to create an auction.";

function makeEnv(query: GiltQuery, submit: (txHex: string) => Promise<string>): ChainEnv {
  const choice = chooseProvider(readEnv());
  const provider = choice.kind === "blockfrost" ? new BlockfrostProvider(choice.projectId ?? choice.baseUrl) : new KoiosProvider(choice.baseUrl);
  return { provider, slotConfig: SLOT_CONFIG_NETWORK.preprod, networkId: 0, now: () => query.tipTime(), submit };
}

/** The protocol Settings a borrower's terms must respect. */
export async function loadBounds(deployment: GiltDeployment, query: GiltQuery): Promise<Bounds> {
  const { params: s } = await readSettings(deployment, makeEnv(query, async () => ""));
  return {
    tickBps: s.tickBps,
    maxTicks: s.maxTicks,
    minCommitMs: s.minCommitMs,
    minRevealMs: s.minRevealMs,
    minFundingMs: s.minFundingMs,
    minGraceMs: s.minGraceMs,
    paused: s.paused,
  };
}

export async function openBorrowSession(opts: { walletName: string; deployment?: GiltDeployment; query: GiltQuery }): Promise<BorrowSession> {
  const bw = await BrowserWallet.enable(opts.walletName);
  const w = await walletFromBrowser(bw);
  const env = makeEnv(opts.query, (txHex) => w.signAndSubmit(txHex));
  const need = (): GiltDeployment => {
    if (!opts.deployment) throw new Error(EXAMPLE);
    return opts.deployment;
  };
  return {
    keyHash: w.keyHash,
    address: w.address,
    async assets() {
      const balance = await bw.getBalance();
      return balance
        .filter((a) => a.unit !== "lovelace" && a.unit.length >= 56)
        .map((a) => ({ policy: a.unit.slice(0, 56), name: a.unit.slice(56), quantity: BigInt(a.quantity) }));
    },
    async readProposal(ref) {
      const u = await readUtxo(env, ref);
      const nft = u.output.amount.find((a) => a.unit !== "lovelace" && a.quantity === "1");
      if (!nft) throw new Error("that output holds no proposal NFT");
      return { ref, nft: nft.unit };
    },
    async create(input) {
      const d = need();
      const { auth, display, payout, ...rest } = input;
      let borrowerAuth: BorrowerAuth;
      if (auth.kind === "key") borrowerAuth = { kind: "key" };
      else
        throw new Error(
          auth.kind === "smartWallet"
            ? "A smart wallet borrower needs the wallet's library script and member keys, which this deployment does not carry. Create the auction with the off-chain library, then manage it here."
            : "A DAO borrower needs the proposal's library script, which this deployment does not carry. Create the auction with the off-chain library, then manage it here.",
        );
      const r = await createAuction(d, w, { ...rest, ...(payout ? { payout } : {}), ...(display ? { display } : {}) }, borrowerAuth, env);
      return { txHash: await w.signAndSubmit(r.txHex), loanId: r.loanId };
    },
  };
}
