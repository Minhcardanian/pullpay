import { useState } from "react";
import { type Subscription, WALLET_RESERVE_LOVELACE } from "pullpay-off-chain";

import { decodeCheckout, pullpay, saveMerchantLabel } from "../chain";
import { ada, date, duration, short, toLovelace } from "../format";
import { href } from "../router";
import { useSession } from "../session";
import { ChainGate } from "../ui";

const PRESETS = [1, 3, 6, 12];
/** Script deposits (3 × 2 ADA) and the notice's 2.5 ADA, refunded on cancel. */
const REFUNDABLE_LOVELACE = 8_500_000n;

export function Checkout({ payload }: { payload: string }) {
  const offer = decodeCheckout(payload);
  const { account, openConnect, submitTx } = useSession();
  const [periods, setPeriods] = useState<number | "custom">(3);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ subscription: Subscription; tx: string } | null>(null);

  if (!offer) {
    return (
      <div className="card narrow center-card">
        <h2>This checkout link is not valid</h2>
        <p className="muted">Ask the merchant for a new link.</p>
      </div>
    );
  }
  const p = offer.plan;
  const deposit = (() => {
    if (periods !== "custom") return p.price * BigInt(Math.min(periods, p.periods)) + WALLET_RESERVE_LOVELACE;
    try {
      return toLovelace(custom);
    } catch {
      return 0n;
    }
  })();
  const covers = deposit > WALLET_RESERVE_LOVELACE ? (deposit - WALLET_RESERVE_LOVELACE) / p.price : 0n;

  const subscribe = async () => {
    if (!account) return;
    setBusy(true);
    let subscription: Subscription | null = null;
    const tx = await submitTx(`Subscribing to ${offer.merchantName}`, async () => {
      const r = await pullpay().subscribe(account.wallet, offer, deposit);
      subscription = r.subscription;
      return r.built;
    });
    setBusy(false);
    if (tx && subscription) {
      saveMerchantLabel((subscription as Subscription).walletHash, offer.merchantName);
      setDone({ subscription, tx });
    }
  };

  return (
    <div className="checkout">
      <div className="checkout-summary">
        <div className="merchant-head">
          <span className="avatar">{offer.merchantName.slice(0, 1).toUpperCase()}</span>
          <div>
            <b>{offer.merchantName}</b>
            <small>Plan · {p.id}</small>
          </div>
        </div>
        <div className="checkout-price">
          {ada(p.price)} <small>every {duration(p.intervalMs)}</small>
        </div>
        <dl className="terms">
          <div>
            <dt>Free trial</dt>
            <dd>{p.trialMs > 0 ? duration(p.trialMs) : "None"}</dd>
          </div>
          <div>
            <dt>Mandate</dt>
            <dd>
              {p.periods} periods, ends about {date(Date.now() + p.trialMs + p.periods * p.intervalMs)}
            </dd>
          </div>
          <div>
            <dt>Pays to</dt>
            <dd>
              <code>{short(offer.payoutAddress)}</code>
            </dd>
          </div>
        </dl>
        <div className="guarantee">
          <h4>What the merchant can do</h4>
          <ul>
            <li>Pull at most {ada(p.price)} per period</li>
            <li>Only to the address above</li>
            <li>Never during the trial or after the mandate ends</li>
            <li>Never take tokens, only ADA</li>
          </ul>
          <p>These limits are enforced on-chain. You can cancel any time and get the rest back.</p>
        </div>
      </div>

      <div className="checkout-pay">
        <ChainGate>
          {done ? (
            <div className="success" data-testid="checkout-success">
              <div className="success-icon">✓</div>
              <h2>You're subscribed</h2>
              <p className="muted">
                {done.subscription.startsAt > Date.now()
                  ? `Your first payment can be collected from ${date(done.subscription.startsAt)}.`
                  : "Your first payment can be collected now."}
              </p>
              <dl className="receipt">
                <div>
                  <dt>Subscription</dt>
                  <dd>
                    <code>{short(done.subscription.walletHash)}</code>
                  </dd>
                </div>
                <div>
                  <dt>Deposited</dt>
                  <dd>{ada(deposit)}</dd>
                </div>
                <div>
                  <dt>Mandate ends</dt>
                  <dd>{date(done.subscription.endsAt)}</dd>
                </div>
              </dl>
              <a className="btn primary block" href={href("portal")}>
                Manage subscription
              </a>
            </div>
          ) : (
            <>
              <h2>Fund your subscription</h2>
              <p className="muted small">
                The deposit stays in a smart wallet you own and keeps earning your staking rewards. Top it up or cancel
                whenever you like.
              </p>
              <div className="presets" role="radiogroup" aria-label="Deposit">
                {PRESETS.filter((n) => n <= p.periods).map((n) => (
                  <button
                    key={n}
                    className={`preset ${periods === n ? "on" : ""}`}
                    onClick={() => setPeriods(n)}
                    role="radio"
                    aria-checked={periods === n}
                  >
                    <b>
                      {n} period{n === 1 ? "" : "s"}
                    </b>
                    <small>{ada(p.price * BigInt(n) + WALLET_RESERVE_LOVELACE)}</small>
                  </button>
                ))}
                <button className={`preset ${periods === "custom" ? "on" : ""}`} onClick={() => setPeriods("custom")}>
                  <b>Custom</b>
                  <small>any amount</small>
                </button>
              </div>
              {periods === "custom" && (
                <div className="field">
                  <label htmlFor="deposit">Deposit (ADA)</label>
                  <input id="deposit" inputMode="decimal" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="25" />
                </div>
              )}
              <dl className="breakdown">
                <div>
                  <dt>Deposit</dt>
                  <dd>{ada(deposit)}</dd>
                </div>
                <div>
                  <dt>Covers</dt>
                  <dd>
                    {covers.toString()} period{covers === 1n ? "" : "s"}
                  </dd>
                </div>
                <div>
                  <dt>Refundable setup deposits</dt>
                  <dd>{ada(REFUNDABLE_LOVELACE)}</dd>
                </div>
                <div>
                  <dt>Network fee</dt>
                  <dd>≈ ₳ 0.9</dd>
                </div>
              </dl>
              {account ? (
                <button className="btn primary block lg" data-testid="subscribe" disabled={busy || covers < 1n} onClick={subscribe}>
                  {busy ? "Waiting for confirmation…" : `Authorize ${ada(p.price)} / ${duration(p.intervalMs)}`}
                </button>
              ) : (
                <button className="btn primary block lg" onClick={() => openConnect(true)}>
                  Connect wallet to subscribe
                </button>
              )}
              <p className="fine">
                By authorizing, you allow {offer.merchantName} to collect up to {ada(p.price)} per period under the terms
                on the left. Nothing else can leave your wallet without your signature.
              </p>
            </>
          )}
        </ChainGate>
      </div>
    </div>
  );
}
