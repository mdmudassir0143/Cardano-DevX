// Library entry point. Re-exports the framework-agnostic core so the package
// can be imported from a backend or a frontend:
//
//   import { bundledBlueprint, findValidator } from "gilt-off-chain";
//
// Node-only helpers (building a provider and wallet from environment
// variables, waiting for the chain) live behind the "gilt-off-chain/node"
// subpath so they never reach a browser bundle.
export * from "./blueprint.js";
