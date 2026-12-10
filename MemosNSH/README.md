# Memos for macOS and iOS (Native Shell)

A second client for self-hosted [Memos](https://github.com/usememos/memos), written once in TSX on
[Native Shell](https://nsh.dev) **0.8** and rendered with each platform's own views: two columns on macOS (sidebar
and timeline, a memo sliding in over the timeline and going back with a two-finger swipe),
a navigation stack with the system header and a Liquid Glass capture bar on iOS. It follows the SwiftUI app (now on the
[`swift-ios`](https://github.com/jcdiv47/memos-clients/tree/swift-ios) branch) and shares its look (`theme.json` is the iOS app's asset colors) and its server support.

## What it does

- Sign in with a password (refresh-cookie rotation) or a personal access token; Memos **26.x** (`memos.api`) and
  **0.31** (`memos.api.v1`, translated as the SwiftUI app's `ServerDialect.swift` does) are detected automatically.
- Or keep memos **on this device** only, with no server.
- Timeline with pinned memos first, paging, pull to refresh (iOS), a cached first page for fast launches.
- Markdown rendering with `#tag` chips that open the tag's timeline and task boxes that check off in place.
- Files: pictures as thumbnails that open whole in a lightbox (← → step through a memo's pictures); PDFs, text, web
  pages and audio in a viewer (Office documents too on iOS); on the Mac anything else opens with its own app, and any
  file saves to Downloads. Attach with the paperclip (Photos or Files on iPhone), by pasting a picture, or by dropping
  files on the Mac's composer; files upload at once and can be removed before saving, or from a memo being edited.
- Liquid Glass on iOS 26 and macOS 26: the Mac's floating sidebar and toolbars, the iPhone's system header buttons
  and menus, the capture, compose, comment and search bars (see DESIGN.md, "Glass").
- Compose (inline with ⌘↩ on macOS, a sheet on iOS with checklist and tag buttons) with visibility, persisted drafts; edit, pin, archive / restore
  (with Undo), copy, delete (confirmed), comments.
- Spaces (Memos 26.x): All Spaces or one Space, chosen in the sidebar (macOS) or the ⋯ menu (iOS) and kept per
  account; a Space shows its members' memos too, and new memos go into it, never more open than the default.
- Tags with counts, Archive, Search, Settings (appearance, default visibility, long-memo folding), `memos://` links
  (`memo/{uid}`, `new`, `search?q=`, `tag/{tag}`, `archive`, `space/{id}`, `settings`).
- macOS: own title bar, a sidebar that steps aside in narrow windows (⌃⌘S), menu bar with shortcuts (⌘N, ⌘F, ⌘R, ⌘1–3, ⌘,), shortcuts on the open memo (⌘E, ⇧⌘P, ⇧⌘A,
  ⌘⌫, Esc / ⌘[ or a two-finger swipe right to go back), context menus, tooltips.

## Run

The app has a little Rust of its own (`ext/memos-native`: the trackpad's gesture phases for the Mac's swipe back), so
it builds with the Rust toolchain (`rustup`, plus `rustup target add aarch64-apple-ios aarch64-apple-ios-sim` for iOS).

```sh
cd MemosNSH
nsh run                    # macOS
nsh run --target ios       # iOS simulator
nsh test                   # headless tests (iOS and macOS flows against a fake server)
nsh check && nsh build     # types, then the bundler's and class checker's warnings
```

To try it against a local server, follow "Running Against a Local Memos Server" in the root README and sign in at
`http://localhost:5230` as `you` / `memos-dev`.

## Layout

| Path | What |
| --- | --- |
| `App.tsx` | The entry: window, session restore, shell by platform, links |
| `nav.ts` | Where the user is, and the intents pages call (`openMemo`, `openTag`, `compose`, …) |
| `api/` | The Connect JSON client (both dialects, token refresh) and the API's types |
| `store/` | Session, settings, and the memo store (one memo map, feeds per query, optimistic edits) |
| `ui/` | The app's styled components over `nsh/base`; features import only from here |
| `components/` | Memo card, content, detail, composer, timeline, tags, settings |
| `shell/` | `DesktopShell` (sidebar · timeline) and `MobileShell` (stack) |
| `pages/` | Sign in, the component gallery |
| `DESIGN.md` | Targets, tokens, motion inventories, what was verified where |

## Not yet

Compared with the SwiftUI app: creating or moving memos
between Spaces, Inbox, reactions, the activity Library,
offline outbox, widgets, share extension, SSO, localization, Spotlight / Shortcuts.
