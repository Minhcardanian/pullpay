import { existsSync } from "node:fs";

import { walletSpendParts } from "@contracts-library/meshjs";
import { type BuiltTx, MeshWallet, YaciProvider } from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import {
  chainTime,
  makeOffer,
  PullPay,
  spenderScripts,
  subscriptionWalletScript,
  walletDatum,
} from "./pullpay.js";

// End-to-end against a Yaci devnet: runs only when INDEXER_URL is set (by
// `just -f devnet/Justfile dev`, or the devnet's ephemeral `just test`).

for (const path of ["../.env", ".env.local"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const ADA = 1_000_000n;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 60): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (ok(v)) return v;
    await wait(1000);
  }
  throw new Error("timed out waiting for the devnet");
}

async function fundedWallet(provider: YaciProvider): Promise<{ wallet: MeshWallet; address: string }> {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  await provider.addressTopup(address, "10");
  await provider.addressTopup(address, "1000");
  await poll(
    () => provider.fetchAddressUTxOs(address),
    (u) => u.length >= 2,
  );
  return { wallet, address };
}

const lovelaceAt = async (provider: YaciProvider, address: string) =>
  (await provider.fetchAddressUTxOs(address)).reduce(
    (sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
    0n,
  );

(canRun ? describe : describe.skip)("pullpay on a Yaci devnet", () => {
  it("subscribes, charges once per period, refuses abuse, tops up and cancels", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const merchant = await fundedWallet(provider);
    const subscriber = await fundedWallet(provider);
    const network = await resolveNetwork(
      { network: "preprod", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: [] },
      provider,
    );
    const pullpay = new PullPay({ provider, network, networkId: 0 });
    const send = async (built: BuiltTx, address: string) => {
      await built.sign();
      await built.submit();
      await waitForTx(provider, built.txHash, address);
      return built.txHash;
    };

    // Merchant: launch the wallet config, publish a plan with a short trial.
    const launch = await pullpay.launchMerchant(merchant.wallet, "Acme");
    await send(launch.built, merchant.address);
    const profile = launch.profile;
    const offer = makeOffer(profile, {
      id: "pro",
      price: 5n * ADA,
      intervalMs: 120_000,
      trialMs: 20_000,
      periods: 3,
    });

    // Subscriber: open and fund the subscription in one transaction.
    const { built, subscription } = await pullpay.subscribe(subscriber.wallet, offer, 20n * ADA);
    await send(built, subscriber.address);

    const [found] = await pullpay.states({ merchantKeyHash: profile.keyHash });
    expect(found?.subscription).toEqual(subscription);
    expect(found?.balance).toBe(20n * ADA);

    // Still in the trial: no charge can be built.
    await expect(pullpay.charge(merchant.wallet, profile, found!)).rejects.toThrow(/trial/);

    // After the trial (and clear of a period boundary): one charge goes through.
    await waitUntil(provider, subscription.startsAt + 1000);
    const now = await chainTime(provider);
    if (now % offer.plan.intervalMs > offer.plan.intervalMs - 20_000) {
      await waitUntil(provider, (Math.floor(now / offer.plan.intervalMs) + 1) * offer.plan.intervalMs + 1000);
    }
    const merchantBefore = await lovelaceAt(provider, profile.payoutAddress);
    await send(await pullpay.charge(merchant.wallet, profile, found!), merchant.address);
    const charged = await pullpay.state(subscription);
    expect(charged.balance).toBe(15n * ADA);
    expect(charged.chargedInPeriod).toBe(5n * ADA);
    expect(await lovelaceAt(provider, profile.payoutAddress)).toBeGreaterThan(merchantBefore);

    // A second pull in the same period: refused off-chain, and on-chain when
    // the merchant lies about the state.
    await expect(pullpay.charge(merchant.wallet, profile, charged)).rejects.toThrow(/already-charged/);
    await expect(
      pullpay.charge(merchant.wallet, profile, { ...charged, chargedPeriod: 0, chargedInPeriod: 0n }),
    ).rejects.toThrow();

    // Paying anywhere but the payout address is rejected by the allow list.
    const scripts = spenderScripts(subscription);
    const settingsUtxo = (await pullpay.merchantSettingsUtxo(profile))!;
    const t = Math.floor((await chainTime(provider)) / 1000) * 1000;
    const period = (Math.floor(t / offer.plan.intervalMs) + 1) * offer.plan.intervalMs;
    await expect(
      pullpay.builder.build(
        walletSpendParts({
          script: subscriptionWalletScript(subscription),
          walletUtxo: charged.walletUtxo!,
          settingsUtxo,
          datum: walletDatum(scripts, {
            period,
            accSpend: period === charged.chargedPeriod ? 6n * ADA : ADA,
          }),
          payoutAddress: subscriber.address,
          payoutAmount: [{ unit: "lovelace", quantity: ADA.toString() }],
          changeAmount: charged.walletUtxo!.output.amount.map((a) =>
            a.unit === "lovelace" ? { ...a, quantity: (BigInt(a.quantity) - ADA).toString() } : a,
          ),
          signers: [profile.keyHash],
          spenderScripts: [scripts.periodLimit, scripts.allowList, scripts.mandate],
          validFrom: t,
          validUntil: Math.min(t + 60_000, period),
        }),
        { payer: merchant.wallet },
      ),
    ).rejects.toThrow();

    // Subscriber tops up, then cancels and gets everything back.
    await send(await pullpay.topUp(subscriber.wallet, charged, 10n * ADA), subscriber.address);
    const toppedUp = await pullpay.state(subscription);
    expect(toppedUp.balance).toBe(25n * ADA);

    const before = await lovelaceAt(provider, subscriber.address);
    await send(await pullpay.cancel(subscriber.wallet, toppedUp), subscriber.address);
    const closed = await pullpay.state(subscription);
    expect(closed.walletUtxo).toBeNull();
    expect(closed.noticeUtxo).toBeNull();
    expect(await lovelaceAt(provider, subscriber.address)).toBeGreaterThan(before + 25n * ADA);
    expect(await pullpay.states({ merchantKeyHash: profile.keyHash })).toEqual([]);
  }, 900_000);
});
