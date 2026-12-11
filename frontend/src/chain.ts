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

export const IS_DEVNET = Boolean(DEVNET_URL);
export const NETWORK = IS_DEVNET ? "devnet" : import.meta.env.VITE_CARDANO_NETWORK || "preprod";

/**
 * Koios's public API sends no CORS headers, so browsers need a Blockfrost-compatible
 * endpoint: a Demeter port (key or full URL), or a legacy blockfrost.io project id.
 */
export type ProviderKey = { kind: "demeter" | "blockfrost"; key: string };
const PROVIDER_KEY = "pullpay.provider";

/** The chain API key: the build's, else the one this browser saved. */
export function providerKey(): ProviderKey | null {
  if (import.meta.env.VITE_DEMETER_API_KEY) return { kind: "demeter", key: import.meta.env.VITE_DEMETER_API_KEY };
  if (import.meta.env.VITE_BLOCKFROST_PROJECT_ID) return { kind: "blockfrost", key: import.meta.env.VITE_BLOCKFROST_PROJECT_ID };
  const saved = localStorage.getItem(PROVIDER_KEY);
  return saved ? (JSON.parse(saved) as ProviderKey) : null;
}

export function saveProviderKey(key: ProviderKey | null): void {
  if (key) localStorage.setItem(PROVIDER_KEY, JSON.stringify(key));
  else localStorage.removeItem(PROVIDER_KEY);
}

export function needsProviderKey(): boolean {
  return !IS_DEVNET && providerKey() === null;
}

export function providerLabel(): string {
  if (IS_DEVNET) return "Yaci devnet";
  return providerKey()?.kind === "demeter" ? "Demeter" : "Blockfrost";
}

let client: PullPay | null = null;

/** Connect to the chain once; every other call goes through `pullpay()`. */
export async function initPullPay(): Promise<PullPay> {
  if (client) return client;
  if (DEVNET_URL) {
    const provider = new YaciProvider(DEVNET_URL, DEVNET_ADMIN_URL);
    client = new PullPay({ provider, network: await devnetNetwork(provider), networkId: 0, minChargeWindowMs: 5_000 });
  } else {
    const pk = providerKey();
    if (!pk) throw new Error("No provider key");
    const provider =
      pk.kind === "blockfrost"
        ? new BlockfrostProvider(pk.key)
        : new BlockfrostProvider(
            /^https?:\/\//.test(pk.key) ? pk.key : `https://${pk.key}.cardano-${NETWORK}.blockfrost-m1.demeter.run/api/v0`,
          );
    client = new PullPay({ provider, network: NETWORK as "preprod" | "preview", networkId: 0 });
  }
  return client;
}

/** Forget the client so the next `initPullPay` uses a new provider key. */
export function resetPullPay(): void {
  client = null;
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
  const funded = async () => (await provider.fetchAddressUTxOs(address)).length >= 2;
  for (let attempt = 0; !(await funded()); attempt++) {
    if (attempt === 12) throw new Error("The devnet faucet did not fund the burner wallet");
    // The faucet rejects top-ups while it is still starting; the next attempt retries.
    await provider.addressTopup(address, "10").catch(() => undefined);
    await provider.addressTopup(address, "1000").catch(() => undefined);
    for (let i = 0; i < 15 && !(await funded()); i++) await sleep(1000);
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
    const outputs = await pullpay().provider.fetchUTxOs(built.txHash).catch(() => []);
    if (outputs.length > 0) return built.txHash;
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

const toBase64Url = (text: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (payload: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(payload.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

export function checkoutLink(offer: Offer): string {
  return `${location.origin}${location.pathname}#/checkout/${toBase64Url(encodeOffer(offer))}`;
}

/** The offer in a checkout payload (also accepts the legacy `offer=` form). */
export function decodeCheckout(payload: string): Offer | null {
  try {
    return decodeOffer(fromBase64Url(payload.replace(/^offer=/, "")));
  } catch {
    return null;
  }
}

/** Plans a merchant created in this browser, newest first. */
export type SavedPlan = { offer: Offer; link: string; createdAt: number };
const PLANS_KEY = "pullpay.plans";

export function savedPlans(merchantKeyHash: string): SavedPlan[] {
  const all = JSON.parse(localStorage.getItem(PLANS_KEY) ?? "[]") as { offer: string; link: string; createdAt: number }[];
  return all
    .map((p) => ({ ...p, offer: decodeOffer(p.offer) }))
    .filter((p) => p.offer.merchantKeyHash === merchantKeyHash);
}

export function savePlan(offer: Offer): SavedPlan {
  const plan = { offer: encodeOffer(offer), link: checkoutLink(offer), createdAt: Date.now() };
  const all = JSON.parse(localStorage.getItem(PLANS_KEY) ?? "[]");
  localStorage.setItem(PLANS_KEY, JSON.stringify([plan, ...all]));
  return { ...plan, offer };
}

/** Merchant display names the subscriber saw at checkout, by wallet hash. */
const LABELS_KEY = "pullpay.labels";
export function merchantLabel(walletHash: string): string | undefined {
  return (JSON.parse(localStorage.getItem(LABELS_KEY) ?? "{}") as Record<string, string>)[walletHash];
}
export function saveMerchantLabel(walletHash: string, name: string): void {
  const all = JSON.parse(localStorage.getItem(LABELS_KEY) ?? "{}");
  localStorage.setItem(LABELS_KEY, JSON.stringify({ ...all, [walletHash]: name }));
}

export const explorerTx = (hash: string) =>
  IS_DEVNET
    ? `${DEVNET_URL!.replace(/\/$/, "")}/txs/${hash}`
    : `https://${NETWORK}.cardanoscan.io/transaction/${hash}`;
