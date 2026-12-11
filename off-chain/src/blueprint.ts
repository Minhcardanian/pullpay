import { applyParamsToScript, type Data, type PlutusScript } from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

/**
 * Shape of the CIP-57 blueprint produced by the on-chain `aiken build`. Only
 * the fields this library reads are named.
 */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/** Plutus language version the on-chain validators are compiled to. */
export const LANGUAGE_VERSION = "V3" as const;

export { bundledBlueprint };

/** Whether a blueprint was bundled into this build. */
export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

/**
 * Compiled code of a validator by its "<validator>.<purpose>" suffix, e.g.
 * "mandate_terms.withdraw". Throws if no blueprint was bundled.
 */
export function findValidator(suffix: string, blueprint = bundledBlueprint): string {
  if (blueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then rebuild off-chain.",
    );
  }
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(`Validator "${suffix}" not found in blueprint. Available: ${known}`);
  }
  return validator.compiledCode;
}

/** A blueprint validator with `params` applied (none for a plain validator). */
export function appliedScript(suffix: string, params: Data[] = []): PlutusScript {
  return {
    code: applyParamsToScript(findValidator(suffix), params, "Mesh"),
    version: LANGUAGE_VERSION,
  };
}
