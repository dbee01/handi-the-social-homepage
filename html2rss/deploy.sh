#!/usr/bin/env bash
# deploy.sh — build html2rss (rss-gen) and package a standalone production
# bundle for the html2rss.handihomepage.com Hostinger Node.js app.
#
# Next.js `output: "standalone"` emits a self-contained server under
# `.next/standalone`, but it does not copy the static assets (`.next/static`)
# or a `public/` dir. This script assembles the two into a single folder and
# zips it, ready to upload via Hostinger's Node.js deploy.
#
# Usage:
#   bash deploy.sh            # build + package html2rss.zip in this folder
#   bash deploy.sh --no-zip   # build + assemble <out>/ but skip zipping
#
# Env vars used at runtime (set these in Hostinger's env editor, NOT here):
#   PORT, HOST, DATA_DIR, UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN,
#   BROWSER_WS_ENDPOINT, BROWSER_WS_MODE, CORS_ORIGIN, ...

set -euo pipefail
cd "$(dirname "$0")"

OUT="html2rss-deploy"
NO_ZIP=0
for arg in "$@"; do
  [ "$arg" = "--no-zip" ] && NO_ZIP=1
done

echo "==> Building (npm run build)…"
npm run build

echo "==> Assembling standalone bundle in $OUT/…"
rm -rf "$OUT"
mkdir -p "$OUT"

# 1. Standalone server (self-contained, includes its own node_modules).
cp -r .next/standalone/. "$OUT/"

# 2. Static assets referenced at runtime (JS/CSS bundles, images).
mkdir -p "$OUT/.next"
cp -r .next/static "$OUT/.next/static"

# 3. public/ assets if present (this repo currently ships none).
if [ -d public ]; then
  cp -r public "$OUT/public"
fi

if [ "$NO_ZIP" -eq 1 ]; then
  echo "==> Done (zip skipped). Run the server with:"
  echo "    HOST=127.0.0.1 PORT=3000 node $OUT/server.js"
  exit 0
fi

ZIP="html2rss.zip"
rm -f "$ZIP"
# zip from inside $OUT so the archive root is the app, not ./$OUT/.
( cd "$OUT" && zip -qr "../$ZIP" . )
echo "==> Wrote $ZIP (npm start target: node server.js)"
echo "    Upload this zip via Hostinger's Node.js deploy for html2rss.handihomepage.com."
