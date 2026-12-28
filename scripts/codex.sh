#!/usr/bin/env bash
# Run from the checkout root. Each action starts in a fresh shell.
set -e
cd "$(dirname "$0")/.."
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  . "$NVM_DIR/nvm.sh" --no-use
  nvm use --silent
fi
node -e 'const [major,minor] = process.versions.node.split(".").map(Number)
if (major !== 24 || minor < 15) {
  console.error("Install Node.js 24.15+ in the 24.x series, then retry.")
  process.exit(1)
}'
export OHM_DATA_DIR="$PWD/data/codex-sample"
case "$1" in
  setup) exec make setup ;;
  preview) exec node scripts/dev.mjs --worktree ;;
  test) exec make test-fast ARGS="-n 2" ;;
  frontend) exec make test-frontend ;;
  *) echo 'Usage: bash scripts/codex.sh setup|preview|test|frontend' >&2; exit 2 ;;
esac
