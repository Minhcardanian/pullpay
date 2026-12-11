import { existsSync } from "node:fs";

import { walletDepositParts, walletSpendParts } from "@contracts-library/meshjs";
import { type BuiltTx, deserializeAddress, ForgeScript, MeshWallet, mint, resolveScriptHash, stringToHex, YaciProvider } from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import {
  allSpenders,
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
    const pullpay = new PullPay({ provider, network, networkId: 0, minChargeWindowMs: 5_000 });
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
    // The deposit keeps the subscriber's stake key, so it keeps earning rewards.
    const stakeOf = (a: string) => deserializeAddress(a).stakeCredentialHash;
    expect(stakeOf(found!.walletUtxo!.output.address)).toBe(stakeOf(subscriber.address));

    // Still in the trial: no charge can be built.
    await expect(pullpay.charge(merchant.wallet, profile, found!)).rejects.toThrow(/trial/);

    // Someone leaves a native token in the wallet (deposits are open).
    const tokenName = stringToHex("GOLD");
    await send(
      await pullpay.builder.build(
        [mint.native({ script: ForgeScript.withOneSignature(subscriber.address), assets: { [tokenName]: 100n } })],
        { payer: subscriber.wallet },
      ),
      subscriber.address,
    );
    const gold = (await provider.fetchAddressUTxOs(subscriber.address))
      .flatMap((u) => u.output.amount)
      .find((a) => a.unit.endsWith(tokenName))!.unit;
    const scripts = spenderScripts(subscription);
    await send(
      await pullpay.builder.build(
        walletDepositParts({
          script: subscriptionWalletScript(subscription),
          walletUtxo: found!.walletUtxo!,
          datum: walletDatum(scripts, { period: 0, accSpend: 0n }),
          deposit: [{ unit: gold, quantity: "100" }],
        }),
        { payer: subscriber.wallet },
      ),
      subscriber.address,
    );

    // After the trial, in a fresh period with room to spare.
    await waitUntil(provider, subscription.startsAt + 1000);
    const now = await chainTime(provider);
    if (now % offer.plan.intervalMs > offer.plan.intervalMs - 40_000) {
      await waitUntil(provider, (Math.floor(now / offer.plan.intervalMs) + 1) * offer.plan.intervalMs + 1000);
    }
    const funded = await pullpay.state(subscription);
    const settingsUtxo = (await pullpay.merchantSettingsUtxo(profile))!;

    // A hand-built pull of `lovelace` (+ `tokens` GOLD) to `to`, which the
    // merchant signs; the scripts alone decide.
    const rogue = async (to: string, lovelace: bigint, tokens: bigint) => {
      const t = Math.floor((await chainTime(provider)) / 1000) * 1000;
      const period = (Math.floor(t / offer.plan.intervalMs) + 1) * offer.plan.intervalMs;
      const minus = (unit: string, q: bigint) => (a: { unit: string; quantity: string }) =>
        a.unit === unit ? { ...a, quantity: (BigInt(a.quantity) - q).toString() } : a;
      return pullpay.builder.build(
        walletSpendParts({
          script: subscriptionWalletScript(subscription),
          walletUtxo: funded.walletUtxo!,
          settingsUtxo,
          datum: walletDatum(scripts, { period, accSpend: lovelace }),
          payoutAddress: to,
          payoutAmount: [
            { unit: "lovelace", quantity: lovelace.toString() },
            ...(tokens > 0n ? [{ unit: gold, quantity: tokens.toString() }] : []),
          ],
          changeAmount: funded.walletUtxo!.output.amount.map(minus("lovelace", lovelace)).map(minus(gold, tokens)),
          signers: [profile.keyHash],
          spenderScripts: allSpenders(scripts),
          validFrom: t,
          validUntil: Math.min(t + 30_000, period),
        }),
        { payer: merchant.wallet },
      );
    };
    const hash = (x: { code: string }) => resolveScriptHash(x.code, "V3");

    // Paying anyone but the merchant's payout address: the allow list refuses.
    await expect(rogue(subscriber.address, 2n * ADA, 0n)).rejects.toThrow(hash(scripts.allowList));
    // Pulling the token, even to the payout address: mandate_terms refuses.
    await expect(rogue(profile.payoutAddress, 2n * ADA, 50n)).rejects.toThrow(hash(scripts.mandate));

    // The legitimate charge goes through, token untouched.
    const merchantBefore = await lovelaceAt(provider, profile.payoutAddress);
    await send(await pullpay.charge(merchant.wallet, profile, funded), merchant.address);
    const charged = await pullpay.state(subscription);
    expect(charged.balance).toBe(15n * ADA);
    expect(charged.chargedInPeriod).toBe(5n * ADA);
    expect(await lovelaceAt(provider, profile.payoutAddress)).toBeGreaterThan(merchantBefore);

    // A second pull in the same period: refused off-chain, and by the period
    // limit when the merchant lies about the state.
    await expect(pullpay.charge(merchant.wallet, profile, charged)).rejects.toThrow(/already-charged/);
    await expect(
      pullpay.charge(merchant.wallet, profile, { ...charged, chargedPeriod: 0, chargedInPeriod: 0n }),
    ).rejects.toThrow(hash(scripts.periodLimit));

    // Subscriber tops up, then cancels and gets everything back, token included.
    await send(await pullpay.topUp(subscriber.wallet, charged, 10n * ADA), subscriber.address);
    const toppedUp = await pullpay.state(subscription);
    expect(toppedUp.balance).toBe(25n * ADA);
    const history = await pullpay.history(toppedUp);
    expect(history.map((h) => [h.kind, h.amount])).toEqual([
      ["opened", 20n * ADA],
      ["top-up", 0n], // the token-only deposit
      ["charge", 5n * ADA],
      ["top-up", 10n * ADA],
    ]);

    const before = await lovelaceAt(provider, subscriber.address);
    await send(await pullpay.cancel(subscriber.wallet, toppedUp), subscriber.address);
    const closed = await pullpay.state(subscription);
    expect(closed.walletUtxo).toBeNull();
    expect(closed.noticeUtxo).toBeNull();
    expect(await lovelaceAt(provider, subscriber.address)).toBeGreaterThan(before + 25n * ADA);
    const goldBack = (await provider.fetchAddressUTxOs(subscriber.address))
      .flatMap((u) => u.output.amount)
      .filter((a) => a.unit === gold)
      .reduce((n, a) => n + BigInt(a.quantity), 0n);
    expect(goldBack).toBe(100n);
    expect(await pullpay.states({ merchantKeyHash: profile.keyHash })).toEqual([]);
  }, 900_000);
});
