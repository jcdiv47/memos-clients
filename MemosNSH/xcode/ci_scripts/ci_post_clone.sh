#!/bin/bash
# Xcode Cloud, before it builds Memos.xcodeproj: what `package.sh` needs that its machines lack (Rust and nsh), and the
# Mac app's entitlements, which Xcode reads before any build phase runs. No sudo here, so all of it goes in the home.
set -euo pipefail
cd "$(dirname "$0")/.."

# rustfmt too: the build script of nsh's JavaScript engine (quickjs-jit-sys) only gets its C names right in formatted
# bindings, which it generates for iOS. Without it the app doesn't link.
curl -fsSL --retry 3 https://sh.rustup.rs | sh -s -- -y --profile minimal --component rustfmt --target aarch64-apple-ios

# The nsh CI builds and tests with.
version=$(sed -n 's/^ *NSH_VERSION: *//p' ../../.github/workflows/ci.yml)
asset=nsh-macos-arm64.tar.gz
cd "$TMPDIR"
for file in "$asset" "$asset.sha256"; do
  curl -fsSLO --retry 3 "https://github.com/longbridge/nsh/releases/download/$version/$file"
done
shasum -a 256 -c "$asset.sha256"
tar -xzf "$asset" -C "$HOME"
"$HOME/nsh/bin/nsh" --version
cd - > /dev/null

./entitlements.sh
