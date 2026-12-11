#!/usr/bin/env bash
# Run the pullpay flow on preprod with the two wallets in off-chain/.env.local
# (merchant) and off-chain/.env.subscriber.local (subscriber), and record the
# transactions in docs/preprod.md.
set -euo pipefail
cd "$(dirname "$0")/../off-chain"

if grep -qE '^INDEXER_URL=.+' ../.env; then
  echo "A devnet is configured in .env (INDEXER_URL). Run 'just -f devnet/Justfile clean' first." >&2
  exit 1
fi
for f in .env.local .env.subscriber.local; do
  grep -qE '^MNEMONIC=.+' "$f" || { echo "$f needs MNEMONIC (a funded preprod test wallet)" >&2; exit 1; }
done

sub() { PULLPAY_ENV=.env.subscriber.local npx tsx src/cli.ts "$@"; }
hash() { grep -oE '[0-9a-f]{64}' | tail -1; }

npx tsx src/cli.ts status
sub status
for who in "" .env.subscriber.local; do
  if PULLPAY_ENV=${who:-.env.local} npx tsx src/cli.ts status | grep -q '^balance: 0 ADA'; then
    echo "Fund both wallets from https://docs.cardano.org/cardano-testnets/tools/faucet first." >&2
    exit 1
  fi
done

launch=$(npx tsx src/cli.ts merchant-init "pullpay demo" | tee /dev/stderr | hash)
npx tsx src/cli.ts offer demo 5 120 60 12 >/dev/null
out=$(sub subscribe 30 | tee /dev/stderr)
subscribe=$(echo "$out" | grep Subscribed | hash)
wallet=$(echo "$out" | grep -oE 'wallet [0-9a-f]{56}' | cut -c8-)
echo "Waiting out the 60 s trial…"
sleep 90
charge=$(npx tsx src/cli.ts charge | tee /dev/stderr | grep charged | hash)
npx tsx src/cli.ts list

row() { echo "| $1 | [\`${2:0:16}…\`](https://preprod.cardanoscan.io/transaction/$2) |"; }
{
  sed '/^## Transactions/,$d' ../docs/preprod.md
  echo "## Transactions"
  echo
  echo "Recorded $(date -u +%Y-%m-%dT%H:%MZ). Subscription wallet \`$wallet\`, left open as a live example."
  echo
  echo "| Step | Transaction |"
  echo "|---|---|"
  row "Merchant settings launch" "$launch"
  row "Subscribe (wallet mint + 3 spender scripts + notice)" "$subscribe"
  row "Charge (5 ADA pulled by the merchant)" "$charge"
} > ../docs/preprod.md.new
mv ../docs/preprod.md.new ../docs/preprod.md
echo "Recorded in docs/preprod.md"
