// Gilt command line: `npx tsx src/cli.ts <command> [args]` (run from
// off-chain/). Every command mirrors one builder: it builds the transaction,
// signs it with the MNEMONIC wallet, submits it and waits for it to land.
// `--dry-run` builds and prints the size and hash without signing.
//
// Configuration comes from the environment (see src/node.ts `loadEnv`): the
// shared ../.env for the connection (INDEXER_URL → local Yaci devnet, else
// Demeter preprod with DEMETER_API_KEY, else public Koios) and the gitignored off-chain/.env for
// MNEMONIC. Secrets are never printed. The deployment is read from
// deploy/<network>.json (written by `deploy`).
//
// Bid salts made by `commit` are kept in off-chain/.gilt-bids.json
// (gitignored) until `reveal`: they must not leave this machine before the
// reveal.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { MeshWallet, SLOT_CONFIG_NETWORK, type UTxO, BlockfrostProvider } from "@meshsdk/core";

import { bundledBlueprint, hasBundledBlueprint } from "./blueprint.js";
import { chainTime, createProvider, loadEnv, waitForTx } from "./node.js";
import {
  type BuiltResult,
  cancelAuction,
  closeAuction,
  commitBids,
  createAuction,
  type OneShot,
  revealBids,
  type TermsInput,
} from "./gilt/auction.js";
import { type GiltParams, parseBidDatum } from "./gilt/datum.js";
import {
  accountOf,
  defaultDeploymentPath,
  deployGilt,
  devnetEnv,
  type GiltDeployment,
  type GiltNetwork,
  type Account,
  loadDeployment,
  makePreprodProvider,
  makeProvider,
  saveDeployment,
} from "./gilt/deploy.js";
import { crank } from "./gilt/keeper.js";
import {
  claimCoupon,
  fundWinner,
  graduate,
  recover,
  redeemCoupons,
  refundBid,
  releaseCollateral,
  repay,
  settleUnrevealed,
  sweepLeftover,
  transferCert,
  triggerDefault,
} from "./gilt/loan.js";
import { couponName } from "./gilt/names.js";
import { ALL_REF_SCRIPTS, type ChainEnv, publishRefScripts, scriptAddress } from "./gilt/tx.js";

// ------------------------------------------------------------- context

interface Ctx {
  network: GiltNetwork;
  env: ChainEnv;
  wallet: Account & { mesh: MeshWallet };
  deploymentPath: string;
  submit(r: BuiltResult): Promise<string>;
  dryRun: boolean;
}

async function context(dryRun: boolean): Promise<Ctx> {
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`set these first (off-chain/.env or ../.env): ${loaded.missing.join(", ")}`);
  const cfg = loaded.env;
  let env: ChainEnv;
  let mesh: MeshWallet;
  let network: GiltNetwork;
  let wait: (hash: string, address: string) => Promise<void>;
  if (cfg.provider.kind === "yaci") {
    network = "devnet";
    const provider = makeProvider(cfg.provider.url, cfg.provider.adminUrl);
    mesh = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: cfg.mnemonic } });
    await mesh.init();
    env = await devnetEnv(provider);
    wait = (hash, address) => waitForTx(provider, hash, address);
  } else {
    network = "preprod";
    // Koios goes through the harness provider, which also tells the core
    // deploy helpers which chain they drive.
    const provider = cfg.provider.kind === "koios" ? makePreprodProvider(cfg.provider.url) : (createProvider(cfg.provider) as BlockfrostProvider);
    mesh = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: cfg.mnemonic } });
    await mesh.init();
    env = { provider, slotConfig: SLOT_CONFIG_NETWORK.preprod, networkId: 0, now: () => chainTime(provider) };
    wait = (hash, address) => waitForTx(provider, hash, address);
  }
  const account = await accountOf(mesh);
  const wallet = { ...account, mesh };
  return {
    network,
    env,
    wallet,
    deploymentPath: defaultDeploymentPath(network),
    dryRun,
    async submit(r) {
      if (dryRun) {
        console.log(`dry run: ${r.txHex.length / 2} bytes, tx ${r.txHash}`);
        return r.txHash;
      }
      const hash = await mesh.submitTx(await mesh.signTx(r.txHex, true));
      await wait(hash, account.address);
      console.log(`submitted ${hash}`);
      return hash;
    },
  };
}

