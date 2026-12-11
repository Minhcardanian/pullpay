import { href } from "../router";

/** The recorded preprod run (docs/preprod.md). */
const PREPROD_TXS = [
  { label: "subscribe", hash: "146ac8b8df08783187d07917d78264ccad10c66e016b04191880fe18846de2fc" },
  { label: "charge 1", hash: "3f23c0a3789e7a48ca566cd0a95b7161e19246a64a2ea61b5e38a99f742ad33c" },
  { label: "charge 2", hash: "19b74f4cbcc6b23ee1710285e8e7d1b0e5eb0bffaa853daed66f660d469a28dc" },
];

const STEPS = [
  { n: "1", title: "Create a plan", body: "Set a price, a billing period, a free trial and how long the mandate lasts. Share the checkout link anywhere." },
  { n: "2", title: "Customer authorizes once", body: "They fund a smart wallet that stays theirs. One signature sets up the whole mandate." },
  { n: "3", title: "Collect automatically", body: "Each period you pull the price, from the dashboard or with the keeper service. Nobody chases invoices." },
];

const GUARANTEES = [
  { title: "Capped per period", body: "At most the plan price per billing period, however many transactions are tried." },
  { title: "Locked recipient", body: "Funds can only go to the payout address committed at checkout." },
  { title: "Trial and expiry", body: "Nothing can be pulled during the free trial or after the mandate ends." },
  { title: "ADA only", body: "Native tokens in the wallet can never be pulled. They return to the customer on cancel." },
];

const FAQ = [
  {
    q: "Who holds the money?",
    a: "The customer does. Deposits sit in a smart wallet the customer owns, and the deposit keeps earning their staking rewards. The merchant can only pull what the on-chain rules allow.",
  },
  {
    q: "What happens when a customer cancels?",
    a: "One transaction closes the wallet. Everything not yet pulled comes back, plus the script deposits and any tokens. There is nothing to request from the merchant.",
  },
  {
    q: "Can the merchant change the terms later?",
    a: "No. Price, period, payout address, trial and expiry are parameters of the scripts that guard the wallet. Different terms mean different scripts, and a new authorization.",
  },
  {
    q: "What does it cost?",
    a: "A network fee per transaction (about 0.9 ADA per collection today, paid by the merchant), plus a 1% protocol fee on pulled volume. Hosted tooling has free and paid tiers.",
  },
];

export function Home() {
  return (
    <div className="home">
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">Recurring payments on Cardano</span>
          <h1>
            Direct debit for Cardano,
            <br />
            <span className="grad">without custody.</span>
          </h1>
          <p className="lead">
            pullpay lets businesses bill subscriptions in ADA. Customers authorize once and keep their funds in their own
            wallet. You collect each period, within limits the blockchain enforces.
          </p>
          <div className="hero-cta">
            <a className="btn primary lg" href={href("merchant")}>
              Start accepting payments
            </a>
            <a className="btn ghost lg" href={href("portal")}>
              Manage my subscriptions
            </a>
          </div>
          <div className="trust">
            <span>Built on IOG's contracts-library</span>
            <span>Open source</span>
            <span>Tested end to end</span>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <div className="mock-checkout">
            <div className="mock-head">
              <span className="mock-logo">A</span>
              <div>
                <b>Acme Streaming</b>
                <small>Pro plan</small>
              </div>
            </div>
            <div className="mock-price">
              ₳ 15 <small>/ month</small>
            </div>
            <ul className="mock-list">
              <li>7-day free trial</li>
              <li>12-month mandate, then it ends on its own</li>
              <li>Cancel any time, unused funds return</li>
            </ul>
            <div className="mock-button">Authorize subscription</div>
            <small className="mock-foot">Secured by Cardano smart contracts</small>
          </div>
          <div className="mock-chip">
            <span className="dot" /> ₳ 15 collected · next on Jan 1
          </div>
        </div>
      </section>

      <section className="proof">
        <div className="proof-inner">
          <span className="live">Live on Cardano preprod</span>
          <span className="muted">A real subscription, billed twice:</span>
          {PREPROD_TXS.map((t) => (
            <a key={t.hash} href={`https://preprod.cardanoscan.io/transaction/${t.hash}`} target="_blank" rel="noreferrer">
              {t.label} {t.hash.slice(0, 8)}…
            </a>
          ))}
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">How it works</h2>
        <div className="steps">
          {STEPS.map((s) => (
            <div key={s.n} className="step">
              <span className="step-n">{s.n}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section alt">
        <h2 className="section-title">Rules your customers can verify</h2>
        <p className="section-sub">Every limit is enforced by on-chain scripts, not by our servers or our promises.</p>
        <div className="grid4">
          {GUARANTEES.map((g) => (
            <div key={g.title} className="feature">
              <div className="feature-icon">✓</div>
              <h3>{g.title}</h3>
              <p>{g.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section split">
        <div>
          <span className="eyebrow">For developers</span>
          <h2>Three calls from checkout to collection</h2>
          <p className="muted">
            A TypeScript SDK that runs in the browser and in Node, a CLI, and a keeper service that collects due payments
            on a schedule. Every transaction is built with MeshJS against the contracts-library smart wallet.
          </p>
          <a className="btn ghost" href="https://github.com/Minhcardanian/pullpay" target="_blank" rel="noreferrer">
            Read the docs on GitHub →
          </a>
        </div>
        <pre className="code">
          <code>{`const pullpay = new PullPay({ provider, network, networkId });

// merchant
const offer = makeOffer(profile, {
  id: "pro", price: 15_000_000n,
  intervalMs: 30 * DAY, trialMs: 7 * DAY, periods: 12,
});

// customer
const { built } = await pullpay.subscribe(wallet, offer, 50_000_000n);

// merchant, every period
for (const s of await pullpay.states({ merchantKeyHash }))
  if (chargeStatus(s, now).ok)
    await submit(await pullpay.charge(wallet, profile, s));`}</code>
        </pre>
      </section>

      <section className="section alt">
        <h2 className="section-title">Simple pricing</h2>
        <p className="section-sub">The protocol is open source. You pay a 1% fee on collected volume, plus hosted tooling if you want it.</p>
        <div className="pricing">
          <div className="price-card">
            <h3>Starter</h3>
            <div className="price">Free</div>
            <ul>
              <li>Up to 25 subscribers</li>
              <li>Hosted checkout and dashboard</li>
              <li>CLI and SDK</li>
            </ul>
          </div>
          <div className="price-card featured">
            <span className="badge">Most popular</span>
            <h3>Growth</h3>
            <div className="price">
              ₳ 100 <small>/ month</small>
            </div>
            <ul>
              <li>Up to 1,000 subscribers</li>
              <li>Hosted keeper, automatic collection</li>
              <li>Webhooks and accounting export</li>
            </ul>
          </div>
          <div className="price-card">
            <h3>Scale</h3>
            <div className="price">
              ₳ 500 <small>/ month</small>
            </div>
            <ul>
              <li>Unlimited subscribers</li>
              <li>Priority support</li>
              <li>Stablecoin plans (coming)</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="section narrow-section">
        <h2 className="section-title">Questions</h2>
        <div className="faq">
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="cta-band">
        <h2>Start billing in ADA today</h2>
        <p>Create a plan and share your first checkout link in under a minute.</p>
        <a className="btn light lg" href={href("merchant")}>
          Open the merchant dashboard
        </a>
      </section>
    </div>
  );
}
