# pullpay tasks. build, test and clean cover every component; long-running
# modes live in each component's Justfile (`just -f <dir>/Justfile --list`).

default:
    @just --list

# --- On-chain (Aiken) ---
build-on-chain:
    @echo '{{BOLD + CYAN}}▶ on-chain · building · Aiken{{NORMAL}}'
    @just -f on-chain/Justfile build

test-on-chain:
    @echo '{{BOLD + CYAN}}▶ on-chain · testing · Aiken{{NORMAL}}'
    @just -f on-chain/Justfile test

# --- Off-chain (MeshJS) ---
build-off-chain:
    @echo '{{BOLD + CYAN}}▶ off-chain · building · MeshJS{{NORMAL}}'
    @just -f off-chain/Justfile build

test-off-chain:
    @echo '{{BOLD + CYAN}}▶ off-chain · testing · MeshJS{{NORMAL}}'
    @just -f off-chain/Justfile test

# --- Devnet (Yaci DevKit) ---
test-integration:
    @echo '{{BOLD + CYAN}}▶ devnet · integration test · Yaci DevKit{{NORMAL}}'
    @just -f devnet/Justfile test

# --- Frontend (Vite + React) ---
# Serve the app against preprod (key in frontend/.env.local).
frontend:
    @just -f frontend/Justfile dev

# Serve the app against a running local devnet, with burner wallets.
frontend-devnet:
    @just -f frontend/Justfile devnet

# --- Hygiene ---
# Em-dash gate and the unslop code scan (also runs in CI).
slop:
    @scripts/check-slop.sh

# --- CI ---
# Everything GitHub CI runs, locally (run it before pushing).
ci:
    @scripts/local-ci.sh

# --- Preprod ---
# Run the whole flow on preprod and record the transactions (see docs/preprod.md).
preprod-demo:
    @scripts/preprod-demo.sh

# --- Aggregate tasks ---
build: build-on-chain build-off-chain
    @echo '{{BOLD + CYAN}}▶ frontend · building · Vite{{NORMAL}}'
    @just -f frontend/Justfile build
    @echo '{{BOLD + GREEN}}✓ Build complete{{NORMAL}}'

# Build the blueprint first (consumers read ../blueprint/plutus.json), then run
# each component's tests in role order. A fullstack `protocol` component is the
# blueprint producer, so it builds and tests first.
test: build-on-chain test-on-chain test-off-chain test-integration
    @echo '{{BOLD + BLACK + BG_GREEN}}  ✓  All tests passed  {{NORMAL}}'

clean:
    just -f on-chain/Justfile clean
    just -f off-chain/Justfile clean
    just -f devnet/Justfile clean
    just -f frontend/Justfile clean
    rm -f blueprint/plutus.json
    @echo '{{BOLD + GREEN}}✓ Clean complete{{NORMAL}}'
