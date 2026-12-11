import { useState } from "react";
import { chargeStatus, makeOffer, type MerchantProfile, merchantSettingsPolicy, type SubscriptionState } from "pullpay-off-chain";

import { IS_DEVNET, providerLabel, pullpay, saveMerchant, savedMerchant, savedPlans, savePlan, type SavedPlan } from "../chain";
import { ada, duration, short, toLovelace } from "../format";
import { href, type Route } from "../router";
import { errorText, useSession } from "../session";
import { type Payment, periodsCovered, periodsLeft, statusOf, useHistories, useSubscriptions } from "../subs";
import { Activity, ChainGate, CopyButton, Pill, ProviderForm, WalletGate } from "../ui";

type Section = Extract<Route, { page: "merchant" }>["section"];

const INTERVALS = [
  { label: "Every 2 minutes (demo)", ms: 120_000 },
  { label: "Hourly", ms: 3_600_000 },
  { label: "Daily", ms: 86_400_000 },
  { label: "Weekly", ms: 604_800_000 },
  { label: "Every 30 days", ms: 2_592_000_000 },
];

const TRIALS = [
  { label: "No trial", ms: 0 },
  { label: "20 seconds (demo)", ms: 20_000 },
  { label: "1 day", ms: 86_400_000 },
  { label: "7 days", ms: 604_800_000 },
  { label: "30 days", ms: 2_592_000_000 },
];

function Onboarding({ onReady }: { onReady: (p: MerchantProfile) => void }) {
  const { account, submitTx } = useSession();
  const [name, setName] = useState("Acme Streaming");
  const [payout, setPayout] = useState(account!.address);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const launch = async () => {
    setBusy(true);
    let profile: MerchantProfile | null = null;
    const tx = await submitTx("Creating your merchant account", async () => {
      const r = await pullpay().launchMerchant(account!.wallet, name, payout || undefined);
      profile = r.profile;
      return r.built;
    });
    setBusy(false);
    if (tx && profile) {
      saveMerchant(profile);
      onReady(profile);
    }
  };

  return (
    <div className="card narrow center-card">
      <span className="eyebrow">Merchant account</span>
      <h2>Set up your business</h2>
      <p className="muted small">
        One transaction creates your on-chain merchant account: the wallet config every subscription reads, naming this
        wallet as the only key that can collect.
      </p>
      <div className="field">
        <label htmlFor="biz">Business name</label>
        <input id="biz" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="payout">Payout address</label>
        <input id="payout" value={payout} onChange={(e) => setPayout(e.target.value.trim())} />
        <small className="hint">Collections can only ever be paid here. Defaults to the connected wallet.</small>
      </div>
      <button className="btn primary block" data-testid="launch-merchant" disabled={busy || !name} onClick={launch}>
        {busy ? "Waiting for confirmation…" : "Create merchant account"}
      </button>
      <details className="import">
        <summary>Restore an existing account</summary>
        <textarea placeholder='{"name": "…", "keyHash": "…", …}' value={importText} onChange={(e) => setImportText(e.target.value)} />
        {importError && <p className="error small">{importError}</p>}
        <button
          className="btn ghost"
          onClick={() => {
            try {
              const p = JSON.parse(importText) as MerchantProfile;
              if (p.keyHash !== account!.keyHash) throw new Error("That account belongs to another wallet");
              saveMerchant(p);
              onReady(p);
            } catch (e) {
              setImportError(errorText(e));
            }
          }}
        >
          Restore
        </button>
      </details>
    </div>
  );
}

