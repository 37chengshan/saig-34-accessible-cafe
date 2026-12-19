#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
[ -d node_modules ] || npm install --prefer-offline --no-audit --no-fund
[ -d dist ] || npm run build
exec npx vite preview --host 127.0.0.1 --port "${PORT:-4192}"
