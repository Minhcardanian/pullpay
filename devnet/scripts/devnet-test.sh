# `just test` for the devnet: start a throwaway Yaci devnet, wait for its API,
# run the smoke test and the off-chain suite against it, always tear it down.
# Without yaci-devkit the tests run devnet-less and skip; with
# CARDANO_INIT_REQUIRE_DEVNET=1 a skip fails instead. Linux x64 and macOS arm64.
set -eu

API_URL="http://localhost:8080/api/v1/"
LOG=".yaci-devnet.log"
# The yaci-devkit wrapper's PID file; a later run kills the PID it names.
YACI_PIDFILE="$HOME/.yaci-cli/yaci-cli.pid"

if ! command -v yaci-devkit >/dev/null 2>&1; then
  if [ -n "${CARDANO_INIT_REQUIRE_DEVNET:-}" ]; then
    echo "✗ yaci-devkit is not installed, but CARDANO_INIT_REQUIRE_DEVNET is set."
    echo "  Install it: npm install -g @bloxbean/yaci-devkit"
    exit 1
  fi
  echo "• yaci-devkit not installed: running the test without a devnet (it will skip)."
  echo "  Install it for the full integration test:"
  echo "  npm install -g @bloxbean/yaci-devkit"
  exec node integration.test.mjs
fi

DEVNET_PID=""

any_alive() {
  for p in "$@"; do kill -0 "$p" 2>/dev/null && return 0; done
  return 1
}

process_tree() {
  ps -A -o pid= -o ppid= | awk -v root="$1" '
    { parent[$1] = $2 }
    END {
      keep[root] = 1
      do { n = 0; for (p in parent) if (!(p in keep) && (parent[p] in keep)) { keep[p] = 1; n++ } } while (n)
      for (p in keep) print p
    }'
}

# The npm CLI has no `down`, and killing only the wrapper orphans yaci-cli
# (which restarts the node). So signal the devnet's process group, or without
# one the process trees under the wrapper and yaci-cli; force after 15 s.
# Upstream: https://github.com/bloxbean/yaci-devkit/issues/220
stop_devnet() {
  [ -n "$DEVNET_PID" ] || return 0
  if kill -0 "-$DEVNET_PID" 2>/dev/null; then
    set -- "-$DEVNET_PID"
  else
    cli_pid=""
    if [ -f "$YACI_PIDFILE" ]; then
      cli_pid="$(cat "$YACI_PIDFILE")"
      ps -p "$cli_pid" -o comm= 2>/dev/null | grep -q yaci-cli || cli_pid=""
    fi
    # shellcheck disable=SC2046 # one PID per word
    set -- $(process_tree "$DEVNET_PID") ${cli_pid:+$(process_tree "$cli_pid")}
  fi
  [ "$#" -gt 0 ] || return 0
  kill -TERM "$@" 2>/dev/null || true
  waited=0
  while any_alive "$@" && [ "$waited" -lt 15 ]; do
    sleep 1
    waited=$((waited + 1))
  done
  kill -KILL "$@" 2>/dev/null || true
  # A stale PID file would make the next run kill whatever reuses that PID.
  if [ -f "$YACI_PIDFILE" ] && ! kill -0 "$(cat "$YACI_PIDFILE")" 2>/dev/null; then
    rm -f "$YACI_PIDFILE"
  fi
}

# Exit with the script's status, or 128+n for a signal (a trap's `$?` is 0 on Ctrl-C).
teardown() {
  status=${1:-$?}
  trap - EXIT INT TERM # run once, even when a signal's exit re-fires EXIT
  if [ "$status" -ne 0 ]; then
    echo "Recent devnet log:"
    tail -n 80 "$LOG" 2>/dev/null || true
  fi
  echo "Tearing down the ephemeral devnet ..."
  stop_devnet
  exit "$status"
}
trap teardown EXIT
trap 'teardown 130' INT
trap 'teardown 143' TERM

echo "Starting ephemeral Yaci devnet (logs: $LOG) ..."
# Own process group so stop_devnet can stop all of it: setsid on Linux, job
# control elsewhere (dash disables it without a terminal, as in CI).
if command -v setsid >/dev/null 2>&1; then
  nohup setsid yaci-devkit up --enable-yaci-store >"$LOG" 2>&1 &
else
  set -m 2>/dev/null
  nohup yaci-devkit up --enable-yaci-store >"$LOG" 2>&1 &
  set +m
fi
DEVNET_PID=$!

echo "Waiting for the devnet node, indexer and faucet (up to 150s) ..."
node -e "
const url = '${API_URL}blocks/latest';
const adminUrl = 'http://localhost:10000/local-cluster/api/admin/devnet/tip';
const faucetUrl = 'http://localhost:10000/local-cluster/api/addresses/topup';
// An enterprise address with an all-zero key hash. Nobody can spend from it,
// so the probe's ADA never shows up in a test wallet.
const probeAddress = 'addr_test1vqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqd9tg5t';
const deadline = Date.now() + 150000;
let firstHeight;
let chainReady = false;
let lastFaucet = 'no response';
const probe = async () => {
  try {
    if (!chainReady) {
      const [res, admin] = await Promise.all([
        fetch(url, { signal: AbortSignal.timeout(5000) }),
        fetch(adminUrl, { signal: AbortSignal.timeout(5000) }),
      ]);
      if (res.ok && admin.ok) {
        const block = await res.json();
        const { tips } = await admin.json();
        const tip = tips?.find((value) => value.nodeName === 'node-1');
        if (Number.isInteger(tip?.blockNumber) && tip.blockNumber >= 0 &&
            Number.isInteger(block.height) && block.height >= 0) {
          firstHeight ??= tip.blockNumber;
          // A 200 on the genesis tip is not readiness: wait for new blocks.
          chainReady = tip.blockNumber > firstHeight && block.height >= firstHeight;
        }
      }
    }
    // The faucet's first top-ups can fail with 500 on slow machines.
    if (chainReady) {
      const res = await fetch(faucetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: probeAddress, adaAmount: 2 }),
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) process.exit(0);
      lastFaucet = 'HTTP ' + res.status + ' ' + (await res.text());
    }
  } catch (err) {
    if (chainReady) lastFaucet = String(err);
  }
  if (Date.now() > deadline) {
    console.error(chainReady
      ? 'timed out waiting for the devnet faucet (last response: ' + lastFaucet + ')'
      : 'timed out waiting for the devnet node and indexer');
    process.exit(1);
  }
  setTimeout(probe, 3000);
};
probe();
" || { echo "✗ Devnet did not become ready."; exit 1; }

# INDEXER_URL here overrides ../.env.
INDEXER_URL="$API_URL" node integration.test.mjs

# Component suites pick up INDEXER_URL and skip without it.
for component in off-chain protocol; do
  if [ -f "../$component/Justfile" ]; then
    echo "Running $component integration tests against the devnet ..."
    INDEXER_URL="$API_URL" YACI_ADMIN_URL="http://localhost:10000" \
      just -f "../$component/Justfile" test
  fi
done
