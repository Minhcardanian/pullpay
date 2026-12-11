import { useState } from "react";
import type { HistoryEntry, SubscriptionState } from "pullpay-off-chain";

import { merchantLabel, pullpay } from "../chain";
import { ada, date, duration, parseLovelace, short } from "../format";
import { useSession } from "../session";
import { periodsCovered, periodsLeft, statusOf, useHistories, useSubscriptions } from "../subs";
import { Activity, ChainGate, Confirm, Modal, Pill, WalletGate } from "../ui";

function TopUp({ state, onClose }: { state: SubscriptionState; onClose: () => void }) {
  const { account, submitTx } = useSession();
  const [amount, setAmount] = useState((Number(state.subscription.price * 3n) / 1e6).toString());
  const lovelace = parseLovelace(amount);
  return (
    <Modal title="Top up subscription" onClose={onClose}>
      <div className="field">
        <label htmlFor="topup">Amount (ADA)</label>
        <input id="topup" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <p className="muted small">
        Adds {lovelace > 0n ? (lovelace / state.subscription.price).toString() : "0"} more period(s) of {ada(state.subscription.price)}.
      </p>
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose}>
          Close
        </button>
        <button
          className="btn primary"
          data-testid="confirm-topup"
          disabled={lovelace <= 0n}
          onClick={() => {
            onClose();
            submitTx("Topping up", () => pullpay().topUp(account!.wallet, state, lovelace));
          }}
        >
          Add {lovelace > 0n ? ada(lovelace) : ""}
        </button>
      </div>
    </Modal>
  );
}

function SubscriptionCard({ state, now, history }: { state: SubscriptionState; now: number; history?: HistoryEntry[] }) {
  const { account, submitTx } = useSession();
  const [topUp, setTopUp] = useState(false);
  const [cancel, setCancel] = useState(false);
  const s = state.subscription;
  const status = statusOf(state, now);
  const covered = Number(periodsCovered(state));
  const left = periodsLeft(state, now);
  const elapsed = Math.min(1, Math.max(0, (now - s.startsAt) / (s.endsAt - s.startsAt)));
  const name = merchantLabel(s.walletHash) ?? `Merchant ${short(s.merchantKeyHash)}`;

  return (
    <div className="sub-card" data-testid="subscription">
      <div className="sub-head">
        <span className="avatar">{name.slice(0, 1).toUpperCase()}</span>
        <div className="sub-title">
          <b>{name}</b>
          <small>
            {s.planId} · {ada(s.price)} every {duration(s.intervalMs)}
          </small>
        </div>
        <Pill tone={status.tone}>{status.label}</Pill>
      </div>
      <div className="sub-stats">
        <div>
          <small>Balance</small>
          <b data-testid="balance">{ada(state.balance)}</b>
        </div>
        <div>
          <small>Covers</small>
          <b>
            {covered} of {left} period{left === 1 ? "" : "s"}
          </b>
        </div>
        <div>
          <small>Status</small>
          <b className="thin">{status.detail}</b>
        </div>
      </div>
      <div className="meter" title="Funding of the remaining mandate">
        <span style={{ width: `${left === 0 ? 100 : Math.min(100, (covered / left) * 100)}%` }} className={covered < 1 ? "low" : ""} />
      </div>
      <div className="timeline">
        <span>{date(s.startsAt)}</span>
        <div className="track">
          <span style={{ left: `${elapsed * 100}%` }} />
        </div>
        <span>{date(s.endsAt)}</span>
      </div>
      {history && history.length > 0 && (
        <details className="activity-toggle">
          <summary>Activity ({history.length})</summary>
          <Activity entries={[...history].reverse()} perspective="customer" />
        </details>
      )}
      <div className="sub-actions">
        <button className="btn ghost" disabled={!state.walletUtxo} onClick={() => setTopUp(true)}>
          Top up
        </button>
        <button className="btn danger-ghost" onClick={() => setCancel(true)}>
          Cancel subscription
        </button>
      </div>
      {topUp && <TopUp state={state} onClose={() => setTopUp(false)} />}
      {cancel && (
        <Confirm
          title="Cancel this subscription?"
          body={
            <p>
              {name} will not be able to collect again. {ada(state.balance)} plus your setup deposits return to your
              wallet in the same transaction.
            </p>
          }
          action="Cancel and refund"
          danger
          onConfirm={() => submitTx(`Cancelling ${name}`, () => pullpay().cancel(account!.wallet, state))}
          onClose={() => setCancel(false)}
        />
      )}
    </div>
  );
}

function PortalBody() {
  const { account } = useSession();
  const { states, now, error } = useSubscriptions(account ? { subscriberKeyHash: account.keyHash } : null);
  const { histories } = useHistories(states);
  const total = (states ?? []).reduce((sum, s) => sum + s.balance, 0n);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Your subscriptions</h1>
          <p className="muted">Everything you've authorized, with funds held in wallets you own.</p>
        </div>
        <div className="head-stat">
          <small>Held for subscriptions</small>
          <b>{ada(total)}</b>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {states === null ? (
        <div className="loading">
          <span className="spinner" /> Loading subscriptions…
        </div>
      ) : states.length === 0 ? (
        <div className="empty">
          <h3>No subscriptions yet</h3>
          <p className="muted">When you subscribe through a pullpay checkout link, it shows up here.</p>
        </div>
      ) : (
        <div className="sub-grid">
          {states.map((st) => (
            <SubscriptionCard key={st.subscription.walletHash} state={st} now={now} history={histories[st.subscription.walletHash]} />
          ))}
        </div>
      )}
    </>
  );
}

export function Portal() {
  return (
    <div className="page">
      <ChainGate>
        <WalletGate title="Customer portal">
          <PortalBody />
        </WalletGate>
      </ChainGate>
    </div>
  );
}
