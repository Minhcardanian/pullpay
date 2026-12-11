import {
  type Asset,
  type BuiltTx,
  customNetwork,
  type Data,
  deserializeAddress,
  deserializeDatum,
  hexToString,
  type IFetcher,
  type ISubmitter,
  mConStr0,
  mint,
  type NetworkInput,
  output,
  type PartEntry,
  type PlutusScript,
  resolveScriptHash,
  serializeAddressObj,
  serializePlutusScript,
  spend,
  stringToHex,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  addressToData,
  authorizationParts,
  credentialToData,
  fullRecipientAllowListScript,
  launchParts,
  lovelaceSpendingPeriodLimitScript,
  registerWithdrawalScript,
  SETTINGS_TOKEN_NAME,
  type SettingsParams,
  settingsScript,
  settingsScriptAddress,
  smartWalletScript,
  spendingPeriodStateToData,
  walletCloseParts,
  walletConfigToData,
  walletDatumToData,
  walletDepositParts,
  walletMintRedeemer,
  walletSpendParts,
  type WalletDatum,
} from "@contracts-library/meshjs";

import { appliedScript } from "./blueprint.js";

// pullpay SDK: a subscription is a contracts-library smart wallet (admin =
// subscriber) whose only member is the merchant, bounded by three spender
// scripts: lovelace_spending_period_limit and full_recipient_allow_list
// (library) and mandate_terms (pullpay). See spec/pullpay.md. Browser-safe.

/** Network id of the addresses this library derives: 0 for test networks. */
export type NetworkId = 0 | 1;

/** Hex asset name of every subscription wallet's NFT ("pullpay"). */
export const WALLET_TOKEN_NAME = stringToHex("pullpay");

/** Lovelace left at the notice UTxO; the subscriber gets it back on cancel. */
export const NOTICE_LOVELACE = 2_500_000n;

/**
 * Lovelace a wallet must keep after a charge, so the continuation output
 * (NFT + datum) always stays above the ledger's minimum UTxO value.
 */
export const WALLET_RESERVE_LOVELACE = 2_000_000n;

/** Longest validity window of a charge transaction. */
export const CHARGE_TTL_MS = 10 * 60 * 1000;

/** Where the library reads the chain and sends transactions. */
export type PullPayProvider = IFetcher & ISubmitter;

// ------------------------------------------------------------------ types

/**
 * Everything that pins a merchant's Settings instance (the wallet config every
 * subscription reads). Public data: safe to share and commit.
 */
export type MerchantProfile = {
  /** Display name shown on the checkout page. */
  name: string;
  /** Payment key hash of the merchant: the only wallet member. */
  keyHash: string;
  /** The address charges are paid to (bech32). */
  payoutAddress: string;
  /** The Settings instance's seed UTxO (its NFT is unique to it). */
  settingsSeed: { txHash: string; outputIndex: number };
};

/** A billing plan a merchant offers. */
export type Plan = {
  /** Short identifier, e.g. "pro-monthly" (stored on-chain, UTF-8). */
  id: string;
  /** Lovelace pulled per period. */
  price: bigint;
  /** Billing period length in ms (a whole number of seconds). */
  intervalMs: number;
  /** Free trial before the first charge can land, in ms. */
  trialMs: number;
  /** How many periods the mandate lasts before it expires. */
  periods: number;
};

/** What a subscriber needs to sign up: who to pay and on what terms. */
export type Offer = {
  merchantName: string;
  merchantKeyHash: string;
  payoutAddress: string;
  settingsPolicy: string;
  plan: Plan;
};

/**
 * A subscription: everything needed to re-derive its wallet and scripts. It is
 * exactly what the on-chain notice carries.
 */
export type Subscription = {
  subscriberKeyHash: string;
  merchantKeyHash: string;
  settingsPolicy: string;
  payoutAddress: string;
  walletSeed: { txHash: string; outputIndex: number };
  walletHash: string;
  planId: string;
  price: bigint;
  intervalMs: number;
  startsAt: number;
  endsAt: number;
};

