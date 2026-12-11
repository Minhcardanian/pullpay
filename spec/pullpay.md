# pullpay: recurring pull payments

pullpay gives Cardano a direct debit. A subscriber authorizes a merchant once, and the merchant then
pulls a fixed amount each billing period. The subscriber does not sign each payment. The subscriber's
funds stay in a wallet the subscriber owns. The chain, not the merchant, enforces how much, where to,
and when.

## Actors

| Actor | Key | Can |
|---|---|---|
| Subscriber | payment key `S` | open, top up and cancel their subscription |
| Merchant | payment key `M` | launch a merchant profile, publish plans, pull due payments |
| Anyone | none | top up any subscription; read the registry |

## Assets and UTxOs

| UTxO | Address | Holds | Datum |
|---|---|---|---|
| Merchant settings | contracts-library `settings` script (params: seed, `M`) | settings NFT | `SettingsDatum { current: WalletConfig { members: [M], threshold: 1 } }` |
| Subscription wallet | contracts-library `smart_wallet` (params: seed, settings policy, `"pullpay"`, admin `S`), with `S`'s stake credential | wallet NFT `"pullpay"` + deposit | `WalletDatum { spenders, depositors: [] }` |
| Notice | `subscription_registry` | 2.5 ADA | `SubscriptionNotice` |

Each subscription wallet registers three withdraw-0 spender scripts, all parameterized by the wallet's
credential and NFT name:

| Script | Origin | Parameters | Datum entry | Enforces |
|---|---|---|---|---|
| `lovelace_spending_period_limit` | contracts-library | `interval`, `max_spend = price` | `{ period, acc_spend }` | at most `price` leaves the wallet per `[k·interval, (k+1)·interval)` period |
| `full_recipient_allow_list` | contracts-library | `[payout]` | `0` | value can only leave to the payout address; no hidden outflows |
| `mandate_terms` | pullpay | `starts_at`, `ends_at` | `0` | the spend's validity range lies inside `[starts_at, ends_at]`, and no native token moves |

## Validators written for pullpay

### `mandate_terms` (withdraw-0 spender script)

- `publish`:
  - `RegisterCredential`: `starts_at < ends_at`, and the script's own entry in the new wallet datum is the canonical `0`.
  - `UnregisterCredential`: the script is leaving a wallet input's datum, or is re-registered in the same transaction (library `reference_publish`).
- `withdraw`: the script's entry is `0` on both the wallet input and the wallet output (library `reference_withdraw`), and the validity range has finite bounds with `lower ≥ starts_at` and `upper ≤ ends_at`. Also, no native token class changes quantity in the wallet (library `only_allowed_assets_moved` with an empty allow list), so a merchant can only ever pull lovelace.

### `subscription_registry` (spend)

- The datum is a `SubscriptionNotice`, and the transaction is signed by `notice.subscriber`.

```
SubscriptionNotice {
  subscriber, merchant: VerificationKeyHash,
  settings_policy: PolicyId, payout: Address,
  wallet_seed: OutputReference, wallet: ScriptHash,
  plan_id: ByteArray, price, interval, starts_at, ends_at: Int,
}
```

## Transactions

1. **Launch merchant** (signed by `M`): spends a seed UTxO and mints the settings NFT. The settings output holds `WalletConfig { [M], 1 }`.
2. **Subscribe** (signed by `S`): spends the wallet seed, mints the wallet NFT and registers the three spender scripts. The wallet address carries `S`'s stake credential, so the deposit keeps earning `S`'s staking rewards; the wallet validator only checks the payment credential, and every continuation keeps the same address. It outputs the wallet (`deposit` + NFT, datum with period state `{0, 0}`) and a notice at the registry. `starts_at = now + trial` and `ends_at = starts_at + periods · interval`.
3. **Charge** (signed by `M`): spends the wallet (`Spend`), reads the merchant settings as a reference input, invokes the three spender scripts, pays `price` to the payout address and returns the rest to the wallet. The period state advances to `{period_end(lower), acc + price}`. The validity window is `[now, min(now + 10 min, period_end, ends_at)]`.
4. **Top up** (anyone): `Deposit` with an unchanged datum and added lovelace.
5. **Cancel** (signed by `S`): `Close` burns the wallet NFT and unregisters the three scripts. The deposits are refunded. The same transaction spends the notice. Everything returns to `S`.

## Invariants

1. Only `M` can pull, because the wallet's M-of-N floor is `[M], 1`.
2. At most `price` lovelace leaves a wallet per billing period, whatever the number of transactions.
3. Pulled value can only go to the payout address committed at subscribe time, and it is only lovelace. Native tokens in the wallet can only leave on cancel.
4. Nothing can be pulled before `starts_at` (the trial) or after `ends_at` (expiry).
5. Only `S` can cancel. Cancelling returns the whole balance, the script deposits and the notice's ADA.
6. The merchant cannot change the terms of an existing subscription. Every term is a script parameter, and changing a parameter changes the script hash the wallet datum names.
7. Merchants learn about subscriptions only through notices. A notice is untrusted: off-chain code re-derives the wallet hash from the notice and checks that the wallet delegates to exactly the expected spender scripts, with no depositors. Notices that fail either check are skipped, and one bad notice never hides the others.

## Known limits

- **Merchant settings.** `M` governs its own settings UTxO and could propose to add members. The spender scripts still bound every spend (invariants 2 to 4), so that cannot raise the amount, change the recipient or extend the window.
- **Subscriber permissions.** `S`, as admin, can rewrite the spender scripts through `UpdatePermissions`. This only weakens protections that exist for `S`. The merchant is protected the way a card network protects it: a failed charge means the subscription lapses.
- **Period alignment.** Billing periods align to multiples of `interval` since the POSIX epoch, not to the subscription's start date.
- **Pre-release library.** contracts-library is pre-audit (v0.x). Its pinned versions are `contracts-library-aiken v0.1.0` and `@contracts-library/meshjs 0.2.0`.
