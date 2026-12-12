// Vitest glue for the devnet scenarios (kept out of harness.ts so the demo
// script can reuse the harness outside the test runner).

import { describe } from "vitest";

import { INDEXER_URL } from "./harness.js";

/** `describe` when a devnet is configured (INDEXER_URL), `describe.skip` otherwise. */
export const describeDevnet = INDEXER_URL ? describe : describe.skip;