function deployment(ctx: Ctx): GiltDeployment {
  if (!existsSync(ctx.deploymentPath)) throw new Error(`no deployment at ${ctx.deploymentPath}: run \`just deploy ${ctx.network}\``);
  return loadDeployment(ctx.deploymentPath);
}

// ---------------------------------------------------------------- args

function outRef(s: string | undefined, what = "outref"): OneShot {
  const m = /^([0-9a-fA-F]{64})#(\d+)$/.exec(s ?? "");
  if (!m) throw new Error(`${what} must be <txHash>#<index>, got ${s ?? "nothing"}`);
  return { txHash: m[1].toLowerCase(), outputIndex: Number(m[2]) };
}

function hex(s: string | undefined, bytes: number, what: string): string {
  if (!s || !new RegExp(`^[0-9a-fA-F]{${bytes * 2}}$`).test(s)) throw new Error(`${what} must be ${bytes} bytes of hex`);
  return s.toLowerCase();
}

function amount(s: string | undefined, what: string): bigint {
  if (!s || !/^\d+$/.test(s)) throw new Error(`${what} must be a whole number of lovelace`);
  return BigInt(s);
}

// ----------------------------------------------------------- bid salts

/** off-chain/.gilt-bids.json, whatever the working directory (src/ and dist/ sit at the same depth). */
const BIDS_FILE = fileURLToPath(new URL("../.gilt-bids.json", import.meta.url));
type SavedBid = { loanId: string; outRef: OneShot; rateBps: number; salt: string };

function savedBids(): SavedBid[] {
  return existsSync(BIDS_FILE) ? (JSON.parse(readFileSync(BIDS_FILE, "utf8")) as SavedBid[]) : [];
}

/** Write `path` atomically: a temp file in the same directory, then rename. */
function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, path);
}

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2) + "\n";

// ------------------------------------------------------------ deploy

/** Protocol parameters for a fresh deployment (short windows suit the devnet demo). */
function defaultParams(feeAddress: string): GiltParams {
  return {
    feeBps: 50,
    feeAddress,
    penaltyBps: 200,
    tickBps: 25,
    maxTicks: 80,
    minCommitMs: 60_000,
    minRevealMs: 60_000,
    minFundingMs: 60_000,
    minGraceMs: 60_000,
    sweepDelayMs: 300_000,
    paused: false,
    attestor: null,
    requireAttestation: false,
  };
}

async function deploy(ctx: Ctx, network: string | undefined): Promise<void> {
  if (network !== ctx.network) throw new Error(`the environment points at ${ctx.network}; deploy ${network ?? "?"} needs its connection`);
  if (ctx.dryRun) throw new Error("deploy has no dry run");
  const env = ctx.env as ChainEnv & { provider: Parameters<typeof deployGilt>[0]["provider"] };
  // Each stage is recorded in <deployment>.partial.json as it lands, so a
  // failure half-way leaves the UTxOs it made on record.
  const partial = ctx.deploymentPath.replace(/\.json$/, ".partial.json");
  let d = await deployGilt({ network: ctx.network, provider: env.provider, payer: ctx.wallet }, defaultParams(ctx.wallet.address), {
    path: ctx.deploymentPath,
    onStage: (stage, progress) => {
      writeAtomic(partial, json({ stage, ...progress }));
      console.log(`deploy: ${stage} done`);
    },
  });
  rmSync(partial, { force: true });
  console.log(`deployed: manifest ${d.manifestRef.input.txHash}#${d.manifestRef.input.outputIndex}`);
  // deployGilt saved the deployment; save again after every reference script.
  const pub = await publishRefScripts(d, ctx.wallet, ctx.env, ALL_REF_SCRIPTS);
  for (const [i, tx] of pub.txs.entries()) {
    await ctx.submit({ txHex: tx.tx, txHash: tx.txHash, built: tx });
    const key = ALL_REF_SCRIPTS[i];
    d = { ...d, refScripts: { ...d.refScripts, [key]: pub.refScripts[key] } };
    saveDeployment(d, ctx.deploymentPath);
  }
  console.log(`reference scripts published; saved ${ctx.deploymentPath}`);
}

