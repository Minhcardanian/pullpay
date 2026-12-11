import { type ReactNode, useState } from "react";

import { installedWallets, IS_DEVNET, NETWORK, type ProviderKey, providerKey } from "./chain";
import type { HistoryEntry } from "pullpay-off-chain";

import { ada, date, short } from "./format";
import { errorText, explorerTx, useSession } from "./session";

export function Logo() {
  return (
    <a className="logo" href="#/">
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill="var(--brand)" />
        <path d="M10 22V10h7a4.5 4.5 0 0 1 0 9h-7" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M19 23l3-3-3-3" fill="none" stroke="#a5f3d0" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>pullpay</span>
    </a>
  );
}

export function NetworkBadge() {
  return <span className={`network ${NETWORK}`}>{NETWORK === "devnet" ? "Local devnet" : NETWORK === "mainnet" ? "Mainnet" : `${NETWORK[0]!.toUpperCase()}${NETWORK.slice(1)} testnet`}</span>;
}

export function WalletButton() {
  const { account, openConnect, disconnect, ready } = useSession();
  if (account) {
    return (
      <button className="btn ghost wallet-chip" onClick={disconnect} title="Disconnect">
        <span className="dot" /> {short(account.address)}
      </button>
    );
  }
  return (
    <button className="btn primary" onClick={() => openConnect(true)} disabled={!ready}>
      Connect wallet
    </button>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConnectModal() {
  const { connectOpen, openConnect, connect } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!connectOpen) return null;
  const wallets = installedWallets();
  const pick = async (id: string, name: string) => {
    setBusy(id);
    setError(null);
    try {
      await connect(id, name);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal title="Connect a wallet" onClose={() => openConnect(false)}>
      <p className="muted small">
        pullpay works with any CIP-30 wallet set to <b>{NETWORK}</b>. Your keys never leave your wallet.
      </p>
      <div className="wallet-list">
        {IS_DEVNET && (
          <button className="wallet-option" disabled={busy !== null} onClick={() => pick("burner", "Burner wallet")}>
            <span className="wallet-icon burner">⚡</span>
            <span>
              <b>Burner wallet</b>
              <small>Funded from the devnet faucet, kept for this tab</small>
            </span>
            {busy === "burner" && <span className="spinner" />}
          </button>
        )}
        {wallets.map((w) => (
          <button key={w.id} className="wallet-option" disabled={busy !== null} onClick={() => pick(w.id, w.name)}>
            <img className="wallet-icon" src={w.icon} alt="" />
            <span>
              <b>{w.name}</b>
              <small>Browser extension</small>
            </span>
            {busy === w.id && <span className="spinner" />}
          </button>
        ))}
        {!IS_DEVNET && wallets.length === 0 && (
          <p className="muted small">No wallet extension found. Install Lace, Eternl or another CIP-30 wallet and reload.</p>
        )}
      </div>
      {error && <p className="error small">{error}</p>}
    </Modal>
  );
}

export function ProviderForm({ onDone }: { onDone?: () => void }) {
  const { setKey } = useSession();
  const current = providerKey();
  const [kind, setKind] = useState<ProviderKey["kind"]>(current?.kind ?? "demeter");
  const [key, setKeyText] = useState(current?.key ?? "");
  return (
    <div>
      <p className="muted small">
        pullpay reads {NETWORK} through a Blockfrost-compatible API. Add a free Blockfrost port on{" "}
        <a href="https://demeter.run" target="_blank" rel="noreferrer">Demeter</a> and paste its key or endpoint URL. It
        stays in this browser.
      </p>
      <div className="field">
        <label htmlFor="provider-kind">Provider</label>
        <select id="provider-kind" value={kind} onChange={(e) => setKind(e.target.value as ProviderKey["kind"])}>
          <option value="demeter">Demeter Blockfrost port (key or URL)</option>
          <option value="blockfrost">blockfrost.io project id (closes Dec 30)</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="provider-key">Key</label>
        <input id="provider-key" value={key} placeholder={kind === "blockfrost" ? `${NETWORK}…` : "dmtr_… or https://…demeter.run/…"} onChange={(e) => setKeyText(e.target.value.trim())} />
      </div>
      <div className="row-actions">
        <button
          className="btn primary"
          disabled={!key}
          onClick={() => {
            setKey({ kind, key });
            onDone?.();
          }}
        >
          Save and reconnect
        </button>
      </div>
    </div>
  );
}

/** Shows a chain error (with provider settings) or a loader until the chain is ready. */
export function ChainGate({ children }: { children: ReactNode }) {
  const { ready, chainError, needsKey } = useSession();
  if (needsKey) {
    return (
      <div className="card narrow center-card">
        <h2>Connect to {NETWORK}</h2>
        <ProviderForm />
      </div>
    );
  }
  if (chainError) {
    return (
      <div className="card narrow center-card">
        <h2>Can't reach {NETWORK}</h2>
        <p className="error small">{chainError}</p>
        {!IS_DEVNET && <ProviderForm />}
      </div>
    );
  }
  if (!ready) return <div className="loading"><span className="spinner" /> Connecting to {NETWORK}…</div>;
  return <>{children}</>;
}

export function WalletGate({ title, children }: { title: string; children: ReactNode }) {
  const { account, openConnect } = useSession();
  if (account) return <>{children}</>;
  return (
    <div className="card narrow center-card">
      <h2>{title}</h2>
      <p className="muted">Connect the wallet you use with pullpay to continue.</p>
      <button className="btn primary block" onClick={() => openConnect(true)}>
        Connect wallet
      </button>
    </div>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useSession();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} data-testid={`toast-${t.kind}`}>
          <div className="toast-icon">{t.kind === "pending" ? <span className="spinner" /> : t.kind === "success" ? "✓" : "!"}</div>
          <div className="toast-body">
            <b>{t.title}</b>
            {t.detail && <span>{t.detail}</span>}
            {t.tx && (
              <a href={explorerTx(t.tx)} target="_blank" rel="noreferrer">
                View transaction {short(t.tx)}
              </a>
            )}
          </div>
          {t.kind !== "pending" && (
            <button className="icon-btn" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

const ACTIVITY_LABEL = {
  customer: { opened: "Subscribed", charge: "Payment collected", "top-up": "Top up", closed: "Cancelled, refunded" },
  merchant: { opened: "New subscription", charge: "Payment received", "top-up": "Customer top up", closed: "Cancelled" },
} as const;

/** A list of wallet events with explorer links, newest first. */
export function Activity({
  entries,
  perspective,
  label,
}: {
  entries: (HistoryEntry & { planId?: string })[];
  perspective: "customer" | "merchant";
  label?: (e: HistoryEntry & { planId?: string }) => string;
}) {
  return (
    <ul className="activity">
      {entries.map((e) => (
        <li key={e.txHash} data-testid={`activity-${e.kind}`}>
          <span className={`activity-dot ${e.kind}`} />
          <div>
            <b>{label ? label(e) : ACTIVITY_LABEL[perspective][e.kind]}</b>
            <small>
              {date(e.time)} ·{" "}
              <a href={explorerTx(e.txHash)} target="_blank" rel="noreferrer">
                {short(e.txHash)}
              </a>
            </small>
          </div>
          <span className={`activity-amount ${e.kind}`}>
            {e.kind === "charge" ? (perspective === "merchant" ? "+" : "-") : ""}
            {ada(e.amount)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Pill({ tone, children }: { tone: "green" | "gray" | "amber" | "red" | "blue"; children: ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn ghost small"
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => undefined);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

export function Confirm({
  title,
  body,
  action,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  body: ReactNode;
  action: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="muted">{body}</div>
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose}>
          Keep it
        </button>
        <button
          className={`btn ${danger ? "danger" : "primary"}`}
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {action}
        </button>
      </div>
    </Modal>
  );
}
