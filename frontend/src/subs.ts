import { useCallback, useEffect, useState } from "react";
import { chainTime, chargeStatus, type SubscriptionState, WALLET_RESERVE_LOVELACE } from "pullpay-off-chain";

import { pullpay } from "./chain";
import { date } from "./format";
import { useSession } from "./session";

export type Tone = "green" | "gray" | "amber" | "red" | "blue";

/** A label and tone for a subscription's billing state, from either side. */
export function statusOf(state: SubscriptionState, now: number): { tone: Tone; label: string; detail: string } {
  const st = chargeStatus(state, now);
  if (st.ok) return { tone: "blue", label: "Payment due", detail: "Can be collected now" };
  switch (st.reason) {
    case "trial":
      return { tone: "gray", label: "Free trial", detail: `First payment from ${date(st.retryAt!)}` };
    case "already-charged":
      return { tone: "green", label: "Active", detail: `Next payment from ${date(st.retryAt!)}` };
    case "insufficient-funds":
      return { tone: "amber", label: "Needs funds", detail: "Balance is below one period" };
    case "expired":
      return { tone: "gray", label: "Ended", detail: "Mandate expired" };
    default:
      return { tone: "red", label: "Closed", detail: "Wallet closed" };
  }
}

/** How many more periods the balance pays for. */
export function periodsCovered(state: SubscriptionState): bigint {
  const left = (state.balance - WALLET_RESERVE_LOVELACE) / state.subscription.price;
  return left < 0n ? 0n : left;
}

/** Periods still to come in the mandate. */
export function periodsLeft(state: SubscriptionState, now: number): number {
  const s = state.subscription;
  if (now >= s.endsAt) return 0;
  return Math.ceil((s.endsAt - Math.max(now, s.startsAt)) / s.intervalMs);
}

/** Live subscription states for a filter, refreshed on confirmations and every 20 s. */
export function useSubscriptions(filter: { merchantKeyHash?: string; subscriberKeyHash?: string } | null) {
  const { revision } = useSession();
  const [states, setStates] = useState<SubscriptionState[] | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState<string | null>(null);
  const key = filter ? `${filter.merchantKeyHash ?? ""}:${filter.subscriberKeyHash ?? ""}` : "";

  const refresh = useCallback(async () => {
    if (!filter) return;
    try {
      const [list, t] = await Promise.all([pullpay().states(filter), chainTime(pullpay().provider)]);
      setStates(list);
      setNow(t);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 20_000);
    return () => clearInterval(timer);
  }, [refresh, revision]);

  return { states, now, error, refresh };
}
