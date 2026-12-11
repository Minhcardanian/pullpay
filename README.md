# pullpay

[![CI](https://github.com/Minhcardanian/pullpay/actions/workflows/ci.yml/badge.svg)](https://github.com/Minhcardanian/pullpay/actions/workflows/ci.yml)

**App:** https://minhcardanian.github.io/pullpay/ (preprod; paste a free Demeter Blockfrost-port key on first visit) · **Pitch:** [`docs/pitch.pdf`](docs/pitch.pdf)

**Direct debit for Cardano.** Merchants pull recurring payments from their subscribers, and the
subscribers never give up custody.

Cardano has no "pull" payments: every payment needs the payer's signature, so subscriptions, SaaS
billing, memberships and payroll-style flows can't run on-chain. pullpay adds them with the
contracts-library smart wallet:

- The **subscriber** approves a plan once and funds a smart wallet that they own. The deposit keeps
  earning their staking rewards. They can top it up or cancel at any time. Cancelling refunds
  everything that hasn't been pulled.
- The **merchant** pulls the plan price once per billing period, from a dashboard or a cron job.
- The **chain** enforces the terms. The merchant can pull at most the price per period, only to its
  payout address, never during the free trial and never after the mandate expires.

Built for the **Cardano DevX Hackathon** (alwaystrue × IOG).

## Team

- Minh ([@Minhcardanian](https://github.com/Minhcardanian))

## How it works

```
merchant ──launch──▶ Settings UTxO: WalletConfig { members: [merchant], threshold: 1 }
                                   ▲ read by every subscription
subscriber ─subscribe─▶ smart wallet (admin = subscriber, NFT "pullpay", deposit)
                        spenders:  lovelace_spending_period_limit(price / interval)   ← library
                                   full_recipient_allow_list([merchant payout])       ← library
                                   mandate_terms(starts_at, ends_at), no native tokens ← pullpay
                     └─▶ notice UTxO at subscription_registry (merchant discovery)    ← pullpay
merchant ──charge──▶ Spend: price → payout, rest stays in the wallet, period state advances
subscriber ─cancel─▶ Close: NFT burned, scripts unregistered, balance + deposits + notice refunded
```

| Piece | Where |
|---|---|
| Smart wallet, Settings, period limit, recipient allow list | [contracts-library](https://github.com/input-output-hk/contracts-library) (`contracts-library-aiken` v0.1.0, `@contracts-library/meshjs` 0.2.0) |
| `mandate_terms` spender script: free trial, expiry, lovelace only | [`on-chain/validators/mandate_terms.ak`](on-chain/validators/mandate_terms.ak) |
| `subscription_registry`: notices merchants list | [`on-chain/validators/subscription_registry.ak`](on-chain/validators/subscription_registry.ak) |
| SDK: derive scripts, build every transaction, read state | [`off-chain/src/pullpay.ts`](off-chain/src/pullpay.ts) |
| CLI and keeper (scheduled collection) | [`off-chain/src/cli.ts`](off-chain/src/cli.ts) |
| Web app: product site, hosted checkout, customer portal with payment history, merchant dashboard | [`frontend/`](frontend/) |
| Specification and invariants | [`spec/pullpay.md`](spec/pullpay.md) |

The project was scaffolded with `cardano-init -n pullpay --contracts-library -d yaci` (the first
commit).

## Quick start

Requirements: [`just`](https://just.systems), Aiken 1.1.24, Node 22, and Yaci DevKit for the devnet
tests (`npm i -g @bloxbean/yaci-devkit@0.12`). Running `npx cardano-init doctor` checks all of them.

```bash
just build   # on-chain blueprint, off-chain SDK, frontend bundle
just test    # Aiken tests, SDK unit tests, then the end-to-end suite on an ephemeral devnet
```

### Run the app on preprod

```bash
cp frontend/.env.example frontend/.env.local   # set VITE_DEMETER_API_KEY (a Demeter Blockfrost port key or URL)
just frontend                                  # http://localhost:5173
```

Connect a CIP-30 wallet (Lace, Eternl, …) set to preprod. Then:

1. **Merchant** tab: launch a merchant profile, create a plan and copy the checkout link.
2. Open the link with another wallet: **Subscribe** with a deposit.
3. After the trial, **Merchant → Collect** pulls the due payments.
4. **My subscriptions**: top up or cancel.

### Run the app locally, without a browser wallet

```bash
just -f devnet/Justfile dev        # terminal 1: local devnet
just frontend-devnet               # terminal 2: app with funded burner wallets
```

Use one browser tab as the merchant and another as the subscriber. Each tab gets its own burner
wallet.

### CLI

```bash
cp off-chain/.env.example off-chain/.env.local   # MNEMONIC; provider key optional (keyless Koios by default)
just -f off-chain/Justfile merchant-init "Acme"
just -f off-chain/Justfile offer pro 5 2592000 604800 12      # 5 ADA / 30 days, 7-day trial, 12 periods
PULLPAY_ENV=.env.subscriber.local just -f off-chain/Justfile subscribe 20
just -f off-chain/Justfile charge                             # pull everything that is due
just -f off-chain/Justfile keeper 60                          # or keep collecting, every 60 s
PULLPAY_ENV=.env.subscriber.local just -f off-chain/Justfile cancel <walletHash>
```

## Deployment (preprod)

| Script | Hash / address |
|---|---|
| `subscription_registry` | hash `7ee33b926834bd7d983ca9d433cee0cc1918ed5bcb5f78ab795d7057` · address `addr_test1wplwxwujdq6t6lvc8j5agv7wurxpjx8dt094779t09whq4chqhwe6` |
| `mandate_terms` (unapplied) | `06e62ac5763215eea3160c17e7656b2693f177268ceb68475510af8d` |

`mandate_terms`, the smart wallet and its library spender scripts are parameterized per
subscription. Each subscription therefore has its own script hashes, derived from the notice (see
`spenderScripts` in the SDK).

**Live on preprod:** a merchant launch, a subscription and two recurring 5 ADA pulls are recorded in
[`docs/preprod.md`](docs/preprod.md), with explorer links. `just preprod-demo` runs the whole flow
again.

## Tests

- **On-chain** (`aiken check`): 20 tests on the trial and expiry edges, unbounded validity ranges,
  tampered datum entries, native-token pulls, out-of-band unregistration and registry authorization,
  plus a property test over random windows.
- **Off-chain unit tests** (vitest): offer encoding, period maths, charge eligibility, and notice and
  datum round-trips. Notice verification rejects forged wallets.
- **Browser end-to-end** (`just -f frontend/Justfile e2e`, Playwright): two burner-wallet sessions
  drive the production build through launch → checkout → subscribe → collect → top up → cancel.
- **End-to-end on Yaci devnet**: merchant launch → subscribe → trial refused → a native token is
  deposited → payout to another address rejected by the allow list → pulling the token rejected by
  `mandate_terms` → charge → second charge in the same period rejected by the period-limit script →
  top up → cancel with full refund, token included. Each attack is asserted against the hash of the
  script that must reject it.

Code hygiene: `just slop` fails on em or en dashes and runs the
[unslop](https://www.npmjs.com/package/unslop) code scan (dead code, clones, empty catch blocks).
Both run in CI.

## Business model

The protocol is free. Revenue comes from a 1% fee taken out of each pull, and a merchant SaaS offering a hosted keeper,
dashboard, webhooks and accounting export. Measured network fees: launch 0.31 ADA, subscribe 0.86 ADA,
charge 0.92 ADA (paid by the merchant) and cancel 0.84 ADA. The model, an illustrative scenario and the
roadmap are in [`docs/pitch.pdf`](docs/pitch.pdf).

## Roadmap

- Lower the charge fee: per-wallet reference scripts and batching several pulls into one transaction.
- Protocol fee output and stablecoin plans (USDM, iUSD).
- Merchant webhooks, a checkout widget, and e-commerce plugins.
- An audit together with the contracts-library release, then mainnet.

## Security notes

The contracts-library is pre-release and unaudited, and so is pullpay. `spec/pullpay.md` lists the
invariants and known limits: periods are epoch-aligned, the subscriber can rewrite their own
protections, and so on. Mainnet use needs an audit.

## License

Apache-2.0
