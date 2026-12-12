// Test-only helpers (excluded from the build, see tsconfig.json).
import type { CoreConfig, CoreDeployment } from "@contracts-library/meshjs";

import { issuanceMintCompiledCode } from "../cip113/blueprint.js";
import { applyCoreScripts } from "../cip113/scripts.js";

/** A core deployment applied from fake one-shot refs (no chain needed). */
export function fakeCore(): CoreDeployment {
  const ref = (n: number) => ({ txHash: n.toString(16).padStart(2, "0").repeat(32), outputIndex: 0 });
  const config: CoreConfig = {
    networkId: 0,
    maxInlineDatumBytes: 1024,
    alwaysFailNonce: "ab".repeat(32),
    protocolParamsRef: ref(1),
    registryRef: ref(2),
    cborHexRef: ref(3),
    upgradeConfigRef: ref(4),
  };
  return {
    config,
    core: applyCoreScripts(config),
    refs: {} as CoreDeployment["refs"],
    issuanceMintCode: issuanceMintCompiledCode,
  };
}

