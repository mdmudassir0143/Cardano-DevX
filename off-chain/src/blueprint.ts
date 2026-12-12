import { bundledBlueprint } from "./blueprint.generated.js";

// The on-chain blueprint is bundled in at build time from
// ../blueprint/plutus.json (see scripts/bundle-blueprint.mjs), so consumers
// never supply the compiled validators. No Node-only dependencies: safe to
// import in a browser frontend as well as a backend.

/**
 * The slice of a CIP-57 blueprint (plutus.json) used here: each validator's
 * title and compiled code. A real plutus.json carries many more fields.
 */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/** Compiled code of the validator titled `suffix` ("<module>.<validator>.<purpose>"). */
export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(`Validator "${suffix}" not found in blueprint. Available: ${known}`);
  }
  return validator.compiledCode;
}

/** The blueprint inlined at build time, or null if none was bundled. */
export { bundledBlueprint };

/** Whether a blueprint was bundled into this build. */
export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}
