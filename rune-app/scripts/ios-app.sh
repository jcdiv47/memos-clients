#!/usr/bin/env bash
# Builds Memos.app for iOS with Rune's own bundler (scripts/ios-app at the pinned Rune rev),
# then adds what Memos needs on top of Rune's default Info.plist.
#
#   rune-app/scripts/ios-app.sh                 # Simulator, debug
#   rune-app/scripts/ios-app.sh --release --install
#   rune-app/scripts/ios-app.sh --target device --release --sign "Apple Development: …" \
#       --provisioning-profile path/to.mobileprovision
#
# Extra arguments pass through to Rune's ios-app (see its --help).
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
cd "$HERE"

TARGET=sim
PROFILE=debug
INSTALL=0
SIGN="-"
PASS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --target) TARGET="$2"; PASS+=("$1" "$2"); shift 2 ;;
    --release) PROFILE=release; PASS+=("$1"); shift ;;
    --install) INSTALL=1; shift ;;
    --sign) SIGN="$2"; shift 2 ;;
    *) PASS+=("$1"); shift ;;
  esac
done

case "$TARGET" in
  sim) RUST_TARGET=aarch64-apple-ios-sim ;;
  sim-x86_64) RUST_TARGET=x86_64-apple-ios-sim ;;
  device) RUST_TARGET=aarch64-apple-ios ;;
  *) echo "unknown --target $TARGET" >&2; exit 2 ;;
esac

META="$(cargo metadata --format-version 1 --manifest-path "$HERE/Cargo.toml")"
TARGET_DIR="$(printf '%s' "$META" | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')"
RUNE_MANIFEST="$(printf '%s' "$META" | python3 -c 'import json,sys; print(next(p["manifest_path"] for p in json.load(sys.stdin)["packages"] if p["name"]=="rune"))')"
RUNE_ROOT="$(cd "$(dirname "$RUNE_MANIFEST")/../.." && pwd)"

CARGO_FLAGS=(-p memos-app --bin memos --target "$RUST_TARGET")
[ "$PROFILE" = release ] && CARGO_FLAGS+=(--release)
IPHONEOS_DEPLOYMENT_TARGET=17.0 cargo build "${CARGO_FLAGS[@]}"

OUT="$TARGET_DIR/ios/memos/$RUST_TARGET/$PROFILE"
"$RUNE_ROOT/scripts/ios-app" \
  --binary "$TARGET_DIR/$RUST_TARGET/$PROFILE/memos" \
  --package memos-app --bin memos --name Memos --display-name Memos \
  --bundle-id "${MEMOS_BUNDLE_ID:-dev.jcdiv47.memos.rune}" \
  --deployment-target 17.0 \
  --icon "$REPO/Memos/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png" \
  --out "$OUT" --no-sign \
  ${PASS[@]+"${PASS[@]}"}

APP="$OUT/Memos.app"
[ -d "$APP" ] || { echo "bundling failed; rerun Rune's ios-app for details" >&2; exit 1; }
PLIST="$APP/Info.plist"
pb() { /usr/libexec/PlistBuddy -c "$1" "$PLIST" >/dev/null 2>&1 || true; }
# Self-hosted servers often speak plain HTTP on a LAN.
pb "Delete :NSAppTransportSecurity"
pb "Add :NSAppTransportSecurity dict"
pb "Add :NSAppTransportSecurity:NSAllowsArbitraryLoads bool true"
pb "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true"
pb "Add :NSPhotoLibraryUsageDescription string Memos attaches the photos you pick to your memos."
pb "Add :CFBundleURLTypes array"
pb "Add :CFBundleURLTypes:0 dict"
pb "Add :CFBundleURLTypes:0:CFBundleURLSchemes array"
pb "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string memos"

if [ "$TARGET" = device ] && [ "$SIGN" = "-" ]; then
  echo "Built $APP (unsigned; pass --sign for a device)"
else
  codesign --force --sign "$SIGN" --timestamp=none "$APP"
  echo "Built $APP"
fi

if [ "$INSTALL" = 1 ]; then
  xcrun simctl install booted "$APP"
  echo "Installed $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$PLIST")"
fi