function SubscribersTable({ states, now, profile, limit }: { states: SubscriptionState[]; now: number; profile: MerchantProfile; limit?: number }) {
  const { account, submitTx } = useSession();
  const rows = limit ? states.slice(0, limit) : states;
  if (states.length === 0) {
    return (
      <div className="empty">
        <h3>No subscribers yet</h3>
        <p className="muted">
          Create a plan and share its checkout link. <a href={href("merchant/plans")}>Go to plans →</a>
        </p>
      </div>
    );
  }
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Subscription</th>
            <th>Plan</th>
            <th className="n">Price</th>
            <th className="n">Balance</th>
            <th>Covers</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((st) => {
            const s = st.subscription;
            const status = statusOf(st, now);
            return (
              <tr key={s.walletHash} data-testid="subscriber-row">
                <td>
                  <code>{short(s.walletHash)}</code>
                  <small className="sub-line">customer {short(s.subscriberKeyHash)}</small>
                </td>
                <td>{s.planId}</td>
                <td className="n">
                  {ada(s.price)}
                  <small className="sub-line">/ {duration(s.intervalMs)}</small>
                </td>
                <td className="n" data-testid="row-balance">{ada(st.balance)}</td>
                <td>
                  {periodsCovered(st).toString()} / {periodsLeft(st, now)}
                </td>
                <td>
                  <Pill tone={status.tone}>{status.label}</Pill>
                  <small className="sub-line">{status.detail}</small>
                </td>
                <td className="n">
                  <button
                    className="btn ghost small"
                    disabled={!chargeStatus(st, now).ok}
                    onClick={() => submitTx(`Collecting ${ada(s.price)}`, () => pullpay().charge(account!.wallet, profile, st))}
                  >
                    Collect
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CollectAll({ due, now, profile }: { due: SubscriptionState[]; now: number; profile: MerchantProfile }) {
  const { account, submitTx } = useSession();
  const [busy, setBusy] = useState(false);
  const total = due.reduce((sum, st) => sum + st.subscription.price, 0n);
  return (
    <button
      className="btn primary"
      data-testid="collect-all"
      disabled={busy || due.length === 0}
      onClick={async () => {
        setBusy(true);
        for (const st of due) {
          await submitTx(`Collecting ${ada(st.subscription.price)}`, () => pullpay().charge(account!.wallet, profile, st));
        }
        setBusy(false);
      }}
    >
      {busy ? "Collecting…" : due.length ? `Collect ${ada(total)} from ${due.length}` : "Nothing due"}
    </button>
  );
}

function Overview({
  states,
  now,
  profile,
  payments,
}: {
  states: SubscriptionState[];
  now: number;
  profile: MerchantProfile;
  payments: Payment[];
}) {
  const collected = payments.reduce((sum, p) => sum + p.amount, 0n);
  const active = states.filter((s) => s.walletUtxo && now < s.subscription.endsAt);
  const due = states.filter((s) => chargeStatus(s, now).ok);
  const committed = active.reduce((sum, st) => sum + st.subscription.price * BigInt(periodsLeft(st, now)), 0n);
  const held = active.reduce((sum, st) => sum + st.balance, 0n);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p className="muted">{profile.name}</p>
        </div>
        <CollectAll due={due} now={now} profile={profile} />
      </div>
      <div className="kpis">
        <div className="kpi">
          <small>Active subscriptions</small>
          <b data-testid="kpi-active">{active.length}</b>
        </div>
        <div className="kpi">
          <small>Due now</small>
          <b>{ada(due.reduce((sum, st) => sum + st.subscription.price, 0n))}</b>
        </div>
        <div className="kpi">
          <small>Collected to date</small>
          <b data-testid="kpi-collected">{ada(collected)}</b>
        </div>
        <div className="kpi">
          <small>Committed by mandates</small>
          <b>{ada(committed)}</b>
        </div>
        <div className="kpi">
          <small>Funded in customer wallets</small>
          <b>{ada(held)}</b>
        </div>
      </div>
      <div className="overview-grid">
        <div className="panel">
          <div className="panel-head">
            <h3>Recent subscribers</h3>
            <a href={href("merchant/subscribers")}>View all →</a>
          </div>
          <SubscribersTable states={states} now={now} profile={profile} limit={5} />
        </div>
        <div className="panel">
          <div className="panel-head">
            <h3>Recent payments</h3>
          </div>
          {payments.length === 0 ? (
            <p className="muted small">Collected payments show up here.</p>
          ) : (
            <Activity
              entries={payments.slice(0, 8)}
              perspective="merchant"
              label={(p) => `${p.planId ?? "Payment"} · ${short((p as Payment).walletHash)}`}
            />
          )}
        </div>
      </div>
    </>
  );
}

function Plans({ profile }: { profile: MerchantProfile }) {
  const [plans, setPlans] = useState<SavedPlan[]>(() => savedPlans(profile.keyHash));
  const [form, setForm] = useState({ id: "pro", price: "5", interval: IS_DEVNET ? 120_000 : 2_592_000_000, trial: IS_DEVNET ? 20_000 : 604_800_000, periods: "12" });
  const [error, setError] = useState<string | null>(null);
  const create = () => {
    try {
      const offer = makeOffer(profile, {
        id: form.id,
        price: toLovelace(form.price),
        intervalMs: form.interval,
        trialMs: form.trial,
        periods: Number(form.periods),
      });
      setPlans([savePlan(offer), ...plans]);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Plans</h1>
          <p className="muted">Each plan has its own checkout link. Its terms are fixed on-chain for every subscriber.</p>
        </div>
      </div>
      <div className="panel">
        <h3>New plan</h3>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="plan-id">Plan name</label>
            <input id="plan-id" value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="plan-price">Price (ADA)</label>
            <input id="plan-price" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="plan-interval">Billing period</label>
            <select id="plan-interval" value={form.interval} onChange={(e) => setForm({ ...form, interval: Number(e.target.value) })}>
              {INTERVALS.map((i) => (
                <option key={i.ms} value={i.ms}>
                  {i.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="plan-trial">Free trial</label>
            <select id="plan-trial" value={form.trial} onChange={(e) => setForm({ ...form, trial: Number(e.target.value) })}>
              {TRIALS.map((t) => (
                <option key={t.ms} value={t.ms}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="plan-periods">Mandate length (periods)</label>
            <input id="plan-periods" inputMode="numeric" value={form.periods} onChange={(e) => setForm({ ...form, periods: e.target.value })} />
          </div>
        </div>
        {error && <p className="error small">{error}</p>}
        <button className="btn primary" data-testid="create-plan" onClick={create}>
          Create plan and checkout link
        </button>
      </div>
      <div className="plan-list">
        {plans.map((p) => (
          <div key={p.link} className="plan-card" data-testid="plan">
            <div>
              <b>{p.offer.plan.id}</b>
              <span className="muted">
                {ada(p.offer.plan.price)} every {duration(p.offer.plan.intervalMs)} · trial {duration(p.offer.plan.trialMs)} ·{" "}
                {p.offer.plan.periods} periods
              </span>
            </div>
            <div className="plan-actions">
              <CopyButton text={p.link} label="Copy link" />
              <a className="btn ghost small" href={p.link} target="_blank" rel="noreferrer" data-testid="plan-link">
                Open checkout
              </a>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Settings({ profile, onReset }: { profile: MerchantProfile; onReset: () => void }) {
  const json = JSON.stringify(profile, null, 2);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="muted">Your merchant account is public on-chain data; back it up to use it on another device.</p>
        </div>
      </div>
      <div className="panel">
        <dl className="details">
          <div>
            <dt>Business name</dt>
            <dd>{profile.name}</dd>
          </div>
          <div>
            <dt>Collecting key</dt>
            <dd>
              <code>{profile.keyHash}</code>
            </dd>
          </div>
          <div>
            <dt>Payout address</dt>
            <dd>
              <code className="wrap">{profile.payoutAddress}</code>
            </dd>
          </div>
          <div>
            <dt>Settings policy</dt>
            <dd>
              <code>{merchantSettingsPolicy(profile)}</code>
            </dd>
          </div>
          <div>
            <dt>Created from</dt>
            <dd>
              <code>
                {short(profile.settingsSeed.txHash)}#{profile.settingsSeed.outputIndex}
              </code>
            </dd>
          </div>
        </dl>
        <div className="row-actions">
          <CopyButton text={json} label="Copy account backup" />
          <button
            className="btn danger-ghost small"
            onClick={() => {
              saveMerchant(null);
              onReset();
            }}
          >
            Forget on this device
          </button>
        </div>
      </div>
      {!IS_DEVNET && (
        <div className="panel">
          <h3>Data provider</h3>
          <p className="muted small">Currently {providerLabel()}.</p>
          <ProviderForm />
        </div>
      )}
    </>
  );
}

function Dashboard({ section, profile, onReset }: { section: Section; profile: MerchantProfile; onReset: () => void }) {
  const { states, now, error } = useSubscriptions({ merchantKeyHash: profile.keyHash });
  const { payments } = useHistories(states);
  const due = (states ?? []).filter((s) => chargeStatus(s, now).ok).length;
  const nav: { id: Section; label: string; badge?: number }[] = [
    { id: "overview", label: "Overview" },
    { id: "plans", label: "Plans" },
    { id: "subscribers", label: "Subscribers", badge: due || undefined },
    { id: "settings", label: "Settings" },
  ];
  return (
    <div className="dash">
      <aside className="sidebar">
        <div className="biz">
          <span className="avatar">{profile.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <b>{profile.name}</b>
            <small>Merchant</small>
          </div>
        </div>
        <nav>
          {nav.map((n) => (
            <a key={n.id} href={href(`merchant/${n.id}`)} className={section === n.id ? "active" : ""} data-testid={`nav-${n.id}`}>
              {n.label}
              {n.badge && <span className="count">{n.badge}</span>}
            </a>
          ))}
        </nav>
      </aside>
      <main className="dash-main">
        {error && <p className="error">{error}</p>}
        {section === "plans" ? (
          <Plans profile={profile} />
        ) : section === "settings" ? (
          <Settings profile={profile} onReset={onReset} />
        ) : states === null ? (
          <div className="loading">
            <span className="spinner" /> Loading subscribers…
          </div>
        ) : section === "subscribers" ? (
          <>
            <div className="page-head">
              <div>
                <h1>Subscribers</h1>
                <p className="muted">Every subscription authorized to pay {profile.name}.</p>
              </div>
              <CollectAll due={states.filter((s) => chargeStatus(s, now).ok)} now={now} profile={profile} />
            </div>
            <div className="panel">
              <SubscribersTable states={states} now={now} profile={profile} />
            </div>
          </>
        ) : (
          <Overview states={states} now={now} profile={profile} payments={payments} />
        )}
      </main>
    </div>
  );
}

function MerchantBody({ section }: { section: Section }) {
  const { account } = useSession();
  const [profile, setProfile] = useState<MerchantProfile | null>(savedMerchant());
  const mine = profile && profile.keyHash === account!.keyHash ? profile : null;
  if (!mine) return <Onboarding onReady={setProfile} />;
  return <Dashboard section={section} profile={mine} onReset={() => setProfile(null)} />;
}

export function Merchant({ section }: { section: Section }) {
  return (
    <div className="page wide">
      <ChainGate>
        <WalletGate title="Merchant dashboard">
          <MerchantBody section={section} />
        </WalletGate>
      </ChainGate>
    </div>
  );
}

