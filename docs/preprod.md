# pullpay on preprod

## Setup

1. Make sure no devnet connection is in `.env` (`INDEXER_URL` blank) and `CARDANO_NETWORK=preprod`.
2. Put a throwaway test wallet's `MNEMONIC` in `off-chain/.env.local` (merchant) and in
   `off-chain/.env.subscriber.local` (subscriber). Both files are gitignored. No provider key is needed:
   the CLI uses Koios's free public API unless `BLOCKFROST_PROJECT_ID`, `DEMETER_API_KEY` or
   `KOIOS_TOKEN` is set.
3. Fund either address from the [preprod faucet](https://docs.cardano.org/cardano-testnets/tools/faucet);
   `just preprod-demo` shares the ADA with the other wallet.
   `just -f off-chain/Justfile dev` prints the address and balance (prefix it with
   `PULLPAY_ENV=.env.subscriber.local` for the subscriber).

## Demo run

One command runs everything and records the transactions below:

```bash
just preprod-demo
```

Or step by step:

```bash
cd off-chain
just merchant-init "pullpay demo"
just offer demo 5 600 60 12
PULLPAY_ENV=.env.subscriber.local just subscribe 30
just charge            # after the 60 s trial
PULLPAY_ENV=.env.subscriber.local just cancel <walletHash>
```

## Transactions

Recorded on preprod on 2026-12-11 with keyless Koios. Plan `demo`: 5 ADA every 2 minutes, a 60 s trial, 12 periods.
Deposit 30 ADA.

| Step | Transaction |
|---|---|
| Fund the subscriber test wallet (faucet ADA shared) | [`fb5993e2b35f921b…`](https://preprod.cardanoscan.io/transaction/fb5993e2b35f921b92f57f0a1605e72d9b66a14d0b492d5ea1d2072dca93f486) |
| Merchant settings launch (WalletConfig `[merchant], 1`) | [`f4073155d64f1fce…`](https://preprod.cardanoscan.io/transaction/f4073155d64f1fce063857d99cf8a5627e7f1fa3a86e9ae33cf3310fd8e7cb65) |
| Subscribe: wallet NFT minted, 3 spender scripts registered, notice posted, 30 ADA deposited | [`146ac8b8df087831…`](https://preprod.cardanoscan.io/transaction/146ac8b8df08783187d07917d78264ccad10c66e016b04191880fe18846de2fc) |
| Charge, period 1: 5 ADA pulled by the merchant | [`3f23c0a3789e7a48…`](https://preprod.cardanoscan.io/transaction/3f23c0a3789e7a48ca566cd0a95b7161e19246a64a2ea61b5e38a99f742ad33c) |
| Charge, period 2: 5 ADA pulled by the merchant | [`19b74f4cbcc6b23e…`](https://preprod.cardanoscan.io/transaction/19b74f4cbcc6b23ee1710285e8e7d1b0e5eb0bffaa853daed66f660d469a28dc) |

| Object | Value |
|---|---|
| Subscription wallet (script hash) | `1f388f5d6a7df4abbd1df8c57165be860c593aa2a0c91f5bb7346e57` |
| Subscription wallet address (subscriber's stake key kept) | `addr_test1zq0n3r6adf7lf2aarhuv2ut9h6rqckf652svj86mku6xu4mcdy2qkdn7x92lqx63z2xef7gsqc7vmpnepj7q4skz9yvq6afqwn` |
| Registry address | `addr_test1wplwxwujdq6t6lvc8j5agv7wurxpjx8dt094779t09whq4chqhwe6` |
| Merchant settings seed | `fb5993e2…#1` |

After the two charges the wallet holds 20 ADA. The mandate ended at 09:43 UTC, so nothing more can be pulled.

Merchant profile, which you can import in the app under Merchant → Restore an existing account:

```json
{
  "name": "pullpay demo",
  "keyHash": "12184568302d86d75ebbb7c26570204dfdc24e0b035978e37edff740",
  "payoutAddress": "addr_test1qqfps3tgxqkcd467hwmuyetsypxlmsjwpvp4j78r0m0lws9zpzyfm0pdpskr4y2tdrx464ldf5c6y2tucf9wyvzff6yq3jk5te",
  "settingsSeed": { "txHash": "fb5993e2b35f921b92f57f0a1605e72d9b66a14d0b492d5ea1d2072dca93f486", "outputIndex": 1 }
}
```