/** The delegated spender scripts of one subscription wallet. */
export type SpenderScripts = {
  periodLimit: PlutusScript;
  allowList: PlutusScript;
  mandate: PlutusScript;
};

/** Every spender script, in the order the wallet datum lists them. */
export function allSpenders(scripts: SpenderScripts): PlutusScript[] {
  return [scripts.periodLimit, scripts.allowList, scripts.mandate];
}

/** A subscription's live on-chain state. */
export type SubscriptionState = {
  subscription: Subscription;
  /** The wallet UTxO, or null once the wallet has been closed. */
  walletUtxo: UTxO | null;
  /** The notice UTxO, or null once reclaimed. */
  noticeUtxo: UTxO | null;
  /** Lovelace in the wallet. */
  balance: bigint;
  /** End (POSIX ms) of the last charged period; 0 = never charged. */
  chargedPeriod: number;
  /** Lovelace charged in that period. */
  chargedInPeriod: bigint;
};

/** Whether a subscription can be charged at `now`, and if not, why. */
export type ChargeStatus =
  | { ok: true; period: number }
  | { ok: false; reason: "trial" | "expired" | "already-charged" | "insufficient-funds" | "closed"; retryAt?: number };

// --------------------------------------------------------------- encoding

/** The plan's Settings parameters: proposals and applies need the merchant. */
export function merchantSettingsParams(profile: MerchantProfile): SettingsParams {
  const auth = { kind: "key", hash: profile.keyHash } as const;
  return {
    seedUtxo: profile.settingsSeed,
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay: 24 * 60 * 60 * 1000,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

export function merchantSettingsScript(profile: MerchantProfile): PlutusScript {
  return settingsScript(merchantSettingsParams(profile));
}

export function merchantSettingsPolicy(profile: MerchantProfile): string {
  const script = merchantSettingsScript(profile);
  return resolveScriptHash(script.code, script.version);
}

export function merchantSettingsAddress(profile: MerchantProfile, networkId: NetworkId): string {
  return settingsScriptAddress(merchantSettingsScript(profile), networkId);
}

/** The offer a merchant publishes for `plan` (e.g. as a checkout link). */
export function makeOffer(profile: MerchantProfile, plan: Plan): Offer {
  checkPlan(plan);
  return {
    merchantName: profile.name,
    merchantKeyHash: profile.keyHash,
    payoutAddress: profile.payoutAddress,
    settingsPolicy: merchantSettingsPolicy(profile),
    plan,
  };
}

/** Throws if a plan cannot be enforced on-chain as written. */
export function checkPlan(plan: Plan): void {
  if (plan.price <= 0n) throw new Error("Plan price must be positive");
  if (!Number.isSafeInteger(plan.intervalMs) || plan.intervalMs <= 0 || plan.intervalMs % 1000 !== 0) {
    throw new Error("Plan interval must be a positive whole number of seconds (in ms)");
  }
  if (!Number.isSafeInteger(plan.trialMs) || plan.trialMs < 0) {
    throw new Error("Plan trial must be a non-negative number of ms");
  }
  if (!Number.isSafeInteger(plan.periods) || plan.periods < 1) {
    throw new Error("Plan must last at least one period");
  }
  if (!/^[\x20-\x7e]{1,32}$/.test(plan.id)) {
    throw new Error("Plan id must be 1-32 printable ASCII characters");
  }
}

/** JSON-safe encoding of an offer (bigints as strings), for links and files. */
export function encodeOffer(offer: Offer): string {
  return JSON.stringify({ ...offer, plan: { ...offer.plan, price: offer.plan.price.toString() } });
}

export function decodeOffer(json: string): Offer {
  const raw = JSON.parse(json);
  const offer: Offer = { ...raw, plan: { ...raw.plan, price: BigInt(raw.plan.price) } };
  checkPlan(offer.plan);
  return offer;
}

/** The smart-wallet script of a subscription. */
export function subscriptionWalletScript(
  s: Pick<Subscription, "walletSeed" | "settingsPolicy" | "subscriberKeyHash">,
): PlutusScript {
  return smartWalletScript({
    seedUtxo: s.walletSeed,
    settingsPolicy: s.settingsPolicy,
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: WALLET_TOKEN_NAME,
    admin: { kind: "key", hash: s.subscriberKeyHash },
  });
}

/**
 * The wallet's address. With the subscriber's stake key the deposit keeps
 * earning their staking rewards; the wallet only checks the payment part.
 */
export function subscriptionWalletAddress(s: Subscription, networkId: NetworkId, stakeKeyHash?: string): string {
  return serializePlutusScript(subscriptionWalletScript(s), stakeKeyHash, networkId).address;
}

/** The pullpay `mandate_terms` spender script for one wallet. */
export function mandateTermsScript(walletHash: string, startsAt: number, endsAt: number): PlutusScript {
  return appliedScript("mandate_terms.withdraw", [
    credentialToData({ kind: "script", hash: walletHash }),
    WALLET_TOKEN_NAME,
    startsAt,
    endsAt,
  ]);
}

/** The spender scripts that enforce a subscription's terms. */
export function spenderScripts(s: Subscription): SpenderScripts {
  const wallet = { kind: "script", hash: s.walletHash } as const;
  return {
    periodLimit: lovelaceSpendingPeriodLimitScript({
      wallet,
      walletTokenName: WALLET_TOKEN_NAME,
      interval: s.intervalMs,
      maxSpend: Number(s.price),
    }),
    allowList: fullRecipientAllowListScript({
      wallet,
      walletTokenName: WALLET_TOKEN_NAME,
      allowed: [s.payoutAddress],
    }),
    mandate: mandateTermsScript(s.walletHash, s.startsAt, s.endsAt),
  };
}

const hashOf = (script: PlutusScript) => resolveScriptHash(script.code, script.version);

/** The wallet datum, with the period-limit script's state. */
export function walletDatum(
  scripts: SpenderScripts,
  state: { period: number; accSpend: bigint },
): WalletDatum {
  return {
    spenders: [
      {
        scriptHash: hashOf(scripts.periodLimit),
        data: spendingPeriodStateToData({ period: state.period, accSpend: Number(state.accSpend) }),
      },
      { scriptHash: hashOf(scripts.allowList), data: 0 },
      { scriptHash: hashOf(scripts.mandate), data: 0 },
    ],
    depositors: [],
  };
}

/** The `subscription_registry` script (unparameterised). */
export function registryScript(): PlutusScript {
  return appliedScript("subscription_registry.spend");
}

export function registryAddress(networkId: NetworkId): string {
  return serializePlutusScript(registryScript(), undefined, networkId).address;
}

/** A subscription as the on-chain `SubscriptionNotice` datum. */
export function noticeToData(s: Subscription): Data {
  return mConStr0([
    s.subscriberKeyHash,
    s.merchantKeyHash,
    s.settingsPolicy,
    addressToData(s.payoutAddress),
    mConStr0([s.walletSeed.txHash, s.walletSeed.outputIndex]),
    s.walletHash,
    stringToHex(s.planId),
    s.price,
    s.intervalMs,
    s.startsAt,
    s.endsAt,
  ]);
}

type JsonData = {
  constructor?: number | bigint;
  fields?: JsonData[];
  bytes?: string;
  int?: number | bigint;
  list?: JsonData[];
  map?: { k: JsonData; v: JsonData }[];
};

const bytesOf = (d: JsonData | undefined): string => {
  if (d?.bytes === undefined) throw new Error("expected bytes");
  return d.bytes;
};
const intOf = (d: JsonData | undefined): bigint => {
  if (d?.int === undefined) throw new Error("expected an integer");
  return BigInt(d.int);
};
const fieldsOf = (d: JsonData | undefined, arity: number): JsonData[] => {
  if (d?.fields === undefined || d.fields.length !== arity) throw new Error("unexpected datum shape");
  return d.fields;
};

/** Decode a notice datum (CBOR hex). Throws on anything malformed. */
export function noticeFromCbor(cbor: string, networkId: NetworkId): Subscription {
  const f = fieldsOf(deserializeDatum<JsonData>(cbor), 11);
  const seed = fieldsOf(f[4], 2);
  return {
    subscriberKeyHash: bytesOf(f[0]),
    merchantKeyHash: bytesOf(f[1]),
    settingsPolicy: bytesOf(f[2]),
    // biome-ignore lint/suspicious/noExplicitAny: Mesh's address JSON type
    payoutAddress: serializeAddressObj(f[3] as any, networkId),
    walletSeed: { txHash: bytesOf(seed[0]), outputIndex: Number(intOf(seed[1])) },
    walletHash: bytesOf(f[5]),
    planId: hexToString(bytesOf(f[6])),
    price: intOf(f[7]),
    intervalMs: Number(intOf(f[8])),
    startsAt: Number(intOf(f[9])),
    endsAt: Number(intOf(f[10])),
  };
}

/** The period-limit state stored in a wallet datum (CBOR hex). */
export function periodStateFromCbor(
  cbor: string,
  periodLimitHash: string,
): { period: number; accSpend: bigint } {
  const [spenders] = fieldsOf(deserializeDatum<JsonData>(cbor), 2);
  const entry = spenders?.map?.find((e) => e.k.bytes === periodLimitHash);
  if (entry === undefined) throw new Error("wallet datum has no period-limit entry");
  const [period, acc] = fieldsOf(entry.v, 2);
  return { period: Number(intOf(period)), accSpend: intOf(acc) };
}

/**
 * Whether a wallet datum (CBOR hex) delegates to exactly the subscription's
 * spender scripts and no depositors: only then does the wallet enforce the
 * terms its notice states.
 */
export function walletEnforces(cbor: string, scripts: SpenderScripts): boolean {
  try {
    const [spenders, depositors] = fieldsOf(deserializeDatum<JsonData>(cbor), 2);
    const keys = (spenders?.map ?? []).map((e) => e.k.bytes).sort();
    const expected = allSpenders(scripts).map(hashOf).sort();
    return (depositors?.map ?? []).length === 0 && JSON.stringify(keys) === JSON.stringify(expected);
  } catch {
    return false;
  }
}

/**
 * Check that a subscription is what it claims to be: its wallet hash is the
 * one its seed, settings and subscriber derive. A notice that fails this
 * points at a wallet that does not enforce the terms it states.
 */
export function verifySubscription(s: Subscription): boolean {
  try {
    return hashOf(subscriptionWalletScript(s)) === s.walletHash && s.price > 0n && s.startsAt < s.endsAt;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ time

/** End of the `[start, end)` billing period containing `time`. */
export function periodEnd(time: number, intervalMs: number): number {
  return (Math.floor(time / intervalMs) + 1) * intervalMs;
}

const lovelaceOf = (amount: Asset[]): bigint =>
  BigInt(amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

/**
 * Whether the merchant can charge `state` at `now` (POSIX ms, whole seconds),
 * and the billing period the charge would land in.
 */
export function chargeStatus(state: SubscriptionState, now: number): ChargeStatus {
  const s = state.subscription;
  if (state.walletUtxo === null) return { ok: false, reason: "closed" };
  if (now < s.startsAt) return { ok: false, reason: "trial", retryAt: s.startsAt };
  if (now >= s.endsAt) return { ok: false, reason: "expired" };
  const period = periodEnd(now, s.intervalMs);
  if (state.chargedPeriod === period && state.chargedInPeriod + s.price > s.price) {
    return { ok: false, reason: "already-charged", retryAt: period };
  }
  if (state.balance - s.price < WALLET_RESERVE_LOVELACE) {
    return { ok: false, reason: "insufficient-funds" };
  }
  return { ok: true, period };
}

/** The chain's "now": the latest block's time, in POSIX ms. */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  if (fetcher.fetchLatestBlock) {
    try {
      return Number((await fetcher.fetchLatestBlock()).time) * 1000;
    } catch {
      // fall back to the Blockfrost-style endpoint
    }
  }
  const block = await fetcher.get("blocks/latest");
  return Number(block.time) * 1000;
}

/**
 * A local devnet's slot clock (it restarts with a new genesis): slot length
 * and epoch length from the indexer's `/genesis` when served (else 1 s
 * slots), and its start from the latest block's time and slot.
 */
export async function devnetNetwork(fetcher: IFetcher): Promise<NetworkInput> {
  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await fetcher.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // Yaci Store serves no genesis endpoint.
  }
  const block = await fetcher.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

// ------------------------------------------------------------- the client

export type PullPayInput = {
  provider: PullPayProvider;
  /** "preview" | "preprod" | "mainnet", or a devnet's `customNetwork(...)`. */
  network: NetworkInput;
  networkId: NetworkId;
  /**
   * Shortest validity window a charge may have; shorter ones would expire
   * before a block includes them. Default 90 s (public networks).
   */
  minChargeWindowMs?: number;
};

/** Thrown when a charge's window would be too short: retry at `retryAt`. */
export class ChargeWindowTooShort extends Error {
  constructor(readonly retryAt: number) {
    super(`Cannot charge: the billing period ends too soon, retry after ${new Date(retryAt).toISOString()}`);
  }
}

export class PullPay {
  readonly provider: PullPayProvider;
  readonly networkId: NetworkId;
  readonly builder: TxBuilder;
  readonly minChargeWindowMs: number;

  constructor(input: PullPayInput) {
    this.provider = input.provider;
    this.networkId = input.networkId;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.minChargeWindowMs = input.minChargeWindowMs ?? 90_000;
  }

  /** The payment key hash behind a payer's change address. */
  async keyHashOf(wallet: TxWallet): Promise<{ keyHash: string; address: string }> {
    const { changeAddress } = await this.builder.readPayer(wallet);
    const { pubKeyHash } = deserializeAddress(changeAddress);
    if (!pubKeyHash) throw new Error("The wallet's change address has no payment key");
    return { keyHash: pubKeyHash, address: changeAddress };
  }

  // ---------------------------------------------------------- merchant

  /**
   * Launch the merchant's Settings instance holding the wallet config
   * `{ members: [merchant], threshold: 1 }`. Returns the built, unsigned
   * transaction and the profile to keep (it pins the instance).
   */
  async launchMerchant(
    wallet: TxWallet,
    name: string,
    payoutAddress?: string,
  ): Promise<{ built: BuiltTx; profile: MerchantProfile }> {
    const payer = await this.builder.readPayer(wallet);
    const seed = payer.utxos[0];
    if (seed === undefined) throw new Error("The merchant wallet has no UTxOs");
    const { keyHash, address } = await this.keyHashOf(wallet);
    const seedRef = utxoRef(seed);
    const profile: MerchantProfile = {
      name,
      keyHash,
      payoutAddress: payoutAddress ?? address,
      settingsSeed: seedRef,
    };
    const built = await this.builder.build(
      launchParts({
        script: merchantSettingsScript(profile),
        seedUtxo: toMeshUtxo(seed),
        datum: {
          current: walletConfigToData({ members: [keyHash], threshold: 1 }),
          next: null,
          nextApply: null,
        },
        applyAuth: { kind: "key", hash: keyHash },
        networkId: this.networkId,
      }),
      { payer: wallet },
    );
    return { built, profile };
  }

  /** The merchant's Settings UTxO (the wallet config every charge reads). */
  async merchantSettingsUtxo(profile: MerchantProfile): Promise<UTxO | undefined> {
    const policy = merchantSettingsPolicy(profile);
    const utxos = await this.provider.fetchAddressUTxOs(
      merchantSettingsAddress(profile, this.networkId),
      policy + SETTINGS_TOKEN_NAME,
    );
    return utxos[0] && inlineOnly(utxos[0]);
  }

  /**
   * Pull one period's payment from a subscription wallet to the merchant's
   * payout address. `now` (the validity start) defaults to the latest block
   * time or the clock minus 30 s, whichever is later.
   */
  async charge(
    merchantWallet: TxWallet,
    profile: MerchantProfile,
    state: SubscriptionState,
    now?: number,
  ): Promise<BuiltTx> {
    const s = state.subscription;
    if (s.merchantKeyHash !== profile.keyHash) throw new Error("This subscription belongs to another merchant");
    if (s.payoutAddress !== profile.payoutAddress) throw new Error("This subscription pays another address");
    // The last block can lag the clock by a minute on public networks; the
    // including block comes later still, so either bound is safe.
    const from = Math.floor((now ?? Math.max(await chainTime(this.provider), Date.now() - 30_000)) / 1000) * 1000;
    const status = chargeStatus(state, from);
    if (!status.ok) throw new Error(`Cannot charge: ${status.reason}`);
    const walletUtxo = state.walletUtxo!;

    const settingsUtxo = await this.merchantSettingsUtxo(profile);
    if (settingsUtxo === undefined) throw new Error("The merchant's Settings UTxO is not on chain");

    // The validity window must sit inside one billing period and inside the
    // mandate; the period-limit script charges the period of its lower bound.
    const until = Math.min(from + CHARGE_TTL_MS, status.period, s.endsAt);
    if (until - from < this.minChargeWindowMs) {
      if (until === s.endsAt) throw new Error("Cannot charge: the mandate ends too soon");
      throw new ChargeWindowTooShort(status.period);
    }
    const scripts = spenderScripts(s);
    const accSpend = state.chargedPeriod === status.period ? state.chargedInPeriod + s.price : s.price;

    return this.builder.build(
      walletSpendParts({
        script: subscriptionWalletScript(s),
        walletUtxo,
        settingsUtxo,
        datum: walletDatum(scripts, { period: status.period, accSpend }),
        payoutAddress: s.payoutAddress,
        payoutAmount: [{ unit: "lovelace", quantity: s.price.toString() }],
        changeAmount: walletUtxo.output.amount.map((a) =>
          a.unit === "lovelace" ? { unit: "lovelace", quantity: (BigInt(a.quantity) - s.price).toString() } : a,
        ),
        signers: [profile.keyHash],
        spenderScripts: allSpenders(scripts),
        validFrom: from,
        validUntil: until,
      }),
      { payer: merchantWallet },
    );
  }

  // -------------------------------------------------------- subscriber

  /**
   * Open a subscription to `offer`, funding the wallet with `deposit`
   * lovelace. Mints the wallet NFT, registers the three spender scripts and
   * leaves a notice for the merchant, in one transaction.
   */
  async subscribe(
    wallet: TxWallet,
    offer: Offer,
    deposit: bigint,
    now?: number,
  ): Promise<{ built: BuiltTx; subscription: Subscription }> {
    checkPlan(offer.plan);
    if (deposit < WALLET_RESERVE_LOVELACE) {
      throw new Error(`Deposit at least ${WALLET_RESERVE_LOVELACE} lovelace`);
    }
    const payer = await this.builder.readPayer(wallet);
    const seedUtxo = payer.utxos[0];
    if (seedUtxo === undefined) throw new Error("The subscriber wallet has no UTxOs");
    const { keyHash, address } = await this.keyHashOf(wallet);
    const stakeKeyHash = deserializeAddress(address).stakeCredentialHash || undefined;

    const t = now ?? (await chainTime(this.provider));
    const startsAt = Math.ceil((t + offer.plan.trialMs) / 1000) * 1000;
    const endsAt = startsAt + offer.plan.periods * offer.plan.intervalMs;

    const base = {
      subscriberKeyHash: keyHash,
      merchantKeyHash: offer.merchantKeyHash,
      settingsPolicy: offer.settingsPolicy,
      payoutAddress: offer.payoutAddress,
      walletSeed: utxoRef(seedUtxo),
    };
    const walletScript = subscriptionWalletScript(base);
    const subscription: Subscription = {
      ...base,
      walletHash: hashOf(walletScript),
      planId: offer.plan.id,
      price: offer.plan.price,
      intervalMs: offer.plan.intervalMs,
      startsAt,
      endsAt,
    };
    const scripts = spenderScripts(subscription);
    const datum = walletDatum(scripts, { period: 0, accSpend: 0n });

    // The library's walletMintParts, with the deposit added to the wallet
    // output so opening and funding the subscription is a single transaction.
    const parts: PartEntry[] = [
      authorizationParts({ kind: "key", hash: keyHash }, undefined),
      allSpenders(scripts).map(registerWithdrawalScript),
      mint.plutus({
        script: walletScript,
        redeemer: { data: (tx) => walletMintRedeemer(tx.output("wallet")) },
        assets: { [WALLET_TOKEN_NAME]: 1n },
      }),
      spend.pubKey({ utxo: seedUtxo }),
      output({
        label: "wallet",
        address: subscriptionWalletAddress(subscription, this.networkId, stakeKeyHash),
        value: { lovelace: deposit, [subscription.walletHash + WALLET_TOKEN_NAME]: 1n },
        datum: { type: "inline", data: walletDatumToData(datum) },
      }),
      output({
        label: "notice",
        address: registryAddress(this.networkId),
        value: { lovelace: NOTICE_LOVELACE },
        datum: { type: "inline", data: noticeToData(subscription) },
      }),
    ];
    const built = await this.builder.build(parts, { payer: wallet });
    return { built, subscription };
  }

  /** Add `amount` lovelace to a subscription wallet. Anyone can top up. */
  async topUp(wallet: TxWallet, state: SubscriptionState, amount: bigint): Promise<BuiltTx> {
    if (state.walletUtxo === null) throw new Error("The subscription is closed");
    if (amount <= 0n) throw new Error("Top up a positive amount");
    const scripts = spenderScripts(state.subscription);
    return this.builder.build(
      walletDepositParts({
        script: subscriptionWalletScript(state.subscription),
        walletUtxo: state.walletUtxo,
        datum: walletDatum(scripts, { period: state.chargedPeriod, accSpend: state.chargedInPeriod }),
        deposit: [{ unit: "lovelace", quantity: amount.toString() }],
      }),
      { payer: wallet },
    );
  }

  /**
   * Cancel a subscription: close the wallet (burn its NFT, unregister its
   * scripts) and reclaim the notice. Every remaining lovelace, the script
   * deposits and the notice's min-ADA go back to the subscriber.
   */
  async cancel(wallet: TxWallet, state: SubscriptionState): Promise<BuiltTx> {
    const s = state.subscription;
    const { keyHash } = await this.keyHashOf(wallet);
    if (keyHash !== s.subscriberKeyHash) throw new Error("Only the subscriber can cancel");
    const scripts = spenderScripts(s);
    const parts: PartEntry[] = [];
    if (state.walletUtxo !== null) {
      parts.push(
        walletCloseParts({
          script: subscriptionWalletScript(s),
          walletTokenName: WALLET_TOKEN_NAME,
          walletUtxo: state.walletUtxo,
          admin: { kind: "key", hash: keyHash },
          deregisterScripts: allSpenders(scripts),
        }),
      );
    }
    if (state.noticeUtxo !== null) {
      parts.push(
        spend.plutus({
          utxo: state.noticeUtxo,
          script: registryScript(),
          redeemer: { data: mConStr0([]) },
        }),
      );
      if (state.walletUtxo === null) parts.push(authorizationParts({ kind: "key", hash: keyHash }, undefined));
    }
    if (parts.length === 0) throw new Error("Nothing left to cancel");
    return this.builder.build(parts, { payer: wallet });
  }

  // ------------------------------------------------------------ queries

  /** Every valid notice in the registry, optionally filtered. */
  async listSubscriptions(filter?: {
    merchantKeyHash?: string;
    subscriberKeyHash?: string;
  }): Promise<{ subscription: Subscription; noticeUtxo: UTxO }[]> {
    const utxos = await this.provider.fetchAddressUTxOs(registryAddress(this.networkId));
    const found: { subscription: Subscription; noticeUtxo: UTxO }[] = [];
    for (const utxo of utxos) {
      if (!utxo.output.plutusData) continue;
      let subscription: Subscription;
      try {
        subscription = noticeFromCbor(utxo.output.plutusData, this.networkId);
      } catch {
        continue; // not a notice
      }
      if (filter?.merchantKeyHash && subscription.merchantKeyHash !== filter.merchantKeyHash) continue;
      if (filter?.subscriberKeyHash && subscription.subscriberKeyHash !== filter.subscriberKeyHash) continue;
      if (!verifySubscription(subscription)) continue;
      found.push({ subscription, noticeUtxo: inlineOnly(utxo) });
    }
    return found;
  }

  /** The live state of a subscription. */
  async state(subscription: Subscription, noticeUtxo?: UTxO | null): Promise<SubscriptionState> {
    const unit = subscription.walletHash + WALLET_TOKEN_NAME;
    const walletUtxo =
      (await this.provider.fetchAddressUTxOs(await this.walletAddressOf(subscription, unit), unit)).find(
        (u) => u.output.amount.some((a) => a.unit === unit),
      ) ?? null;
    if (walletUtxo) inlineOnly(walletUtxo);
    let chargedPeriod = 0;
    let chargedInPeriod = 0n;
    if (walletUtxo) {
      const scripts = spenderScripts(subscription);
      if (!walletUtxo.output.plutusData || !walletEnforces(walletUtxo.output.plutusData, scripts)) {
        throw new Error(`Wallet ${subscription.walletHash} does not enforce its notice's terms`);
      }
      const st = periodStateFromCbor(walletUtxo.output.plutusData, hashOf(scripts.periodLimit));
      chargedPeriod = st.period;
      chargedInPeriod = st.accSpend;
    }
    if (noticeUtxo === undefined) {
      noticeUtxo =
        (await this.listSubscriptions({ subscriberKeyHash: subscription.subscriberKeyHash })).find(
          (n) => n.subscription.walletHash === subscription.walletHash,
        )?.noticeUtxo ?? null;
    }
    return {
      subscription,
      walletUtxo,
      noticeUtxo,
      balance: walletUtxo ? lovelaceOf(walletUtxo.output.amount) : 0n,
      chargedPeriod,
      chargedInPeriod,
    };
  }

  /** Where the wallet NFT sits (its address carries the subscriber's stake key, if any). */
  private async walletAddressOf(subscription: Subscription, unit: string): Promise<string> {
    const lookups = [
      () => this.provider.fetchAssetAddresses(unit),
      // Yaci Store serves the Blockfrost path that Mesh's YaciProvider does not use.
      () => this.provider.get(`assets/${unit}/addresses`) as Promise<{ address: string; quantity: string }[]>,
    ];
    for (const lookup of lookups) {
      try {
        const holder = (await lookup()).find((h) => BigInt(h.quantity) > 0n);
        if (holder) return holder.address;
      } catch {
        // closed wallet, or a provider without this endpoint
      }
    }
    return subscriptionWalletAddress(subscription, this.networkId);
  }

  /** States of every subscription matching `filter`. */
  async states(filter: { merchantKeyHash?: string; subscriberKeyHash?: string }): Promise<SubscriptionState[]> {
    const list = await this.listSubscriptions(filter);
    const settled = await Promise.allSettled(list.map((n) => this.state(n.subscription, n.noticeUtxo)));
    // A forged or broken notice must not hide the others.
    return settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  }
}

/**
 * Drop the datum hash of an inline-datum UTxO: some indexers (Yaci Store's
 * address endpoint) report one that is not the inline datum's hash, which the
 * builder then rejects.
 */
function inlineOnly(u: UTxO): UTxO {
  if (u.output.plutusData) u.output.dataHash = undefined;
  return u;
}

/** A Mesh UTxO from the payer snapshot, as a plain reference. */
// biome-ignore lint/suspicious/noExplicitAny: snapshot UTxOs come in several shapes
function utxoRef(u: any): { txHash: string; outputIndex: number } {
  if (u?.input?.txHash !== undefined) return { txHash: u.input.txHash, outputIndex: Number(u.input.outputIndex) };
  if (u?.txHash !== undefined) return { txHash: u.txHash, outputIndex: Number(u.outputIndex ?? u.index) };
  throw new Error("Unrecognised UTxO shape");
}
