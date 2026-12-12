import { defineConfig } from "vitest/config";

// With a devnet (INDEXER_URL, set by `just test-integration`), the e2e
// scenario files (src/e2e/*.integration.test.ts) run alongside the unit
// tests. Each scenario deploys its own Gilt instance and spends most of its
// time waiting on chain deadlines, so they all run at once: one worker per
// file instead of the CPU-count default.
const devnet = (process.env.INDEXER_URL ?? "").trim() !== "";

export default defineConfig({
  test: {
    pool: "forks",
    ...(devnet ? { maxWorkers: 20, minWorkers: 1, testTimeout: 15 * 60_000, hookTimeout: 15 * 60_000 } : {}),
  },
});
