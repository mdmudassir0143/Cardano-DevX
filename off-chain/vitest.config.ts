import { defineConfig } from "vitest/config";

// With a devnet (INDEXER_URL, set by `just test-integration`), the e2e
// scenario files (src/e2e/*.integration.test.ts) run alongside the unit
// tests. Each scenario deploys its own Gilt instance and spends most of its
// time waiting on chain deadlines, so they all run at once: one worker per
// file instead of the CPU-count default (GILT_E2E_WORKERS overrides).
const devnet = (process.env.INDEXER_URL ?? "").trim() !== "";
// GILT_E2E_WORKERS caps the parallel files (e.g. on a small machine).
const workers = Number(process.env.GILT_E2E_WORKERS ?? "") || 20;

export default defineConfig({
  test: {
    pool: "forks",
    ...(devnet ? { maxWorkers: workers, minWorkers: 1, testTimeout: 15 * 60_000, hookTimeout: 15 * 60_000 } : {}),
  },
});
