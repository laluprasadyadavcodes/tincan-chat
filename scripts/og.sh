#!/bin/sh
# Rebuilds public/og.png (1200x630 link preview) from scripts/og.html with headless Chrome.
# Usage: sh scripts/og.sh [path-to-chrome]
cd "$(dirname "$0")/.." || exit 1
CHROME=${1:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
# file access lets og.html import ../public/stage.js; virtual time waits for the fonts.
"$CHROME" --headless --disable-gpu --hide-scrollbars --allow-file-access-from-files \
  --virtual-time-budget=3000 --window-size=1200,630 \
  --screenshot="$PWD/public/og.png" "file://$PWD/scripts/og.html"
