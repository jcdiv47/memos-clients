# Memos (MyGo)

A rewrite of the Memos client for **iOS** and a new **macOS** app, in Go, with
[MyGo](https://github.com/egoist/mygo) `v1.0.0-beta.6`. Both share one
codebase; the interface is MyGo's native UI (package `ui`), drawn with Metal.

- **macOS**: one window, a sidebar of places and tags (under the traffic
  lights, with the system's sidebar material) beside the page shown.
- **iOS**: the system's tab bar (Memos, Search, Settings), each tab a stack of
  pages under the system's navigation bar.

It talks to Memos **26.x** over its JSON REST API (`/api/...`).

## Features

- Sign in with a personal access token or a username and password; the
  session is kept in the Keychain.
- Timeline of your memos, pinned first, paged in as you scroll, with pull to
  refresh (iOS) and ⌘R (macOS). The first page is saved on the device, so
  the app opens on it, offline too.
- Markdown rendering (GitHub flavored), `#tags` as links, task lists that
  check off in place, images from the server, file attachments.
- Capture bar to write a memo (⌘↩ saves), with visibility and file
  attachments; edit in a dialog.
- Memo page: full content, reactions, comments (read and write).
- Pin, archive / restore (with Undo), change visibility, copy text or link,
  delete (with confirmation).
- Search by words and `#tags`; a page per tag; Archived.
- Settings: account, counts, appearance (System / Light / Dark), sign out.
- The "paper" palette and Lucide icons of the Swift app.

## Develop

```sh
cd app
go tool mygo dev                    # macOS
go tool mygo dev -platform ios      # the booted iOS simulator
go tool mygo build                  # Memos.app and a .dmg
go tool mygo build -platform ios/simulator
```

Development builds can sign in from the environment, which touches no
Keychain: `MEMOS_DEV_SERVER` and `MEMOS_DEV_TOKEN` (prefix with
`SIMCTL_CHILD_` for the simulator). `MEMOS_DEV_RESET=1` starts signed out.

## Test

```sh
cd app
go test ./...          # views against a fake server, without a window
go tool mygo vet .     # signals read once, writes in views, …

# The REST client against a real server (reads; with MEMOS_TEST_WRITE=1 it
# also creates, edits and deletes one private memo):
MEMOS_TEST_SERVER=http://localhost:5230 MEMOS_TEST_TOKEN=memos_pat_… go test ./memos
```

## Layout

| File | |
|---|---|
| `memos/` | REST client and models, no UI |
| `state.go` | the session, feeds of memos and how edits reach them |
| `actions.go` | create, edit, pin, archive, delete, react, tasks, uploads |
| `main.go` | windows: the macOS sidebar window, the iOS tabs, routes |
| `screens.go` | timeline, memo page, search |
| `memocard.go` | a memo's card, menu, attachments, reactions |
| `compose.go` | capture bar and editor |
| `signin.go`, `settings.go` | sign-in and settings |
| `theme.go`, `icons.go` | palette, spacing, Lucide icons |
| `session.go` | Keychain session, offline cache of the timeline |

## Not yet ported from the Swift app

Widgets, Share Extension, App Intents, Spotlight, offline outbox (edits need
the server), voice memos, camera and document scanning, on-device photo
search, Spaces, Inbox, saved views, Library (heatmap, map), the on-device
library without a server, Memos 0.31 support, and Chinese localization.
