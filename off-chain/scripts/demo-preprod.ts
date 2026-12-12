// Preprod deployment and one live demo loan (run from off-chain/):
//
//   npx tsx scripts/demo-preprod.ts [fund] [deploy] [demo]     (default: all)
//
//   fund    split the deployer wallet into deploy-sized UTxOs and fund the
//           three lender wallets
//   deploy  deployGilt + every reference script -> deploy/preprod.json
//   demo    one loan: create (display name), 6 sealed bids from 3 lenders,
//           reveal, close, fund -> deploy/preprod-demo.json (tx hashes)
//
// Connection: ../.env (CARDANO_NETWORK=preprod) and off-chain/.env (MNEMONIC);
// without INDEXER_URL / DEMETER_API_KEY the public Koios API is used. The
// lender wallets are random mnemonics kept in off-chain/.gilt-bids.json.demo
// (gitignored), together with the bid salts until their reveal. Nothing
// secret is printed or written anywhere else.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { applyCborEncoding, mConStr0, MeshWallet, mint, output, resolveScriptHash, type UTxO } from "@meshsdk/core";

import { type Account, accountOf } from "../src/cip113/devnet.js";
import { type BuiltResult, closeAuction, commitBids, createAuction, revealBids, type TermsInput } from "../src/gilt/auction.js";
import type { GiltParams } from "../src/gilt/datum.js";
import { defaultDeploymentPath, deployGilt, loadDeployment, makePreprodProvider, preprodEnv, saveDeployment } from "../src/gilt/deploy.js";
import { crank } from "../src/gilt/keeper.js";
import type { Clearing } from "../src/gilt/math.js";
import { ALL_REF_SCRIPTS, buildTx, publishRefScripts, type Wallet } from "../src/gilt/tx.js";
import { chainTime, loadEnv, waitForTx, waitUntil } from "../src/node.js";

