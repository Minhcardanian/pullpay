import { applyParamsToScript, type Data, type PlutusScript } from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

/** The parts of the CIP-57 blueprint this library reads. */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

export const LANGUAGE_VERSION = "V3" as const;

export { bundledBlueprint };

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
