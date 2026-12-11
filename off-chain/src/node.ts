import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  KoiosProvider,
  MeshWallet,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";

import { chainTime, devnetNetwork, type MerchantProfile, type NetworkId, PullPay } from "./pullpay.js";

// Node-only helpers (env, providers, mnemonic wallets, files). Browser code
// imports the package root instead.

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

/** A Demeter Blockfrost port: the endpoint URL as the Console shows it, or just its key. */
export const demeterUrl = (network: Network, keyOrUrl: string) =>
  /^https?:\/\//.test(keyOrUrl) ? keyOrUrl : `https://${keyOrUrl}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

// INDEXER_URL in ../.env (the cardano-init connection seam) selects a local
// devnet; otherwise a Demeter (or other Blockfrost-compatible) endpoint serves
// CARDANO_NETWORK when one is set, and Koios's free public API when none is.
// blockfrost.io closes preprod on 2026-12-30, so its project ids are legacy.
export type ChainProvider = BlockfrostProvider | KoiosProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; url: string }
  | { kind: "blockfrost-project"; projectId: string }
  | { kind: "koios"; network: "preprod" | "preview" | "mainnet"; token?: string };

export type PullPayEnv = {
  network: Network;
  networkId: NetworkId;
  provider: ProviderConfig;
  mnemonic: string[];
};

export type EnvResult =
  | { ok: true; env: PullPayEnv }
  | { ok: false; missing: string[] };

/**
 * Configuration from the wallet's env file (PULLPAY_ENV, default .env.local)
 * and ../.env; the first file to set a key wins and `process.env` wins over
 * both. Needs MNEMONIC; provider keys are optional (keyless Koios otherwise).
 */
export function loadEnv(
  envFiles = [process.env.PULLPAY_ENV ?? ".env.local", "../.env", ".env"],
): EnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const network = (process.env.CARDANO_NETWORK ?? "preprod") as Network;
  const mnemonicRaw = process.env.MNEMONIC ?? "";
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();

  const missing: string[] = [];
  if (!(network in NETWORK_IDS))
    missing.push("CARDANO_NETWORK (one of preview|preprod|mainnet)");

  let provider: ProviderConfig;
  if (indexerUrl) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    provider = { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined };
  } else {
    const projectId = (process.env.BLOCKFROST_PROJECT_ID ?? "").trim();
    const apiKey = (process.env.DEMETER_API_KEY ?? process.env.BLOCKFROST_URL ?? "").trim();
    const koiosToken = (process.env.KOIOS_TOKEN ?? "").trim();
    if (projectId) {
      provider = { kind: "blockfrost-project", projectId };
    } else if (apiKey) {
      provider = { kind: "blockfrost", url: demeterUrl(network in NETWORK_IDS ? network : "preprod", apiKey) };
    } else {
      provider = { kind: "koios", network: network in NETWORK_IDS ? network : "preprod", token: koiosToken || undefined };
    }
  }

  if (!mnemonicRaw.trim()) missing.push("MNEMONIC");
  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider,
      mnemonic: mnemonicRaw.trim().split(/\s+/),
    },
  };
}

export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  if (config.kind === "blockfrost-project") return new BlockfrostProvider(config.projectId);
  if (config.kind === "koios") {
    const network = config.network === "mainnet" ? "api" : config.network;
    return config.token ? new KoiosProvider(network, config.token) : new KoiosProvider(network);
  }
  return new BlockfrostProvider(config.url);
}

/** A public network by name, a devnet by its slot clock. */
export async function resolveNetwork(
  env: PullPayEnv,
  provider: ChainProvider,
): Promise<NetworkInput> {
  return env.provider.kind === "yaci" ? devnetNetwork(provider) : env.network;
}

/** Where the merchant profile is persisted (public data, safe to commit). */
export const MERCHANT_FILE = "merchant.json";

export function loadMerchant(path = MERCHANT_FILE): MerchantProfile | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as MerchantProfile;
}

export function saveMerchant(profile: MerchantProfile, path = MERCHANT_FILE): void {
  writeFileSync(path, `${JSON.stringify(profile, null, 2)}\n`);
}

/** A provider and an initialized mnemonic wallet. */
export async function createWalletFromEnv(env: PullPayEnv): Promise<{
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  // Wallet and builder share one provider: a submit clears its 10 s UTxO
  // cache, so the next build does not reuse spent inputs.
  const provider = createProvider(env.provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  return { wallet, provider };
}

export async function createPullPayFromEnv(env: PullPayEnv): Promise<{
  pullpay: PullPay;
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const pullpay = new PullPay({
    provider,
    network,
    networkId: env.networkId,
    minChargeWindowMs: env.provider.kind === "yaci" ? 5_000 : undefined,
  });
  return { pullpay, wallet, provider };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait until a tx is indexed, and with `address` until that address lists
 * its outputs too (address indexes can lag behind).
 */
export async function waitForTx(
  provider: ChainProvider,
  txHash: string,
  address?: string,
  timeoutMs = 180_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const indexed = (await provider.fetchUTxOs(txHash).catch(() => [])).length > 0;
    const listed =
      address === undefined ||
      (await provider.fetchAddressUTxOs(address).catch(() => [])).some((u) => u.input.txHash === txHash);
    if (indexed && listed) return;
    await wait(2000);
  }
  throw new Error(`tx ${txHash} was not confirmed in time`);
}

/**
 * Wait until the chain (its latest block) reaches `time` (POSIX ms), so a
 * validity range starting there is accepted.
 */
export async function waitUntil(
  provider: ChainProvider,
  time: number,
  timeoutMs = 600_000,
): Promise<void> {
  const ms = time - Date.now();
  if (ms > 0) await wait(ms);
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(provider)) < time) {
    if (Date.now() > deadline) throw new Error("the chain did not advance in time");
    await wait(2000);
  }
}

/**
 * Devnet only: fund `address` with `ada` ADA (not lovelace) from the faucet
 * and wait for it. Returns false on public networks.
 */
export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (!(provider instanceof YaciProvider)) return false;
  const before = (await provider.fetchAddressUTxOs(address)).length;
  await provider.addressTopup(address, ada);
  for (let i = 0; i < 60; i++) {
    if ((await provider.fetchAddressUTxOs(address)).length > before) return true;
    await wait(1000);
  }
  throw new Error("The devnet faucet top-up did not arrive in time");
}
