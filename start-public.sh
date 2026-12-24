#!/usr/bin/env bash
# Runs the app + a public Cloudflare quick tunnel and prints the URL.
# The phone must stay online; the URL changes when the tunnel restarts.
set -u
cd "$(dirname "$0")"

PORT="${TURBOO_PORT:-4181}"

if ! curl -s -m 3 "http://127.0.0.1:$PORT/api/config" >/dev/null; then
  echo "starting app on :$PORT …"
  nohup node --disable-warning=ExperimentalWarning server.js > /tmp/turboo.log 2>&1 &
  sleep 2
fi

CF="${TURBOO_CLOUDFLARED:-/tmp/cloudflared}"
if [ ! -x "$CF" ]; then
  echo "downloading cloudflared …"
  curl -sSL -o "$CF" https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64
  chmod +x "$CF"
fi

pkill -f "cloudflared tunnel --url" 2>/dev/null
nohup "$CF" tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate > /tmp/cf.log 2>&1 &
for i in $(seq 1 40); do
  URL=$(grep -aoE "https://[a-z0-9-]+\\.trycloudflare\\.com" /tmp/cf.log | head -1)
  [ -n "$URL" ] && break
  sleep 1
done

echo
echo "🔗 $URL"
