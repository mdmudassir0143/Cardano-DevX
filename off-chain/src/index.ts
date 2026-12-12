// Library entry point. Re-exports the framework-agnostic core so the package
// can be imported from a backend or a frontend:
//
//   import { bundledBlueprint, commitment, deriveSalt } from "gilt-off-chain";
//
// Node-only helpers (building a provider and wallet from environment
// variables, waiting for the chain) live behind the "gilt-off-chain/node"
// subpath, and the one-time deployment (CIP-113 core, Settings, manifest,
// registration; reads/writes deploy/<network>.json) behind
// "gilt-off-chain/deploy", so neither reaches a browser bundle.
export * from "./blueprint.js";
export * from "./gilt/auction.js";
export * from "./gilt/dao.js";
export * from "./gilt/datum.js";
export * from "./gilt/math.js";
export * from "./gilt/names.js";
export * from "./gilt/salt.js";
export * from "./gilt/scripts.js";
export * from "./gilt/tx.js";
