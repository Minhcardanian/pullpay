// Devnet smoke test, dependency-free (Node's fetch). Passes with a hint when no
// devnet is configured or reachable, fails when the indexer serves bad data.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = resolve(projectRoot, ".env");
const blueprintPath = resolve(projectRoot, "blueprint", "plutus.json");

/** Minimal .env reader: `KEY=value` lines, last wins, no interpolation. */
function readEnv(path) {
  const env = {};
  if (!existsSync(path)) return env;
  for (const line of readFileSync(path, "utf-8").split("\n")) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (match) env[match[1]] = match[2].trim();
  }
  return env;
}

function pass(msg) {
  console.log(`✓ ${msg}`);
}

function skip(msg) {
  console.log(`• ${msg}`);
}

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

// INDEXER_URL from the environment (set by scripts/devnet-test.sh) wins over ../.env.
const fileEnv = readEnv(envPath);
const indexerUrl = (process.env.INDEXER_URL ?? fileEnv.INDEXER_URL ?? "").trim();

// Turns every skip below into a failure.
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (!indexerUrl) {
  if (requireDevnet) {
    fail("No INDEXER_URL, but CARDANO_INIT_REQUIRE_DEVNET requires a live devnet.");
  }
  skip("No INDEXER_URL in ../.env, so no local devnet is configured.");
  console.log("  Start one with:  just dev   (writes INDEXER_URL into ../.env)");
  console.log("  Skipping the devnet integration test.");
  process.exit(0);
}

// Tolerate a base URL without its trailing slash.
const base = indexerUrl.endsWith("/") ? indexerUrl : `${indexerUrl}/`;

async function getJson(path) {
  const url = `${base}${path}`;
  // The port opens a moment before the API serves data.
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) fail(`GET ${path} returned HTTP ${res.status}`);
      return res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 3_000));
    }
  }
  // Probably a stale URL from a stopped devnet.
  if (requireDevnet) {
    fail(`Devnet required (CARDANO_INIT_REQUIRE_DEVNET) but ${path} is unreachable (${lastErr?.code ?? lastErr?.name ?? "error"}).`);
  }
  skip(`Devnet path ${path} is not reachable (${lastErr?.code ?? lastErr?.name ?? "error"}).`);
  console.log("  `just test` starts a devnet automatically; or run one with `just dev`.");
  console.log("  Skipping the devnet integration test.");
  process.exit(0);
}

async function main() {
  console.log("Testing Yaci devnet.");

  // The latest block is served from genesis on (epoch parameters 404 until the
  // first epoch ends), so it is the liveness check.
  const block = await getJson("blocks/latest");
  if (typeof block.hash !== "string" || typeof block.slot !== "number") {
    fail(`Latest block missing expected fields: ${JSON.stringify(block).slice(0, 200)}`);
  }
  pass(`Indexer serving the chain (latest block: hash=${block.hash}, height=${block.height}, slot=${block.slot}).`);

  // The blueprint is optional: on-chain may not be built yet.
  if (existsSync(blueprintPath)) {
    let blueprint;
    try {
      blueprint = JSON.parse(readFileSync(blueprintPath, "utf-8"));
    } catch (err) {
      fail(`../blueprint/plutus.json is not valid JSON: ${err.message}`);
    }
    const validators = Array.isArray(blueprint.validators) ? blueprint.validators : [];
    if (validators.length === 0) {
      fail("../blueprint/plutus.json has no validators.");
    }
    pass(`Blueprint loaded: ${validators.length} validator(s) ready to deploy against the devnet.`);
  } else {
    skip("No ../blueprint/plutus.json yet. Build the on-chain component to deploy against the devnet.");
  }

  console.log("\nDevnet integration smoke test passed.");
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
});
