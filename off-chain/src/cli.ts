import { hasBundledBlueprint, bundledBlueprint } from "./blueprint.js";
import { loadEnv } from "./node.js";

// Runnable entry point for `just dev` / `npm start`. Prints the bundled
// blueprint and environment status, and degrades to guidance when either is
// missing. The blueprint is bundled from ../blueprint/plutus.json before this
// runs (the npm "pre" hooks call scripts/bundle-blueprint.mjs).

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

const [command] = process.argv.slice(2);
if (command === undefined || command === "status") {
  printStatus();
} else {
  console.error(`Unknown command "${command}". Use: status`);
  process.exit(1);
}
