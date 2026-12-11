import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { type BuiltTx, deserializeAddress, output } from "@meshsdk/core";

import { hasBundledBlueprint } from "./blueprint.js";
import {
  createPullPayFromEnv,
  loadEnv,
  loadMerchant,
  MERCHANT_FILE,
  type PullPayEnv,
  saveMerchant,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import {
  ChargeWindowTooShort,
  chainTime,
  chargeStatus,
  decodeOffer,
  encodeOffer,
  makeOffer,
  type MerchantProfile,
  type SubscriptionState,
} from "./pullpay.js";

const OFFER_FILE = "offer.json";

const USAGE = `usage: npx tsx src/cli.ts <command>
  status                                         blueprint, env, wallet, merchant
  merchant-init <name>                           launch the merchant's Settings, save ${MERCHANT_FILE}
  offer <planId> <priceAda> <intervalSec> <trialSec> <periods>   write ${OFFER_FILE}
  subscribe <depositAda> [offerFile]             open and fund a subscription
  list                                           subscriptions of this wallet (merchant or subscriber)
  charge [walletHash]                            pull payments due (all, or one)
  keeper [everySec]                              collect due payments forever (default every 60 s)
  topup <walletHash> <ada>                       add funds to a subscription
  cancel <walletHash>                            close a subscription, refund the balance
  send <address> <ada>                           plain transfer (e.g. share faucet ADA with a second test wallet)`;

function requireEnv(): PullPayEnv {
  if (!hasBundledBlueprint()) throw new Error("No blueprint bundled. Run `just build` first.");
  const env = loadEnv();
  if (!env.ok) throw new Error(`Missing configuration: ${env.missing.join(", ")}. See .env.example.`);
  return env.env;
}

async function connect() {
  const ctx = await createPullPayFromEnv(requireEnv());
  const address = await ctx.wallet.getChangeAddress();
  return { ...ctx, keyHash: deserializeAddress(address).pubKeyHash, address };
}

async function submit(built: BuiltTx, ctx: Awaited<ReturnType<typeof connect>>): Promise<string> {
  await built.sign();
  await built.submit();
  await waitForTx(ctx.provider, built.txHash, ctx.address);
  return built.txHash;
}

const ada = (lovelace: bigint) => `${Number(lovelace) / 1e6} ADA`;
const when = (ms: number) => new Date(ms).toISOString();

async function findState(ctx: Awaited<ReturnType<typeof connect>>, walletHash: string): Promise<SubscriptionState> {
  const states = [
    ...(await ctx.pullpay.states({ merchantKeyHash: ctx.keyHash })),
    ...(await ctx.pullpay.states({ subscriberKeyHash: ctx.keyHash })),
  ];
  const state = states.find((s) => s.subscription.walletHash.startsWith(walletHash));
  if (!state) throw new Error(`No subscription ${walletHash} for this wallet`);
  return state;
}

/** Charge one subscription; with `waitForWindow`, wait out a period that ends too soon. */
async function chargeOne(
  ctx: Awaited<ReturnType<typeof connect>>,
  merchant: MerchantProfile,
  state: SubscriptionState,
  waitForWindow: boolean,
): Promise<string> {
  const built = await ctx.pullpay.charge(ctx.wallet, merchant, state).catch(async (err: unknown) => {
    if (!(err instanceof ChargeWindowTooShort) || !waitForWindow) throw err;
    console.log(`period ends too soon, waiting until ${when(err.retryAt)}…`);
    await waitUntil(ctx.provider, err.retryAt + 2000);
    return ctx.pullpay.charge(ctx.wallet, merchant, state);
  });
  return submit(built, ctx);
}

/** Charge every due subscription of `merchant` (or those whose wallet hash starts with `only`). */
async function chargeDue(
  ctx: Awaited<ReturnType<typeof connect>>,
  merchant: MerchantProfile,
  only?: string,
  waitForWindow = false,
) {
  const now = await chainTime(ctx.provider);
  const states = (await ctx.pullpay.states({ merchantKeyHash: merchant.keyHash })).filter(
    (s) => !only || s.subscription.walletHash.startsWith(only),
  );
  let charged = 0n;
  for (const state of states) {
    const id = `${state.subscription.walletHash.slice(0, 16)}…`;
    const status = chargeStatus(state, now);
    if (!status.ok) {
      console.log(`${when(now)} skip ${id}: ${status.reason}`);
      continue;
    }
    const tx = await chargeOne(ctx, merchant, state, waitForWindow).catch((err: unknown) => {
      console.error(`${when(now)} failed ${id}: ${err instanceof Error ? err.message : err}`);
      return null;
    });
    if (tx) {
      charged += state.subscription.price;
      console.log(`${when(now)} charged ${id}: ${tx}`);
    }
  }
  console.log(`${when(now)} collected ${ada(charged)} from ${states.length} subscription(s).`);
}

function describe(state: SubscriptionState, now: number): string {
  const s = state.subscription;
  const status = chargeStatus(state, now);
  const due = status.ok ? "chargeable now" : `${status.reason}${status.retryAt ? ` until ${when(status.retryAt)}` : ""}`;
  return [
    `${s.walletHash.slice(0, 16)}…  plan ${s.planId}: ${ada(s.price)} every ${s.intervalMs / 1000}s`,
    `  balance ${ada(state.balance)}, window ${when(s.startsAt)} → ${when(s.endsAt)}, ${due}`,
  ].join("\n");
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case undefined:
    case "status": {
      console.log(`blueprint: ${hasBundledBlueprint() ? "bundled" : "missing (run just build)"}`);
      const env = loadEnv();
      if (!env.ok) {
        console.log(`missing: ${env.missing.join(", ")}`);
        return;
      }
      const ctx = await connect();
      console.log(`network: ${env.env.network} via ${env.env.provider.kind}`);
      const balance = (await ctx.provider.fetchAddressUTxOs(ctx.address)).reduce(
        (sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
        0n,
      );
      console.log(`wallet: ${ctx.address} (key ${ctx.keyHash})`);
      console.log(`balance: ${ada(balance)}`);
      const merchant = loadMerchant();
      console.log(merchant ? `merchant: ${merchant.name}` : `merchant: none (merchant-init <name>)`);
      return;
    }
    case "merchant-init": {
      const ctx = await connect();
      if (await topupOnDevnet(ctx.provider, ctx.address, "10000")) console.log("Funded from the devnet faucet.");
      const { built, profile } = await ctx.pullpay.launchMerchant(ctx.wallet, args[0] ?? "pullpay merchant");
      console.log(`Settings launched: ${await submit(built, ctx)}`);
      saveMerchant(profile);
      console.log(`Saved ${MERCHANT_FILE}.`);
      return;
    }
    case "offer": {
      const merchant = loadMerchant();
      if (!merchant) throw new Error(`No ${MERCHANT_FILE}; run merchant-init first`);
      const [id, price, interval, trial, periods] = args;
      if (!id || !price || !interval || !trial || !periods) throw new Error(USAGE);
      const offer = makeOffer(merchant, {
        id,
        price: BigInt(Math.round(Number(price) * 1e6)),
        intervalMs: Number(interval) * 1000,
        trialMs: Number(trial) * 1000,
        periods: Number(periods),
      });
      writeFileSync(OFFER_FILE, `${encodeOffer(offer)}\n`);
      console.log(`Wrote ${OFFER_FILE}. Checkout link payload:\n${Buffer.from(encodeOffer(offer)).toString("base64url")}`);
      return;
    }
    case "subscribe": {
      const file = args[1] ?? OFFER_FILE;
      if (!args[0] || !existsSync(file)) throw new Error(USAGE);
      const offer = decodeOffer(readFileSync(file, "utf-8"));
      const ctx = await connect();
      if (await topupOnDevnet(ctx.provider, ctx.address, "10000")) console.log("Funded from the devnet faucet.");
      const deposit = BigInt(Math.round(Number(args[0]) * 1e6));
      const { built, subscription } = await ctx.pullpay.subscribe(ctx.wallet, offer, deposit);
      console.log(`Subscribed: ${await submit(built, ctx)}`);
      console.log(`wallet ${subscription.walletHash}, first charge from ${when(subscription.startsAt)}`);
      return;
    }
    case "list": {
      const ctx = await connect();
      const now = await chainTime(ctx.provider);
      const asMerchant = await ctx.pullpay.states({ merchantKeyHash: ctx.keyHash });
      const asSubscriber = await ctx.pullpay.states({ subscriberKeyHash: ctx.keyHash });
      console.log(`As merchant (${asMerchant.length}):`);
      for (const s of asMerchant) console.log(describe(s, now));
      console.log(`As subscriber (${asSubscriber.length}):`);
      for (const s of asSubscriber) console.log(describe(s, now));
      return;
    }
    case "charge": {
      const merchant = loadMerchant();
      if (!merchant) throw new Error(`No ${MERCHANT_FILE}; run merchant-init first`);
      await chargeDue(await connect(), merchant, args[0], true);
      return;
    }
    case "keeper": {
      const merchant = loadMerchant();
      if (!merchant) throw new Error(`No ${MERCHANT_FILE}; run merchant-init first`);
      const everyMs = Number(args[0] ?? "60") * 1000;
      const ctx = await connect();
      console.log(`Keeper for ${merchant.name}: collecting due payments every ${everyMs / 1000}s (Ctrl-C to stop).`);
      for (;;) {
        try {
          await chargeDue(ctx, merchant);
        } catch (err) {
          console.error(`round failed: ${err instanceof Error ? err.message : err}`);
        }
        await new Promise((r) => setTimeout(r, everyMs));
      }
    }
    case "topup": {
      if (!args[0] || !args[1]) throw new Error(USAGE);
      const ctx = await connect();
      const state = await findState(ctx, args[0]);
      const built = await ctx.pullpay.topUp(ctx.wallet, state, BigInt(Math.round(Number(args[1]) * 1e6)));
      console.log(`Topped up: ${await submit(built, ctx)}`);
      return;
    }
    case "cancel": {
      if (!args[0]) throw new Error(USAGE);
      const ctx = await connect();
      const state = await findState(ctx, args[0]);
      console.log(`Cancelled, ${ada(state.balance)} refunded: ${await submit(await ctx.pullpay.cancel(ctx.wallet, state), ctx)}`);
      return;
    }
    case "send": {
      if (!args[0] || !args[1]) throw new Error(USAGE);
      const ctx = await connect();
      const built = await ctx.pullpay.builder.build(
        [output({ address: args[0], value: { lovelace: BigInt(Math.round(Number(args[1]) * 1e6)) } })],
        { payer: ctx.wallet },
      );
      console.log(`Sent ${args[1]} ADA: ${await submit(built, ctx)}`);
      return;
    }
    default:
      throw new Error(USAGE);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
