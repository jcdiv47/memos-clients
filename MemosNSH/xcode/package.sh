#!/bin/bash
# The one build phase of Memos.xcodeproj: the app as `nsh package` makes it, unsigned, put where Xcode made an empty
# one. Xcode then signs it, archives it and uploads it as it would its own.
set -euo pipefail

case "$PLATFORM_NAME" in
  iphoneos) target=ios ;;
  macosx) target=macos ;;
  *) echo "error: no Memos for $PLATFORM_NAME" >&2; exit 1 ;;
esac
out="$TARGET_TEMP_DIR/nsh"
rm -rf "$out"
cd "$SRCROOT/.."
# Without Xcode's own settings (SDKROOT, the deployment targets, …), which cargo would take for the build machine's too.
env -i HOME="$HOME" USER="${USER:-}" TMPDIR="${TMPDIR:-/tmp}" DEVELOPER_DIR="$DEVELOPER_DIR" CARGO_INCREMENTAL=0 \
  PATH="$HOME/nsh/bin:$HOME/.cargo/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  nsh package --target "$target" --id "$PRODUCT_BUNDLE_IDENTIFIER" --build "${CI_BUILD_NUMBER:-1}" -o "$out"
rsync -a --delete "$out/Memos.app/" "$TARGET_BUILD_DIR/$WRAPPER_NAME/"
