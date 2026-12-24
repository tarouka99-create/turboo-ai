#!/usr/bin/env bash
# Start TuRbOoO AI. Loads .env when present, then runs the zero-dependency server.
set -euo pipefail
cd "$(dirname "$0")"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

export TURBOO_PORT="${TURBOO_PORT:-4181}"
exec node --disable-warning=ExperimentalWarning server.js
