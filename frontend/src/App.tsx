import type { TxWallet } from "@meshsdk/core";
import { useCallback, useEffect, useState } from "react";
import {
  chainTime,
  chargeStatus,
  makeOffer,
  type MerchantProfile,
  type Offer,
  type SubscriptionState,
} from "pullpay-off-chain";

import {
  burnerWallet,
  checkoutLink,
  enableWallet,
  explorerTx,
  initPullPay,
  installedWallets,
  IS_DEVNET,
  NETWORK,
  needsProviderKey,
  offerFromHash,
  type ProviderKey,
  pullpay,
  resetPullPay,
  saveProviderKey,
  saveMerchant,
  savedMerchant,
  signSubmitWait,
} from "./chain";
import { ada, date, duration, short, toLovelace } from "./format";
import { WALLET_RESERVE_LOVELACE } from "pullpay-off-chain";

type Tab = "checkout" | "subscriptions" | "merchant";
type Account = { wallet: TxWallet; keyHash: string; address: string; name: string };

const INTERVALS = [
  { label: "2 minutes (demo)", ms: 120_000 },
  { label: "1 hour", ms: 3_600_000 },
  { label: "1 day", ms: 86_400_000 },
  { label: "1 week", ms: 604_800_000 },
  { label: "30 days", ms: 2_592_000_000 },
];

/** A readable message from SDK, wallet and provider errors (axios-style bodies included). */
function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  const body = e as { data?: { message?: string }; info?: string; message?: string };
  return body?.data?.message ?? body?.info ?? body?.message ?? JSON.stringify(e);
}

