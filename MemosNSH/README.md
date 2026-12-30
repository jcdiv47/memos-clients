# Memos for macOS and iOS (Native Shell)

A second client for self-hosted [Memos](https://github.com/usememos/memos), written once in TSX on
[Native Shell](https://nsh.dev) **0.12** and rendered with each platform's own views: two columns on macOS (sidebar
and timeline, a memo sliding in over the timeline and going back with a two-finger swipe),
a navigation stack with the system header and a Liquid Glass capture bar on iOS. It follows the SwiftUI app (now on the
[`swift-ios`](https://github.com/jcdiv47/memos-clients/tree/swift-ios) branch) and shares its server support. Its controls are [nsh-ui](https://github.com/native-shell/nsh-ui)'s, in the
library's Paper look: `theme.json` is its `paper` colors over its `editorial` style, with the app's own tokens and a
Mac's and a phone's sizes on top.

## What it does

- Sign in with a password (refresh-cookie rotation) or a personal access token; Memos **26.x** (`memos.api`) and
  **0.31** (`memos.api.v1`, translated as the SwiftUI app's `ServerDialect.swift` does) are detected automatically.
- Or sign in with a provider the server offers (SSO, OAuth 2 with PKCE): moving on from the address looks the server
  up, shows "Continue with …" for each provider, and leaves out the password fields when the server has passwords
  off. The provider's page opens in the browser and answers through `memos://auth/callback`, the SwiftUI app's
  redirect URI, so one registration serves both. NSH 0.12 has no in-app sign-in sheet (`ASWebAuthenticationSession`),
  so it is the browser rather than a sheet over the app; an answer still lands if the system ended the app meanwhile.
  From Memos 26.11.3 a server with an instance URL takes providers' answers only at its own web page, so the app
  doesn't offer its providers there and says to sign in with a password or an access token.
- Or keep memos **on this device** only, with no server.
- Timeline with pinned memos first, paging, pull to refresh (iOS), a cached first page for fast launches.
- Markdown rendering with `#tag` chips that open the tag's timeline and task boxes that check off in place.
- Files: pictures as thumbnails that open whole in a lightbox (← → step through a memo's pictures); PDFs, text, web
  pages and audio in a viewer (Office documents too on iOS); on the Mac anything else opens with its own app, and any
  file saves to Downloads. Attach with the paperclip (Photos or Files on iPhone), by pasting a picture, or by dropping
  files on the Mac's composer; files upload at once and can be removed before saving, or from a memo being edited.
- On iPhone the paperclip also takes a photo with the camera and adds where you are (nsh-extra's `camera` and
  `location`), each only where the device has it. A memo's place shows under it, on the card and on its page, and is
  removable in the composer. NSH has no reverse geocoder, so a place added here is named by its coordinates (places
  named elsewhere keep their names).
- Liquid Glass on iOS 26 and macOS 26: the Mac's floating sidebar and toolbars, the iPhone's transparent navigation bars,
  system header buttons and menus, filter pills, segmented controls, circular swipe actions, and the capture,
  compose, comment and search bars over native scroll edges.
- Compose (inline with ⌘↩ on macOS, a sheet on iOS with checklist and tag buttons) with visibility, persisted drafts; edit, pin, archive / restore
  (with Undo), copy, delete (confirmed), comments.
- On iPhone a card swipes as Mail's rows do, revealing circular Liquid Glass buttons: right for Pin (Restore in the
  archive), left for Edit and Archive, and a long swipe runs the action at the edge.
- Return in a bullet, numbered or task list starts its next item, and in an empty item ends the list. A date said just
  before the cursor ("tonight", "tomorrow 10:00", "in 2 hours", "Dec 20", "明天晚上8点") is offered written out in full.
- Spaces (Memos 26.x): All Spaces or one Space, chosen in the sidebar (macOS) or from the home's title (iOS) and kept per
  account; a Space shows its members' memos too, and new memos go into it, never more open than the default.
- Reactions: each emoji with its count on cards; on an open memo each toggles the user's own, and the smile adds one
  of the instance's emoji.
- Inbox: comments on the user's memos, mentions and invitations to Spaces (Join / Decline), with the unread count on
  the bell; opening one marks it done.
- Memo actions beyond editing: Share… (the system's share sheet: the memo's web address, or its text on the device;
  on iPhone a glass button beside the comment box too), Move to another Space (its audience follows the Space rule),
  Copy link, Create share link, and Link a memo… (the open memo lists its links and what links to it).
- Library: a six-month activity heatmap with the streak and totals (a day opens its memos), every attached file,
  tags and the archive.
- An offline outbox: writing, editing, pinning, archiving, moving, checking off and deleting memos work with no
  connection or while the server doesn't answer. The change shows at once with a clock on the card, waits on the
  device across launches, and goes up on reconnecting, on coming back to the app, or with Settings → Sync now. A
  change the server refuses stays with its reason until discarded in Settings; an edit of text changed elsewhere
  meanwhile is saved as its own memo, linked to the original. Reactions, comments, links and file uploads still need
  a connection.
- Link previews: an open memo's first web link, as the server reads the page, in a card (the site's picture, the
  title, the host) that opens it.
- Fenced code colored by its language (light and dark palettes), and `$…$` / `$$…$$` formulas typeset.
- Search's quick filters (Open tasks, This week, Files, Tasks, Links, Code, Pinned), alone or with words.
- Memos with a tag marked "blur content" on the web stay hidden behind "Sensitive content" until shown; the composer
  completes the tag being typed; the default visibility is the account's, shared with the web.
- Tags with counts, Archive, Search, Settings (appearance, default visibility, long-memo folding), `memos://` links
  (`memo/{uid}`, `new?text=`, `search?q=`, `tag/{tag}`, `archive`, `space/{id}`, `settings`, `inbox`, `library`,
  `library/{attachments|tags|archived}`).
- macOS: own title bar, a sidebar that steps aside in narrow windows (⌃⌘S), menu bar with shortcuts (⌘N, ⌘F, ⌘R, ⌘1–3, ⌘,), shortcuts on the open memo (⌘E, ⇧⌘P, ⇧⌘A,
  ⌘⌫, Esc / ⌘[ or a two-finger swipe right to go back), context menus, tooltips.

## Run

nsh-ui's components are Rust, and the app has a little of its own (`ext/memos-native`: the trackpad's gesture phases for
the Mac's swipe back), so it builds with the Rust toolchain (`rustup`, plus `rustup target add aarch64-apple-ios
aarch64-apple-ios-sim` for iOS, and `wasm32-unknown-unknown` with LLVM's `clang` and `llvm-ar` for the web).

nsh-ui has a release line for each NSH line ([its table](https://github.com/native-shell/nsh-ui#nsh-versions)). The one
for this NSH, `0.3.x`, is not released yet: `nsh.json` asks for `0.2.x`, which nsh builds on its own core and the tests
pass with. Move to `0.3.x` when it is out.

```sh
cd MemosNSH
nsh run                    # macOS
nsh run --target ios       # iOS simulator
nsh test                   # headless tests (iOS and macOS flows against a fake server)
nsh check && nsh build     # types, then the bundler's and class checker's warnings
nsh package --target web   # a static site (a preview: see `web/`)
```

`bun scripts/perf.ts` (from the repo root) measures launching, scrolling, opening and writing over 600 memos on each
platform; with `--against <another checkout>` it compares the two. Its counts are exact, its timings good to about 10%.

To try it against a local server, follow "Running Against a Local Memos Server" in the root README and sign in at
`http://localhost:5230` as `you` / `memos-dev`.

## Layout

| Path | What |
| --- | --- |
| `App.tsx` | The entry: window, session restore, shell by platform, links |
| `nav.ts` | Where the user is, and the intents pages call (`openMemo`, `openTag`, `compose`, …) |
| `api/` | The Connect JSON client (both dialects, token refresh) and the API's types |
| `store/` | Session, settings, and the memo store (one memo map, feeds per query, optimistic edits) |
| `ui/` | The app's components: nsh-ui's in the app's words, and what nsh-ui has none for (glass, swipes, the heatmap); features import only from here |
| `components/` | Memo card, content, detail, composer, timeline, tags, settings |
| `shell/` | `DesktopShell` (sidebar · timeline) and `MobileShell` (stack), loaded by `App.tsx` through `SignedIn` |
| `xcode/` | A thin Xcode project around `nsh package`, for Xcode Cloud: it signs the app and uploads it to TestFlight |
| `web/` | What stands in for `memos-native` and `nsh-extra` in a browser: `nsh.json` leaves them out there, for a smaller download |
| `pages/` | Sign in, the component gallery |

## Not yet

Compared with the SwiftUI app: the Library's map of places, voice memos and transcription, document scan in the
composer (NSH has no document camera), naming a place found here (no reverse geocoder), localization, and what lives
outside the app's TSX: widgets, the share extension and Control Center are app extensions, written in Swift and
packaged through `ios.extensions`, sharing data with the app through an App Group; Spotlight, App Intents /
Shortcuts and Home Screen quick actions have no NSH API and would need native code in `ext/memos-native`.
