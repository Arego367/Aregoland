#!/bin/bash
# App Store pictures in WebKit at Apple's sizes (3375w) — store-shots.cjs.
#   kz-device mac start <folder> store-shots [scene,scene,…]   (scenes: start, a tile id, or tile:Row_text — the door allows no space, _ stands for one)
set -u
work="$HOME/kz/store-shots"
mkdir -p "$work" && cd "$work" || exit 2
[ -f package.json ] || echo '{"private":true}' >package.json
npm install --no-audit --no-fund --silent playwright@latest >/dev/null 2>&1 || { echo "npm install playwright failed"; exit 2; }
npx --yes playwright install webkit >/dev/null 2>&1 || echo "playwright install webkit: failed (going on with what is there)"
cp "$KZ_SRC/devices/store-shots.cjs" "$work/"
node "$work/store-shots.cjs" "$KZ_RESULT" "${1:-start}"
