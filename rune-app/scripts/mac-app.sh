#!/usr/bin/env bash
# Builds Memos for macOS (release), bundles it with Rune's installer (scripts/mac-app at the
# pinned Rune rev) and installs it to ~/Applications/Memos.app, replacing a running copy.
#
#   rune-app/scripts/mac-app.sh
#
# MAC_APP_SIGN picks a signing identity (ad-hoc by default).
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
cd "$HERE"

META="$(cargo metadata --format-version 1 --manifest-path "$HERE/Cargo.toml")"
TARGET_DIR="$(printf '%s' "$META" | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')"
RUNE_MANIFEST="$(printf '%s' "$META" | python3 -c 'import json,sys; print(next(p["manifest_path"] for p in json.load(sys.stdin)["packages"] if p["name"]=="rune"))')"
RUNE_ROOT="$(cd "$(dirname "$RUNE_MANIFEST")/../.." && pwd)"

MACOSX_DEPLOYMENT_TARGET=13.0 cargo build --release -p memos-app --bin memos

# The app icon as .icns, from the iOS app's 1024-point PNG.
ICONSET="$TARGET_DIR/Memos.iconset"
rm -rf "$ICONSET" && mkdir -p "$ICONSET"
SRC="$REPO/Memos/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png"
for size in 16 32 128 256 512; do
  sips -z $size $size "$SRC" --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$SRC" --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$TARGET_DIR/Memos.icns"

"$RUNE_ROOT/scripts/mac-app" \
  --name Memos \
  --id "${MEMOS_BUNDLE_ID:-dev.jcdiv47.memos.rune}" \
  --exe memos \
  --bin "$TARGET_DIR/release/memos" \
  --icon "$TARGET_DIR/Memos.icns" \
  --scheme memos \
  "$@"
