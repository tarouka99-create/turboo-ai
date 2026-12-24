#!/usr/bin/env bash
# Keeps a public Cloudflare tunnel alive and records its URL in data/tunnel.log
set -u
cd "$(dirname "$0")/.."
BIN="$(dirname "$0")/cloudflared"
LOG="data/tunnel.log"
: > "$LOG"
while true; do
  "$BIN" tunnel --url http://127.0.0.1:4181 --no-autoupdate >> "$LOG" 2>&1
  echo "[$(date -Iseconds)] tunnel exited — restarting in 3s" >> "$LOG"
  sleep 3
done
