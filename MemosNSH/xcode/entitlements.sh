#!/bin/bash
# The Mac app's entitlements from nsh.json, where Memos.xcodeproj looks for them. Run it once before building the Mac
# app from Xcode, and again when they change; Xcode Cloud does (`ci_scripts/ci_post_clone.sh`).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
plutil -extract macos.entitlements xml1 -o build/macos.entitlements ../nsh.json
