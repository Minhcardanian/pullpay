import { BlockfrostProvider, type BuiltTx, MeshWallet, type TxWallet, YaciProvider } from "@meshsdk/core";
import {
  decodeOffer,
  devnetNetwork,
  encodeOffer,
  type MerchantProfile,
  type Offer,
  PullPay,
} from "pullpay-off-chain";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const DEVNET_URL = import.meta.env.VITE_INDEXER_URL as string | undefined;
const DEVNET_ADMIN_URL = (import.meta.env.VITE_YACI_ADMIN_URL as string | undefined) || "http://localhost:10000";

/** A local Yaci devnet (VITE_INDEXER_URL) instead of a public network. */
export const IS_DEVNET = Boolean(DEVNET_URL);
export const NETWORK = IS_DEVNET ? "devnet" : import.meta.env.VITE_CARDANO_NETWORK || "preprod";

export function providerConfigError(): string | null {
  if (IS_DEVNET || import.meta.env.VITE_BLOCKFROST_PROJECT_ID || import.meta.env.VITE_DEMETER_API_KEY) return null;
  return "Set VITE_BLOCKFROST_PROJECT_ID or VITE_DEMETER_API_KEY in frontend/.env.local (see .env.example).";
}

let client: PullPay | null = null;

/** Connect to the chain once; every other call goes through `pullpay()`. */
export async function initPullPay(): Promise<PullPay> {
  if (client) return client;
  if (DEVNET_URL) {
    const provider = new YaciProvider(DEVNET_URL, DEVNET_ADMIN_URL);
    client = new PullPay({ provider, network: await devnetNetwork(provider), networkId: 0 });
  } else {
    const projectId = import.meta.env.VITE_BLOCKFROST_PROJECT_ID as string | undefined;
    const key = import.meta.env.VITE_DEMETER_API_KEY as string;
    const provider = projectId
      ? new BlockfrostProvider(projectId)
      : new BlockfrostProvider(`https://${key}.cardano-${NETWORK}.blockfrost-m1.demeter.run/api/v0`);
    client = new PullPay({ provider, network: NETWORK as "preprod" | "preview", networkId: 0 });
  }
  return client;
}

export function pullpay(): PullPay {
  if (!client) throw new Error("Not connected to the chain yet");
  return client;
}

/**
 * Devnet only: a throwaway wallet kept for this browser tab (two tabs can play
 * merchant and subscriber), funded from the devnet faucet.
 */
export async function burnerWallet(): Promise<TxWallet> {
  const key = "pullpay.burner";
  let words = sessionStorage.getItem(key)?.split(" ");
  if (!words) {
    const brewed = MeshWallet.brew();
    words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    sessionStorage.setItem(key, words.join(" "));
  }
  const provider = pullpay().provider as YaciProvider;
  const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  if ((await provider.fetchAddressUTxOs(address)).length === 0) {
    await provider.addressTopup(address, "10");
    await provider.addressTopup(address, "1000");
    for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(address)).length < 2; i++) await sleep(1000);
  }
  return wallet;
}

type Cip30Entry = { name: string; icon: string; enable: () => Promise<TxWallet> };

export function installedWallets(): { id: string; name: string; icon: string }[] {
  const cardano = (window as unknown as { cardano?: Record<string, Cip30Entry> }).cardano ?? {};
  return Object.entries(cardano)
    .filter(([, w]) => typeof w?.enable === "function" && w.name)
    .map(([id, w]) => ({ id, name: w.name, icon: w.icon }));
}

export async function enableWallet(id: string): Promise<TxWallet> {
  const cardano = (window as unknown as { cardano: Record<string, Cip30Entry> }).cardano;
  return cardano[id]!.enable();
}


/** Sign with the connected wallet, submit, and wait until the indexer sees it. */
export async function signSubmitWait(built: BuiltTx, onStatus?: (s: string) => void): Promise<string> {
  onStatus?.("Waiting for your wallet's signature…");
  await built.sign();
  onStatus?.("Submitting…");
  await built.submit();
  onStatus?.(`Submitted ${built.txHash.slice(0, 12)}…, waiting for confirmation…`);
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    try {
      if ((await pullpay().provider.fetchUTxOs(built.txHash)).length > 0) return built.txHash;
    } catch {
      // not indexed yet
    }
    await sleep(3000);
  }
  throw new Error(`Transaction ${built.txHash} was not confirmed in time`);
}

const PROFILE_KEY = "pullpay.merchant";

export function savedMerchant(): MerchantProfile | null {
  const raw = localStorage.getItem(PROFILE_KEY);
  return raw ? (JSON.parse(raw) as MerchantProfile) : null;
}

export function saveMerchant(profile: MerchantProfile | null): void {
  if (profile) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  else localStorage.removeItem(PROFILE_KEY);
}

export function checkoutLink(offer: Offer): string {
  const payload = btoa(encodeOffer(offer)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${location.origin}${location.pathname}#offer=${payload}`;
}

export function offerFromHash(): Offer | null {
  const match = location.hash.match(/offer=([A-Za-z0-9_-]+)/);
  if (!match) return null;
  try {
    return decodeOffer(atob(match[1]!.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

export const explorerTx = (hash: string) =>
  IS_DEVNET
    ? `${DEVNET_URL!.replace(/\/$/, "")}/txs/${hash}`
    : `https://${NETWORK}.cardanoscan.io/transaction/${hash}`;
