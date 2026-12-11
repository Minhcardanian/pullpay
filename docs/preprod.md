# pullpay on preprod

## Setup

1. Make sure no devnet connection is in `.env` (`INDEXER_URL` blank) and `CARDANO_NETWORK=preprod`.
2. `off-chain/.env.local` (merchant) and `off-chain/.env.subscriber.local` (subscriber), both gitignored:

   ```
   BLOCKFROST_PROJECT_ID=preprod...
   MNEMONIC=<throwaway test wallet>
   ```

3. Fund both addresses from the [preprod faucet](https://docs.cardano.org/cardano-testnets/tools/faucet).
   `just -f off-chain/Justfile dev` prints each wallet's address (prefix with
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