// ------------------------------------------------------------ commands

const USAGE = `usage: npx tsx src/cli.ts <command> [args] [--dry-run]

  status
  deploy <network>                      CIP-113 core, Settings, manifest, registration, reference scripts
  create <terms.json>                   CreateAuction (key borrower); prints the loan id
  cancel <loanId>                       CancelAuction (key borrower)
  commit <loanId> <rateBps>             one sealed bid; the salt is kept in ${BIDS_FILE}
  reveal <loanId>                       reveal every saved bid of the loan
  close <loanId>                        Close
  fund <bidTx#ix>                       Fund a winning bid (permissionless)
  refund <bidTx#ix>                     Refund
  settle <bidTx#ix>                     SettleUnrevealed
  repay <loanId> <lovelace>             Repay into the vault (capped at due(N) on funded lots)
  claim <certTx#ix>                     claim the next coupon (Advance)
  redeem <loanId>                       burn this wallet's coupons of the loan for ADA
  graduate <certTx#ix>                  Retire the final certificate for the principal coupon
  default <loanId>                      TriggerDefault
  recover <certTx#ix>                   Recover a collateral share after default
  release <loanId>                      Release the collateral (key borrower)
  sweep <loanId>                        SweepLeftover
  transfer <certTx#ix> <toStakeKeyHash> move a certificate
  crank                                 one keeper pass (close, fund, refund, settle, default)
  demo devnet                           scripted happy path: scenario 1 then 5 on fresh wallets`;

function printStatus(): void {
  if (!hasBundledBlueprint() || bundledBlueprint === null) {
    console.log("No blueprint bundled.");
    console.log("Build the on-chain component first:  just -f ../on-chain/Justfile build");
    return;
  }
  console.log(`Bundled on-chain blueprint: ${bundledBlueprint.validators.length} validators`);
  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }
  console.log(`Environment ready (${env.env.provider.kind}, ${env.env.network}).`);
}