function useTask() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<string | null>(null);
  const run = useCallback(async (fn: (s: (m: string) => void) => Promise<string | void>) => {
    setBusy(true);
    setError(null);
    setLastTx(null);
    try {
      const tx = await fn(setStatus);
      if (tx) setLastTx(tx);
      setStatus(null);
    } catch (e) {
      setError(errorText(e));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, status, error, lastTx, run };
}

function TaskFeedback({ task }: { task: ReturnType<typeof useTask> }) {
  return (
    <>
      {task.status && <p className="status">{task.status}</p>}
      {task.error && <p className="error">{task.error}</p>}
      {task.lastTx && (
        <p className="ok">
          Confirmed:{" "}
          <a href={explorerTx(task.lastTx)} target="_blank" rel="noreferrer">
            {short(task.lastTx)}
          </a>
        </p>
      )}
    </>
  );
}

function OfferCard({ offer }: { offer: Offer }) {
  const p = offer.plan;
  return (
    <div className="offer">
      <div className="merchant">{offer.merchantName}</div>
      <div className="price">
        {ada(p.price)} <span>/ {duration(p.intervalMs)}</span>
      </div>
      <ul>
        <li>Plan: {p.id}</li>
        <li>Free trial: {duration(p.trialMs)}</li>
        <li>Mandate: {p.periods} periods, then it expires on its own</li>
        <li>Pays only to {short(offer.payoutAddress)}</li>
      </ul>
    </div>
  );
}

function Checkout({ account, offer }: { account: Account | null; offer: Offer | null }) {
  const task = useTask();
  const [deposit, setDeposit] = useState("");
  if (!offer) {
    return (
      <section>
        <h2>Checkout</h2>
        <p className="muted">Open a merchant's checkout link to subscribe.</p>
      </section>
    );
  }
  const suggested = (offer.plan.price * 3n + 2_000_000n) / 1_000_000n;
  return (
    <section>
      <h2>Subscribe</h2>
      <OfferCard offer={offer} />
      <p className="muted">
        Your deposit sits in a smart wallet that you own. The merchant can only pull {ada(offer.plan.price)} per
        period, only to its payout address and only inside the mandate. Cancel any time to get the rest back.
      </p>
      <label>
        Deposit (ADA)
        <input value={deposit} placeholder={suggested.toString()} onChange={(e) => setDeposit(e.target.value)} />
      </label>
      <button
        disabled={!account || task.busy}
        onClick={() =>
          task.run(async (s) => {
            const { built } = await pullpay().subscribe(account!.wallet, offer, toLovelace(deposit || suggested.toString()));
            return signSubmitWait(built, s);
          })
        }
      >
        {account ? "Subscribe" : "Connect a wallet first"}
      </button>
      <TaskFeedback task={task} />
    </section>
  );
}

function runway(state: SubscriptionState): string {
  const left = (state.balance - WALLET_RESERVE_LOVELACE) / state.subscription.price;
  const n = left < 0n ? 0n : left;
  return `${n} period${n === 1n ? "" : "s"}`;
}

function ProviderSetup({ onSaved }: { onSaved: () => void }) {
  const [kind, setKind] = useState<ProviderKey["kind"]>("blockfrost");
  const [key, setKey] = useState("");
  return (
    <section>
      <h2>Connect to {NETWORK}</h2>
      <p className="muted">
        pullpay reads the chain through a Blockfrost-compatible API. Paste a free {NETWORK} key from{" "}
        <a href="https://blockfrost.io" target="_blank" rel="noreferrer">Blockfrost</a> or{" "}
        <a href="https://demeter.run" target="_blank" rel="noreferrer">Demeter</a>. It is stored only in this browser.
      </p>
      <div className="grid">
        <label>
          Provider
          <select value={kind} onChange={(e) => setKind(e.target.value as ProviderKey["kind"])}>
            <option value="blockfrost">Blockfrost project id</option>
            <option value="demeter">Demeter API key</option>
          </select>
        </label>
        <label>
          Key <input value={key} placeholder={kind === "blockfrost" ? `${NETWORK}…` : "dmtr_…"} onChange={(e) => setKey(e.target.value.trim())} />
        </label>
      </div>
      <button
        disabled={!key}
        onClick={() => {
          saveProviderKey({ kind, key });
          onSaved();
        }}
      >
        Save and connect
      </button>
    </section>
  );
}

function SubscriptionRow({
  state,
  now,
  actions,
}: {
  state: SubscriptionState;
  now: number;
  actions: React.ReactNode;
}) {
  const s = state.subscription;
  const status = chargeStatus(state, now);
  const label = status.ok
    ? "due now"
    : status.reason === "trial" || status.reason === "already-charged"
      ? `next ${date(status.retryAt!)}`
      : status.reason;
  return (
    <tr>
      <td>
        <code>{short(s.walletHash)}</code>
      </td>
      <td>{s.planId}</td>
      <td>
        {ada(s.price)} / {duration(s.intervalMs)}
      </td>
      <td>{ada(state.balance)}</td>
      <td>{state.walletUtxo ? runway(state) : "—"}</td>
      <td>
        <span className={`pill ${status.ok ? "due" : status.reason}`}>{label}</span>
      </td>
      <td>until {date(s.endsAt)}</td>
      <td className="actions">{actions}</td>
    </tr>
  );
}

function MySubscriptions({ account }: { account: Account | null }) {
  const task = useTask();
  const [states, setStates] = useState<SubscriptionState[]>([]);
  const [now, setNow] = useState(Date.now());
  const [topUp, setTopUp] = useState("10");
  const refresh = useCallback(async () => {
    if (!account) return;
    setStates(await pullpay().states({ subscriberKeyHash: account.keyHash }));
    setNow(await chainTime(pullpay().provider));
  }, [account]);
  useEffect(() => {
    refresh().catch(() => undefined);
  }, [refresh, task.lastTx]);
  if (!account) return <p className="muted">Connect a wallet to see your subscriptions.</p>;
  return (
    <section>
      <h2>My subscriptions</h2>
      <div className="toolbar">
        <button className="ghost" onClick={() => task.run(refresh)} disabled={task.busy}>
          Refresh
        </button>
        <label className="inline">
          Top-up amount (ADA) <input value={topUp} onChange={(e) => setTopUp(e.target.value)} />
        </label>
      </div>
      {states.length === 0 ? (
        <p className="muted">No subscriptions yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Wallet</th>
              <th>Plan</th>
              <th>Price</th>
              <th>Balance</th>
              <th>Covers</th>
              <th>Status</th>
              <th>Mandate</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {states.map((st) => (
              <SubscriptionRow
                key={st.subscription.walletHash}
                state={st}
                now={now}
                actions={
                  <>
                    <button
                      className="ghost"
                      disabled={task.busy || !st.walletUtxo}
                      onClick={() =>
                        task.run(async (s) => signSubmitWait(await pullpay().topUp(account.wallet, st, toLovelace(topUp)), s))
                      }
                    >
                      Top up
                    </button>
                    <button
                      className="danger"
                      disabled={task.busy}
                      onClick={() =>
                        task.run(async (s) => signSubmitWait(await pullpay().cancel(account.wallet, st), s))
                      }
                    >
                      Cancel
                    </button>
                  </>
                }
              />
            ))}
          </tbody>
        </table>
      )}
      <TaskFeedback task={task} />
    </section>
  );
}

function Merchant({ account }: { account: Account | null }) {
  const task = useTask();
  const [profile, setProfile] = useState<MerchantProfile | null>(savedMerchant());
  const [name, setName] = useState("Acme Streaming");
  const [plan, setPlan] = useState({ id: "pro", price: "5", interval: 120_000, trial: "60", periods: "12" });
  const [link, setLink] = useState<string | null>(null);
  const [states, setStates] = useState<SubscriptionState[]>([]);
  const [now, setNow] = useState(Date.now());

  const mine = profile && account && profile.keyHash === account.keyHash ? profile : null;
  const refresh = useCallback(async () => {
    if (!mine) return;
    setStates(await pullpay().states({ merchantKeyHash: mine.keyHash }));
    setNow(await chainTime(pullpay().provider));
  }, [mine]);
  useEffect(() => {
    refresh().catch(() => undefined);
  }, [refresh, task.lastTx]);

  if (!account) return <p className="muted">Connect the merchant wallet.</p>;

  if (!mine) {
    return (
      <section>
        <h2>Become a merchant</h2>
        <p className="muted">
          One transaction launches your contracts-library Settings instance: the wallet config every subscription
          reads, naming you as the only key that can pull payments.
        </p>
        <label>
          Business name <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button
          disabled={task.busy}
          onClick={() =>
            task.run(async (s) => {
              const { built, profile: p } = await pullpay().launchMerchant(account.wallet, name);
              const tx = await signSubmitWait(built, s);
              saveMerchant(p);
              setProfile(p);
              return tx;
            })
          }
        >
          Launch merchant profile
        </button>
        <details>
          <summary>Import an existing profile</summary>
          <textarea
            placeholder='{"name": …}'
            onChange={(e) => {
              try {
                const p = JSON.parse(e.target.value) as MerchantProfile;
                saveMerchant(p);
                setProfile(p);
              } catch {
                // keep typing
              }
            }}
          />
        </details>
        <TaskFeedback task={task} />
      </section>
    );
  }

  const due = states.filter((st) => chargeStatus(st, now).ok);
  const committed = states.reduce((sum, st) => {
    const s = st.subscription;
    if (!st.walletUtxo || now >= s.endsAt) return sum;
    const left = BigInt(Math.ceil((s.endsAt - Math.max(now, s.startsAt)) / s.intervalMs));
    return sum + s.price * left;
  }, 0n);

  return (
    <section>
      <h2>{mine.name}</h2>
      <div className="stats">
        <div>
          <b>{states.filter((s) => s.walletUtxo).length}</b> active subscriptions
        </div>
        <div>
          <b>{ada(due.reduce((s, st) => s + st.subscription.price, 0n))}</b> due now
        </div>
        <div>
          <b>{ada(committed)}</b> committed by live mandates
        </div>
      </div>

      <h3>New plan</h3>
      <div className="grid">
        <label>
          Plan id <input value={plan.id} onChange={(e) => setPlan({ ...plan, id: e.target.value })} />
        </label>
        <label>
          Price (ADA) <input value={plan.price} onChange={(e) => setPlan({ ...plan, price: e.target.value })} />
        </label>
        <label>
          Every
          <select value={plan.interval} onChange={(e) => setPlan({ ...plan, interval: Number(e.target.value) })}>
            {INTERVALS.map((i) => (
              <option key={i.ms} value={i.ms}>
                {i.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Free trial (seconds) <input value={plan.trial} onChange={(e) => setPlan({ ...plan, trial: e.target.value })} />
        </label>
        <label>
          Periods <input value={plan.periods} onChange={(e) => setPlan({ ...plan, periods: e.target.value })} />
        </label>
      </div>
      <button
        onClick={() =>
          task.run(async () => {
            const offer = makeOffer(mine, {
              id: plan.id,
              price: toLovelace(plan.price),
              intervalMs: plan.interval,
              trialMs: Number(plan.trial) * 1000,
              periods: Number(plan.periods),
            });
            setLink(checkoutLink(offer));
          })
        }
      >
        Create checkout link
      </button>
      {link && (
        <p className="link">
          <a href={link} target="_blank" rel="noreferrer">
            {link.slice(0, 80)}…
          </a>{" "}
          <button className="ghost" onClick={() => navigator.clipboard.writeText(link)}>
            Copy
          </button>
        </p>
      )}

      <h3>Subscribers</h3>
      <div className="toolbar">
        <button className="ghost" disabled={task.busy} onClick={() => task.run(refresh)}>
          Refresh
        </button>
        <button
          disabled={task.busy || due.length === 0}
          onClick={() =>
            task.run(async (s) => {
              let last = "";
              for (const st of due) last = await signSubmitWait(await pullpay().charge(account.wallet, mine, st, now), s);
              return last;
            })
          }
        >
          Collect {due.length} due payment{due.length === 1 ? "" : "s"}
        </button>
      </div>
      {states.length === 0 ? (
        <p className="muted">No subscribers yet. Share a checkout link.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Wallet</th>
              <th>Plan</th>
              <th>Price</th>
              <th>Balance</th>
              <th>Covers</th>
              <th>Status</th>
              <th>Mandate</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {states.map((st) => (
              <SubscriptionRow
                key={st.subscription.walletHash}
                state={st}
                now={now}
                actions={
                  <button
                    className="ghost"
                    disabled={task.busy || !chargeStatus(st, now).ok}
                    onClick={() =>
                      task.run(async (s) => signSubmitWait(await pullpay().charge(account.wallet, mine, st, now), s))
                    }
                  >
                    Charge
                  </button>
                }
              />
            ))}
          </tbody>
        </table>
      )}
      <details>
        <summary>Profile (back it up)</summary>
        <pre>{JSON.stringify(mine, null, 2)}</pre>
      </details>
      <TaskFeedback task={task} />
    </section>
  );
}

export function App() {
  const offer = offerFromHash();
  const [tab, setTab] = useState<Tab>(offer ? "checkout" : "subscriptions");
  const [account, setAccount] = useState<Account | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [needsKey, setNeedsKey] = useState(needsProviderKey());
  const wallets = installedWallets();

  useEffect(() => {
    if (needsKey) return;
    initPullPay()
      .then(async (c) => {
        await chainTime(c.provider);
        setReady(true);
      })
      .catch((e) => {
        resetPullPay();
        setWalletError(`Cannot reach ${NETWORK}: ${errorText(e)}`);
      });
  }, [needsKey]);

  const connect = async (id: string, name: string) => {
    setWalletError(null);
    try {
      const wallet = id === "burner" ? await burnerWallet() : await enableWallet(id);
      const { keyHash, address } = await pullpay().keyHashOf(wallet);
      setAccount({ wallet, keyHash, address, name });
    } catch (e) {
      setWalletError(errorText(e));
    }
  };

  return (
    <main>
      <header>
        <h1>
          pull<span>pay</span>
        </h1>
        <p className="tagline">Recurring payments on Cardano, without handing over your keys.</p>
        <div className="wallet">
          {needsKey ? null : !ready ? (
            <span className="muted">Connecting to {NETWORK}…</span>
          ) : account ? (
            <span>
              {account.name} · <code>{short(account.address)}</code> · {NETWORK}
            </span>
          ) : (
            <>
              {IS_DEVNET && (
                <button className="ghost" onClick={() => connect("burner", "Burner wallet")}>
                  Use a funded burner wallet
                </button>
              )}
              {wallets.map((w) => (
                <button key={w.id} className="ghost" onClick={() => connect(w.id, w.name)}>
                  <img src={w.icon} alt="" /> {w.name}
                </button>
              ))}
              {!IS_DEVNET && wallets.length === 0 && (
                <span className="muted">Install a CIP-30 wallet (Lace, Eternl…) set to {NETWORK}.</span>
              )}
            </>
          )}
        </div>
        {walletError && <p className="error">{walletError}</p>}
        {walletError && !needsKey && !IS_DEVNET && (
          <button
            className="ghost"
            onClick={() => {
              saveProviderKey(null);
              setWalletError(null);
              setNeedsKey(true);
            }}
          >
            Change provider key
          </button>
        )}
      </header>
      <nav>
        {(["checkout", "subscriptions", "merchant"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
            {t === "checkout" ? "Checkout" : t === "subscriptions" ? "My subscriptions" : "Merchant"}
          </button>
        ))}
      </nav>
      {needsKey && <ProviderSetup onSaved={() => setNeedsKey(false)} />}
      {ready && tab === "checkout" && <Checkout account={account} offer={offer} />}
      {ready && tab === "subscriptions" && <MySubscriptions account={account} />}
      {ready && tab === "merchant" && <Merchant account={account} />}
      <footer>
        Built on <a href="https://github.com/input-output-hk/contracts-library">contracts-library</a> smart wallets ·
        scaffolded with <a href="https://github.com/input-output-hk/cardano-init">cardano-init</a>
      </footer>
    </main>
  );
}
