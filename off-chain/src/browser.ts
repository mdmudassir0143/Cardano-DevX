// Browser entry ("gilt-off-chain/browser"): the transaction builders, datum
// codecs, math, names, salts, chain queries, transaction history, the CIP-30
// wallet adapter and `parseDeployment`, with no Node imports anywhere in its
// import graph (checked by `browser_entry_has_no_node_imports`). The node-only
// parts stay behind "gilt-off-chain/node" (env, providers, waits) and
// "gilt-off-chain/deploy" (deployment + file IO); the keeper, attestor, e2e
// harness and CLI are not exported here.
//
//   const d = parseDeployment(await (await fetch("/deployment.json")).json());
//   const q = createQuery(d, { fetcher, network: "preprod", history: koiosHistory({ baseUrl }) });
//   const w = await walletFromBrowser(await BrowserWallet.enable("eternl"));
export * from "./blueprint.js";
export * from "./gilt/auction.js";
export * from "./gilt/browser-wallet.js";
export * from "./gilt/datum.js";
export { type AdapterConfig, type DeploymentFile, deploymentToJson, type GiltDeployment, type GiltNetwork, parseDeployment } from "./gilt/deployment.js";
export * from "./gilt/loan.js";
export * from "./gilt/math.js";
export * from "./gilt/names.js";
export * from "./gilt/query.js";
export * from "./gilt/salt.js";
export * from "./gilt/tx.js";