async function run(argv: string[]): Promise<void> {
  const dryRun = argv.includes("--dry-run");
  const [command, ...args] = argv.filter((a) => a !== "--dry-run");
  if (command === undefined || command === "status") return printStatus();
  if (command === "help" || command === "--help") return void console.log(USAGE);
  if (command === "demo") {
    if (args[0] !== "devnet") throw new Error("demo <network>: only `devnet` is scripted (fresh faucet wallets and deployment)");
    loadEnv(); // INDEXER_URL / YACI_ADMIN_URL from ../.env
    // Loaded by path so the library build (tsc) does not pull the e2e harness into dist.
    const demo = "./e2e/demo.js";
    const { runDemo } = (await import(demo)) as { runDemo: () => Promise<void> };
    return runDemo();
  }
  const ctx = await context(dryRun);
  if (command === "deploy") return deploy(ctx, args[0]);
  const d = deployment(ctx);
  const w = ctx.wallet;
  const e = ctx.env;
  const key = { kind: "key" as const };

  switch (command) {
    case "create": {
      if (!args[0]) throw new Error("create <terms.json>");
      const raw = JSON.parse(readFileSync(args[0], "utf8"), (_k, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
      const terms: TermsInput = { ...raw, lot: BigInt(raw.lot), collateral: { ...raw.collateral, quantity: BigInt(raw.collateral.quantity) } };
      const r = await createAuction(d, w, terms, key, e);
      await ctx.submit(r);
      console.log(`loan ${r.loanId}`);
      return;
    }
    case "cancel":
      return void (await ctx.submit(await cancelAuction(d, w, hex(args[0], 28, "loanId"), key, e)));
    case "commit": {
      const loanId = hex(args[0], 28, "loanId");
      const rateBps = Number(args[1]);
      if (!Number.isSafeInteger(rateBps)) throw new Error("commit <loanId> <rateBps>");
      const salt = randomBytes(32).toString("hex");
      const r = await commitBids(d, w, loanId, [{ rateBps, salt }], e);
      // Keep the salt (and the outref, known from the build) before the bid
      // can land: a crash after submit must not lose what the reveal needs.
      if (!ctx.dryRun) writeAtomic(BIDS_FILE, json([...savedBids(), { loanId, outRef: r.outRefs[0], rateBps, salt }]));
      await ctx.submit(r);
      if (!ctx.dryRun) console.log(`bid ${r.outRefs[0].txHash}#${r.outRefs[0].outputIndex} (salt kept in ${BIDS_FILE})`);
      return;
    }
    case "reveal": {
      const loanId = hex(args[0], 28, "loanId");
      const saved = savedBids().filter((b) => b.loanId === loanId);
      if (saved.length === 0) throw new Error(`no saved bids for ${loanId} in ${BIDS_FILE}`);
      // A salt is saved before its commit is submitted, so an entry whose
      // commit never landed (or whose bid is already revealed or spent) has
      // no Sealed UTxO: skip it rather than fail the whole reveal.
      const bidScript = d.scripts.hashes.bid;
      const live = new Map<string, UTxO>();
      for (const u of await e.provider.fetchAddressUTxOs(scriptAddress(bidScript, e.networkId), bidScript + loanId)) {
        live.set(`${u.input.txHash}#${u.input.outputIndex}`, u);
      }
      const mine: SavedBid[] = [];
      for (const b of saved) {
        const u = live.get(`${b.outRef.txHash}#${b.outRef.outputIndex}`);
        if (u?.output.plutusData && parseBidDatum(u.output.plutusData, e.networkId).state.kind === "Sealed") mine.push(b);
        else console.log(`skipping ${b.outRef.txHash}#${b.outRef.outputIndex}: no unspent sealed bid there`);
      }
      if (mine.length === 0) throw new Error(`none of the saved bids of ${loanId} is sealed on-chain`);
      return void (await ctx.submit(await revealBids(d, w, loanId, mine, e)));
    }
    case "close": {
      const r = await closeAuction(d, w, hex(args[0], 28, "loanId"), e);
      await ctx.submit(r);
      console.log(`clearing ${JSON.stringify(r.clearing)}`);
      return;
    }
    case "fund":
      return void (await ctx.submit(await fundWinner(d, w, outRef(args[0], "bid"), e)));
    case "refund":
      return void (await ctx.submit(await refundBid(d, w, outRef(args[0], "bid"), e)));
    case "settle":
      return void (await ctx.submit(await settleUnrevealed(d, w, outRef(args[0], "bid"), e)));
    case "repay":
      return void (await ctx.submit(await repay(d, w, hex(args[0], 28, "loanId"), amount(args[1], "lovelace"), undefined, e)));
    case "claim":
      return void (await ctx.submit(await claimCoupon(d, w, outRef(args[0], "certificate"), e)));
    case "redeem": {
      const loanId = hex(args[0], 28, "loanId");
      const prefix = d.scripts.hashes.couponPolicy + couponName(loanId, 0n).slice(0, 32);
      const coupons = (await w.wallet.getUtxos()).filter((u: UTxO) => u.output.amount.some((a) => a.unit.startsWith(prefix)));
      return void (await ctx.submit(await redeemCoupons(d, w, loanId, coupons, e)));
    }
    case "graduate":
      return void (await ctx.submit(await graduate(d, w, outRef(args[0], "certificate"), e)));
    case "default":
      return void (await ctx.submit(await triggerDefault(d, w, hex(args[0], 28, "loanId"), e)));
    case "recover":
      return void (await ctx.submit(await recover(d, w, outRef(args[0], "certificate"), e)));
    case "release":
      return void (await ctx.submit(await releaseCollateral(d, w, hex(args[0], 28, "loanId"), key, e)));
    case "sweep":
      return void (await ctx.submit(await sweepLeftover(d, w, hex(args[0], 28, "loanId"), e)));
    case "transfer":
      return void (await ctx.submit(await transferCert(d, w, outRef(args[0], "certificate"), hex(args[1], 28, "toStakeKeyHash"), e)));
    case "crank": {
      const r = await crank(d, w, e, ctx.dryRun ? {} : { submit: (x) => ctx.submit(x) });
      const { txs: _txs, ...summary } = r;
      console.log(JSON.stringify(summary, null, 2));
      if (r.errors.length > 0) process.exitCode = 1;
      return;
    }
    default:
      throw new Error(`unknown command "${command}"\n${USAGE}`);
  }
}

run(process.argv.slice(2)).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
