import { mConStr0, resolveScriptHash, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import {
  chargeStatus,
  checkPlan,
  decodeOffer,
  encodeOffer,
  noticeFromCbor,
  noticeToData,
  type Plan,
  periodEnd,
  periodStateFromCbor,
  spenderScripts,
  type Subscription,
  type SubscriptionState,
  subscriptionWalletScript,
  verifySubscription,
  walletDatum,
  walletEnforces,
} from "./pullpay.js";
import { walletDatumToData } from "@contracts-library/meshjs";

const PAYOUT = "addr_test1vpmhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwacunv2nq";
const KEY = (n: string) => n.repeat(56);
const HOUR = 3_600_000;

const plan: Plan = { id: "pro-monthly", price: 5_000_000n, intervalMs: HOUR, trialMs: 0, periods: 12 };

function subscription(): Subscription {
  const base = {
    subscriberKeyHash: KEY("a"),
    merchantKeyHash: KEY("b"),
    settingsPolicy: KEY("c"),
    payoutAddress: PAYOUT,
    walletSeed: { txHash: "d".repeat(64), outputIndex: 1 },
  };
  const script = subscriptionWalletScript(base);
  return {
    ...base,
    walletHash: resolveScriptHash(script.code, script.version),
    planId: plan.id,
    price: plan.price,
    intervalMs: plan.intervalMs,
    startsAt: 10 * HOUR,
    endsAt: 22 * HOUR,
  };
}

function state(overrides: Partial<SubscriptionState> = {}): SubscriptionState {
  return {
    subscription: subscription(),
    walletUtxo: {} as never,
    noticeUtxo: null,
    balance: 20_000_000n,
    chargedPeriod: 0,
    chargedInPeriod: 0n,
    ...overrides,
  };
}

describe("plans and offers", () => {
  it("round-trips an offer through its JSON link payload", () => {
    const offer = {
      merchantName: "Acme",
      merchantKeyHash: KEY("b"),
      payoutAddress: PAYOUT,
      settingsPolicy: KEY("c"),
      plan,
    };
    expect(decodeOffer(encodeOffer(offer))).toEqual(offer);
  });

  it("rejects plans the chain cannot enforce", () => {
    expect(() => checkPlan({ ...plan, price: 0n })).toThrow();
    expect(() => checkPlan({ ...plan, intervalMs: 1500 })).toThrow();
    expect(() => checkPlan({ ...plan, periods: 0 })).toThrow();
    expect(() => checkPlan({ ...plan, id: "" })).toThrow();
  });
});

describe("billing periods", () => {
  it("anchors periods to multiples of the interval", () => {
    expect(periodEnd(0, HOUR)).toBe(HOUR);
    expect(periodEnd(HOUR - 1, HOUR)).toBe(HOUR);
    expect(periodEnd(HOUR, HOUR)).toBe(2 * HOUR);
  });

  it("refuses charges during the trial, after expiry, twice per period, or below the reserve", () => {
    expect(chargeStatus(state(), 9 * HOUR)).toMatchObject({ ok: false, reason: "trial" });
    expect(chargeStatus(state(), 22 * HOUR)).toMatchObject({ ok: false, reason: "expired" });
    expect(chargeStatus(state({ chargedPeriod: 11 * HOUR, chargedInPeriod: 5_000_000n }), 10.5 * HOUR)).toMatchObject({
      ok: false,
      reason: "already-charged",
      retryAt: 11 * HOUR,
    });
    expect(chargeStatus(state({ balance: 6_000_000n }), 10.5 * HOUR)).toMatchObject({
      ok: false,
      reason: "insufficient-funds",
    });
    expect(chargeStatus(state({ walletUtxo: null }), 10.5 * HOUR)).toMatchObject({ ok: false, reason: "closed" });
  });

  it("allows one charge per period", () => {
    expect(chargeStatus(state(), 10.5 * HOUR)).toEqual({ ok: true, period: 11 * HOUR });
    expect(chargeStatus(state({ chargedPeriod: 11 * HOUR, chargedInPeriod: 5_000_000n }), 11 * HOUR)).toEqual({
      ok: true,
      period: 12 * HOUR,
    });
  });
});

describe.skipIf(!hasBundledBlueprint())("on-chain encodings", () => {
  it("round-trips a subscription through the notice datum", () => {
    const s = subscription();
    const cbor = serializeData(noticeToData(s), "Mesh");
    expect(noticeFromCbor(cbor, 0)).toEqual(s);
  });

  it("verifies notices against the wallet they derive", () => {
    const s = subscription();
    expect(verifySubscription(s)).toBe(true);
    expect(verifySubscription({ ...s, subscriberKeyHash: KEY("e") })).toBe(false);
    expect(verifySubscription({ ...s, walletSeed: { ...s.walletSeed, outputIndex: 2 } })).toBe(false);
  });

  it("binds every term to a distinct spender script", () => {
    const s = subscription();
    const hashes = (x: Subscription) =>
      Object.values(spenderScripts(x)).map((p) => resolveScriptHash(p.code, p.version));
    const base = hashes(s);
    expect(new Set(base).size).toBe(3);
    expect(hashes({ ...s, price: 6_000_000n })[0]).not.toBe(base[0]);
    expect(hashes({ ...s, endsAt: s.endsAt + HOUR })[2]).not.toBe(base[2]);
  });

  it("reads the period-limit state back from a wallet datum", () => {
    const scripts = spenderScripts(subscription());
    const cbor = serializeData(walletDatumToData(walletDatum(scripts, { period: 11 * HOUR, accSpend: 5_000_000n })), "Mesh");
    expect(periodStateFromCbor(cbor, resolveScriptHash(scripts.periodLimit.code, "V3"))).toEqual({
      period: 11 * HOUR,
      accSpend: 5_000_000n,
    });
  });

  it("accepts only wallets that delegate to exactly the subscription's scripts", () => {
    const scripts = spenderScripts(subscription());
    const good = walletDatum(scripts, { period: 0, accSpend: 0n });
    const enc = (d: typeof good) => serializeData(walletDatumToData(d), "Mesh");
    expect(walletEnforces(enc(good), scripts)).toBe(true);
    expect(walletEnforces(enc({ ...good, spenders: good.spenders.slice(1) }), scripts)).toBe(false);
    expect(walletEnforces(enc({ ...good, depositors: [{ scriptHash: KEY("f"), data: 0 }] }), scripts)).toBe(false);
    expect(walletEnforces(serializeData(mConStr0([]), "Mesh"), scripts)).toBe(false);
  });

  it("rejects datums that are not notices", () => {
    expect(() => noticeFromCbor(serializeData(mConStr0([]), "Mesh"), 0)).toThrow();
  });
});
