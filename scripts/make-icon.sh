#!/bin/bash
# Turns the app icon into a macOS .icns file.
#   bash scripts/make-icon.sh <output.icns>
# Uses scripts/launcher/icon.png (1024px, transparent corners) when present; otherwise renders
# scripts/launcher/icon.svg with Quick Look (which fills the corners with white).
set -euo pipefail
PROJECT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$PROJECT/build/icon.icns}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
if [ -f "$PROJECT/scripts/launcher/icon.png" ]; then
  cp "$PROJECT/scripts/launcher/icon.png" "$WORK/icon.svg.png"
else
  qlmanage -t -s 1024 -o "$WORK" "$PROJECT/scripts/launcher/icon.svg" >/dev/null 2>&1
fi
mkdir -p "$WORK/icon.iconset" "$(dirname "$OUT")"
for s in 16 32 128 256 512; do
  sips -z $s $s "$WORK/icon.svg.png" --out "$WORK/icon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$WORK/icon.svg.png" --out "$WORK/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$WORK/icon.iconset" -o "$OUT"
cp "$WORK/icon.svg.png" "$(dirname "$OUT")/icon.png"
echo "Wrote $OUT"
