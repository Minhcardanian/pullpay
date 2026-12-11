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
just offer demo 5 120 60 12
PULLPAY_ENV=.env.subscriber.local just subscribe 30
just charge            # after the 60 s trial
PULLPAY_ENV=.env.subscriber.local just cancel <walletHash>
```

## Transactions

| Step | Transaction |
|---|---|
| Merchant settings launch | _pending_ |
| Subscribe | _pending_ |
| Charge | _pending_ |
