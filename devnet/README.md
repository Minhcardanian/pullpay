# Devnet (Yaci DevKit)

[Yaci DevKit](https://devkit.yaci.xyz) runs a private Cardano devnet: a local node plus the Yaci Store
indexer, which serves a Blockfrost-compatible API at `http://localhost:8080/api/v1/`. Its faucet funds test
wallets, so pullpay's end-to-end tests need no public testnet.

## Tasks

| Command | What it does |
|---|---|
| `just test` | Starts a throwaway devnet, runs `integration.test.mjs` and the off-chain suite against it, then tears it down. Skips without `yaci-devkit`. |
| `just dev` | Starts a persistent devnet and writes `INDEXER_URL`, `INDEXER_PORT` and `YACI_ADMIN_URL` into `../.env`. Ctrl-C stops it. |
| `just clean` | Stops the devnet and blanks those keys again. |

With `INDEXER_URL` set, the off-chain CLI and SDK use this devnet (Mesh's `YaciProvider`) and the faucet
funds new wallets. Without it they use a public provider for `CARDANO_NETWORK`.

## Install

```bash
npm install -g @bloxbean/yaci-devkit@0.12
```

The [DevKit docs](https://devkit.yaci.xyz/introduction) also cover the Docker distribution.
