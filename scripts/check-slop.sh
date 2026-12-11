#!/usr/bin/env bash
# Fails on em or en dashes in tracked text, and on code findings from unslop
# (dead code, clones, duplication, empty catch blocks).
set -euo pipefail
cd "$(dirname "$0")/.."
export LC_ALL=C.UTF-8

# Built from bytes so this file does not match itself.
dashes=$(printf '\xe2\x80\x94|\xe2\x80\x93')
if hits=$(git ls-files -z | grep -zvE '(package-lock\.json|aiken\.lock|\.png|\.pdf)$' | xargs -0 grep -nE "$dashes"); then
  echo "Em or en dashes found; use a colon, comma, parentheses or a new sentence:" >&2
  echo "$hits" >&2
  exit 1
fi
echo "✓ no em or en dashes"

npx --yes unslop@0.1.7 \
  --fail-on dead-code,exact-clone,near-clone,duplication,empty-catch \
  off-chain/src frontend/src frontend/e2e scripts devnet
echo "✓ unslop code scan passed"