const root = (rel: string) => fileURLToPath(new URL(`../../${rel}`, import.meta.url));
const SECRETS = fileURLToPath(new URL("../.gilt-bids.json.demo", import.meta.url));
const DEMO_FILE = root("deploy/preprod-demo.json");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errText = (e: unknown) => {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null) {
    try {
      return JSON.stringify(e);
    } catch {
      /* fall through */
    }
  }
  return String(e);
};
const ada = (n: number) => BigInt(n) * 1_000_000n;
const log = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${s}`);

// Demo terms (ms). Windows are minutes, not seconds: preprod blocks are ~20 s
// and Koios indexes a block a few seconds after it lands.
const LOT = ada(50);
const T = { commit: 4 * 60_000, reveal: 5 * 60_000, funding: 5 * 60_000, interval: 3 * 60_000, periods: 2, grace: 2 * 60_000 };
const BIDS: [string, number[]][] = [
  ["lender1", [500, 600, 700]],
  ["lender2", [800, 800]],
  ["lender3", [1500]],
];

// ------------------------------------------------------------ setup

const loaded = loadEnv();
if (!loaded.ok) throw new Error(`set these first: ${loaded.missing.join(", ")}`);
if (loaded.env.provider.kind !== "koios" || loaded.env.network !== "preprod") {
  throw new Error("this script targets preprod through Koios (CARDANO_NETWORK=preprod, no INDEXER_URL / DEMETER_API_KEY)");
}
const provider = makePreprodProvider(loaded.env.provider.url);

interface Secrets {
  lenders: Record<string, string[]>;
  bids: { loanId: string; wallet: string; outRef: { txHash: string; outputIndex: number }; rateBps: number; salt: string }[];
}
const secrets: Secrets = existsSync(SECRETS) ? JSON.parse(readFileSync(SECRETS, "utf8")) : { lenders: {}, bids: [] };
const saveSecrets = () => writeFileSync(SECRETS, JSON.stringify(secrets, null, 2), { mode: 0o600 });

interface Party extends Wallet {
  name: string;
  mesh: MeshWallet;
  account: Account;
}

async function party(name: string, words: string[]): Promise<Party> {
  const mesh = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
  await mesh.init();
  const base = await accountOf(mesh);
  // Reads of the wallet's UTxOs go to the indexer directly: MeshWallet caches
  // them, which would hand a build the inputs the last transaction spent.
  const fresh = new Proxy(mesh, {
    get(t, p, r) {
      if (p === "getUtxos") return () => provider.fetchAddressUTxOs(base.address);
      const v = Reflect.get(t, p, r);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  const account: Account = { ...base, wallet: fresh };
  return { name, mesh, account, address: base.address, keyHash: base.keyHash, wallet: { getUtxos: () => provider.fetchAddressUTxOs(base.address) } };
}

const deployer = await party("deployer", loaded.env.mnemonic);
const lenders: Record<string, Party> = {};
for (const [name] of BIDS) {
  secrets.lenders[name] ??= MeshWallet.brew() as string[];
  lenders[name] = await party(name, secrets.lenders[name]);
}
saveSecrets();
const env = preprodEnv(provider, deployer.account);

const lovelaceOf = (us: UTxO[]) => us.reduce((s, u) => s + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"), 0n);

/** Sign `r` with each signer, submit, and wait until the payer's address shows it. Retries a stale-input build. */
async function send(what: string, build: () => Promise<BuiltResult>, ...signers: Party[]): Promise<{ hash: string; r: BuiltResult }> {
  for (let attempt = 1; ; attempt++) {
    const r = await build();
    try {
      let tx = r.txHex;
      for (const s of signers) tx = await s.mesh.signTx(tx, true);
      const hash = await provider.submitTx(tx);
      await waitForTx(provider, hash, signers[0].address, 300_000);
      log(`${what}: ${hash}`);
      // The indexer's address view can trail the tx view by a few seconds: let it settle.
      await sleep(8_000);
      return { hash, r };
    } catch (err) {
      const m = errText(err);
      if (attempt < 4 && /BadInputsUTxO|ValueNotConserved|UnknownTransactionInput|already been spent|All inputs are spent|not confirmed/i.test(m)) {
        log(`${what}: retrying after: ${m.slice(0, 160)}`);
        await sleep(15_000);
        continue;
      }
      throw err;
    }
  }
}

// ------------------------------------------------------------ steps

async function fund(): Promise<void> {
  const mine = await provider.fetchAddressUTxOs(deployer.address);
  const total = lovelaceOf(mine);
  log(`deployer ${deployer.address}: ${Number(total) / 1e6} ADA in ${mine.length} UTxOs`);
  if (total < ada(1_500)) throw new Error("the deployer wallet needs at least 1500 test ADA (preprod faucet)");
  if (mine.length >= 9) return log("deployer already split");
  const outs = [ada(5), ...Array.from({ length: 8 }, () => ada(60))].map((v) => output({ address: deployer.address, value: { lovelace: v } }));
  for (const l of Object.values(lenders)) {
    outs.push(output({ address: l.address, value: { lovelace: ada(10) } }), output({ address: l.address, value: { lovelace: ada(300) } }));
  }
  await send("split deployer + fund lenders", async () => {
    const built = await buildTx(env, deployer, outs);
    return { txHex: built.tx, txHash: built.txHash, built };
  }, deployer);
}

/** Protocol parameters of the preprod deployment: minute-scale minimum windows. */
function params(): GiltParams {
  return {
    feeBps: 50,
    feeAddress: deployer.account.enterpriseAddress,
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

async function deploy(): Promise<void> {
  const path = defaultDeploymentPath("preprod");
  if (existsSync(path) && loadDeployment(path).refScripts && Object.keys(loadDeployment(path).refScripts ?? {}).length === ALL_REF_SCRIPTS.length) {
    return log(`already deployed: ${path}`);
  }
  let d = await deployGilt({ network: "preprod", provider, payer: deployer.account }, params(), {
    path,
    onStage: (stage) => log(`deploy: ${stage} done`),
  });
  log(`deployed; cip_policy ${d.scripts.hashes.cipPolicy}`);
  const pub = await publishRefScripts(d, deployer, env, ALL_REF_SCRIPTS);
  for (const [i, tx] of pub.txs.entries()) {
    await send(`reference script ${ALL_REF_SCRIPTS[i]}`, async () => ({ txHex: tx.tx, txHash: tx.txHash, built: tx }), deployer);
    d = { ...d, refScripts: { ...d.refScripts, [ALL_REF_SCRIPTS[i]]: pub.refScripts[ALL_REF_SCRIPTS[i]] } };
    saveDeployment(d, path);
  }
  log(`saved ${path}`);
}

const ALWAYS_TRUE = applyCborEncoding("5101010023259800a518a4d136564004ae69");
const TEST_POLICY = resolveScriptHash(ALWAYS_TRUE, "V3");

interface DemoRecord {
  loanId?: string;
  displayName: string;
  terms?: { lotLovelace: string; targetLots: number; minFillLots: number; maxRateBps: number; intervalMs: number; periods: number };
  steps: { step: string; txHash: string }[];
  clearing?: Clearing;
  funded?: string[];
  refunded?: string[];
  bids: { lender: string; rateBps: number; outRef: string }[];
}

async function demo(): Promise<void> {
  const d = loadDeployment(defaultDeploymentPath("preprod"));
  const rec: DemoRecord = existsSync(DEMO_FILE) ? JSON.parse(readFileSync(DEMO_FILE, "utf8")) : { displayName: "Gilt demo treasury", steps: [], bids: [] };
  const save = () => {
    mkdirSync(dirname(DEMO_FILE), { recursive: true });
    writeFileSync(DEMO_FILE, JSON.stringify(rec, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  };
  const step = (name: string, hash: string) => {
    rec.steps.push({ step: name, txHash: hash });
    save();
  };
  if (rec.loanId && rec.steps.some((s) => s.step === "fund")) return log(`demo already complete: loan ${rec.loanId}`);

  // Collateral: a test token minted to the borrower (the deployer).
  const hexName = Buffer.from("GILTDEMO").toString("hex");
  const unit = TEST_POLICY + hexName;
  const qty = 1_000n;
  const mintTx = await send("mint demo collateral", async () => {
    const built = await buildTx(env, deployer, [
      mint.plutus({ script: { code: ALWAYS_TRUE, version: "V3" }, redeemer: { data: mConStr0([]) }, assets: { [hexName]: qty } }),
      output({ address: deployer.address, value: { [unit]: qty } }),
    ]);
    return { txHex: built.tx, txHash: built.txHash, built };
  }, deployer);
  step("mint-collateral", mintTx.hash);

  const start = await chainTime(provider);
  const commitDeadline = start + T.commit;
  const revealDeadline = commitDeadline + T.reveal;
  const terms: TermsInput = {
    payout: deployer.address,
    lot: LOT,
    targetLots: 4,
    minFillLots: 2,
    maxRateBps: 2000,
    intervalMs: T.interval,
    periods: T.periods,
    graceMs: T.grace,
    fundingWindowMs: T.funding,
    commitDeadline,
    revealDeadline,
    collateral: { policy: TEST_POLICY, name: hexName, quantity: qty },
    display: { name: rec.displayName },
  };
  const created = await send("create auction", () => createAuction(d, deployer, terms, { kind: "key" }, env), deployer);
  const loanId = (created.r as Awaited<ReturnType<typeof createAuction>>).loanId;
  rec.loanId = loanId;
  rec.terms = { lotLovelace: LOT.toString(), targetLots: 4, minFillLots: 2, maxRateBps: 2000, intervalMs: T.interval, periods: T.periods };
  step("create", created.hash);
  log(`loan ${loanId}`);

  // Sealed bids (salts are kept in the gitignored secrets file until the reveal).
  for (const [name, rates] of BIDS) {
    const w = lenders[name];
    const bids = rates.map((rateBps) => ({ rateBps, salt: randomBytes(32).toString("hex") }));
    const { hash, r } = await send(`commit ${name} x${rates.length}`, () => commitBids(d, w, loanId, bids, env), w);
    const outRefs = (r as Awaited<ReturnType<typeof commitBids>>).outRefs;
    bids.forEach((b, i) => {
      secrets.bids.push({ loanId, wallet: name, outRef: outRefs[i], ...b });
      rec.bids.push({ lender: name, rateBps: 0, outRef: `${outRefs[i].txHash}#${outRefs[i].outputIndex}` });
    });
    saveSecrets();
    step(`commit-${name}`, hash);
  }

  log("waiting for the commit deadline ...");
  await waitUntil(provider, commitDeadline + 25_000);
  for (const [name] of BIDS) {
    const mine = secrets.bids.filter((b) => b.loanId === loanId && b.wallet === name);
    const { hash } = await send(`reveal ${name} x${mine.length}`, () => revealBids(d, lenders[name], loanId, mine, { ...env, submit: undefined }), lenders[name]);
    step(`reveal-${name}`, hash);
  }
  // Rates are public once revealed: record them in the demo file.
  for (const b of rec.bids) b.rateBps = secrets.bids.find((s) => `${s.outRef.txHash}#${s.outRef.outputIndex}` === b.outRef)?.rateBps ?? 0;
  save();

  log("waiting for the reveal deadline ...");
  await waitUntil(provider, revealDeadline + 25_000);
  const closed = await send("close", () => closeAuction(d, deployer, loanId, env), deployer);
  rec.clearing = (closed.r as Awaited<ReturnType<typeof closeAuction>>).clearing;
  step("close", closed.hash);
  log(`clearing ${JSON.stringify(rec.clearing)}`);

  rec.funded = [];
  rec.refunded = [];
  for (let pass = 0; pass < 6; pass++) {
    const res = await crank(d, deployer, env, {
      loanIds: [loanId],
      submit: async (r) => {
        const kind = r.built.outputs.some((o) => o.label?.startsWith("cert-")) ? "fund" : "refund";
        const { hash } = await send(`crank ${kind}`, async () => r, deployer);
        step(kind, hash);
        return hash;
      },
    });
    res.funded.forEach((x) => rec.funded!.push(x));
    res.refunded.forEach((x) => rec.refunded!.push(x));
    if (res.errors.length > 0) log(`crank errors: ${res.errors.join("; ").slice(0, 400)}`);
    if (res.txs.length === 0) break;
  }
  save();
  log("demo complete");
}

const phases = process.argv.slice(2);
const want = (p: string) => phases.length === 0 || phases.includes(p);
if (want("fund")) await fund();
if (want("deploy")) await deploy();
if (want("demo")) await demo();
