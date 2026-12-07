# Memos for iOS, iPadOS and macOS, in Rust with Rune

A rewrite of the SwiftUI app as one Rust codebase drawn by [Rune](https://github.com/anomalyco/rune).
The same binary runs as a native macOS app and a native iOS/iPadOS app; the SwiftUI app in the
rest of this repository is untouched.

| Crate | What it holds |
| --- | --- |
| [`crates/memos-core`](crates/memos-core) | No UI. Connect-JSON client for `memos.api` (26.x, `main`) and 0.31's `memos.api.v1`, with the dialect translation, token refresh through the `memos_refresh` cookie, the offline store, the outbox and the sync engine (conflict splitting, chunked attachment uploads, backlinks). |
| [`crates/memos-app`](crates/memos-app) | The Rune app: sign-in (password or access token) or an on-device library, the timeline with composer, search and quick filters, Explore, Archive, Tags, memo detail with editing, links, reactions and comments, and Settings. Wide windows (macOS, iPad) get a sidebar split view; narrow ones (iPhone) a tab bar. |

## Rune pin

Rune is pinned to one `dev` revision in [`Cargo.toml`](Cargo.toml). Every Rune line — the
dependencies and the whole `[patch.crates-io]` list — uses the same URL and `rev`. To bump:

```sh
git -C path/to/rune fetch && git -C path/to/rune show <rev>:Cargo.toml > /tmp/rune-Cargo.toml
# update rev everywhere and copy Rune's [patch.crates-io] list, then
cargo check && python3 scripts/check_rune_pins.py --rune-manifest /tmp/rune-Cargo.toml
```

## Run

```sh
cargo run -p memos-app                 # macOS, from source
scripts/mac-app.sh                     # release build, installed to ~/Applications/Memos.app
scripts/ios-app.sh --install           # iOS Simulator (needs rustup target aarch64-apple-ios-sim)
scripts/ios-app.sh --target device --release --sign "Apple Development: …" \
    --provisioning-profile path/to.mobileprovision
```

Both scripts use the bundlers that ship with the pinned Rune revision (`scripts/mac-app`,
`scripts/ios-app`). The iOS bundle adds ATS exceptions so plain-HTTP servers on a LAN work.

The session's credentials live in the Keychain. A build that can't write the Keychain (an
ad-hoc-signed Simulator build) keeps them in `session.json` (mode 0600) inside the app's own data
directory instead. `MEMOS_DATA_DIR` moves the data directory; `MEMOS_SERVER` prefills sign-in.

Keyboard: ⌘N new memo, ⌘F search, ⌘R sync (⇧⌘R full compare), ⌘↩ save, ⌘, Settings,
⇧⌘B sidebar, Esc back.

## Check it

```sh
cargo test --workspace                                   # unit tests + on-device UI flow
MEMOS_TEST_SERVER=http://localhost:5230 cargo test --workspace   # also against a server
target/debug/memos --list-scenes                         # headless scenes
target/debug/memos --scene memos --snap out.png --size 393x852 --scale 2
```

The server tests expect the seed from `../scripts/seed_dev_server.py` (see the main README for
running a local server; use the `v0.31.0` tag on another port to test the 0.31 dialect). They
cover offline create, edits, archive and delete, pulls from another device, deletions found by
the full compare, text-conflict splitting, attachment uploads, links and backlinks, and the
app's own sign-in → write → comment → delete flow.

## Not yet ported

Widgets, the Share Extension, App Intents/Shortcuts, Spotlight, Control Center controls, voice
memos and transcription, camera and document scanning, on-device photo search (MobileCLIP),
LaTeX outside fenced `math` blocks, Spaces management, Inbox, share links, saved views, SSO
sign-in, localization (only English), and the Library hub (heatmap, places map).
