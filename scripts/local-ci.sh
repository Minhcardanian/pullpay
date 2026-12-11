#!/usr/bin/env bash
# The GitHub CI pipeline, run locally: build and every test (with the
# ephemeral devnet), then the browser end-to-end on a fresh devnet.
set -euo pipefail
cd "$(dirname "$0")/.."

restore_env() { git checkout -q -- .env 2>/dev/null || true; }
stop_devnet() { just -f devnet/Justfile clean >/dev/null 2>&1 || true; restore_env; }
trap stop_devnet EXIT

echo "▶ ci · job test"
stop_devnet
just slop
just build
just test
restore_env

echo "▶ ci · job app-e2e"
log=$(mktemp)
(cd devnet && nohup yaci-devkit up --enable-yaci-store >"$log" 2>&1 &)
for _ in $(seq 1 100); do curl -sf http://localhost:8080/api/v1/blocks/latest >/dev/null && break; sleep 3; done
curl -sf http://localhost:8080/api/v1/blocks/latest >/dev/null || { echo "devnet did not start; see $log" >&2; exit 1; }

if [ -z "${CHROMIUM_PATH:-}" ]; then
  CHROMIUM_PATH=$(ls -d "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell 2>/dev/null | tail -1 || true)
  export CHROMIUM_PATH
fi
just -f frontend/Justfile e2e
echo "✓ local CI passed"
