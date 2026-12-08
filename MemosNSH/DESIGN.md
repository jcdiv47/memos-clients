# Memos for NSH — design

The Native Shell (NSH 0.8) client for self-hosted [Memos](https://github.com/usememos/memos), for macOS and iOS
from one TSX code base. It keeps the idea of the SwiftUI app in this repository
([`design/DESIGN_SYSTEM.md`](../design/DESIGN_SYSTEM.md)): **paper for what you wrote, glass for what you do.**
This file holds the decisions every screen follows; the NSH Design and Coding Guides are the rules beneath it.

## Targets

| Family | Platforms | Shell | Density |
| --- | --- | --- | --- |
| Desktop | macOS (also runs on Windows, Linux, desktop web) | Two columns: sidebar · timeline; a memo opens in place in the timeline, own title bar | Compact: controls 32pt, rows 32pt, icons 16pt |
| Mobile | iOS / iPadOS (also Android) | `NavStack` with the system header; floating capture bar | Touch: 44pt targets, 17pt body |

TUI is not a target. Both families share the store, the API client, the `ui` layer and every page's content; they
differ in the shell (`App.tsx` picks it by `platform.desktop`), in control sizes (`ui/size.ts`) and in how overlays
present (menus and selects become sheets on phones, by `nsh/base`).

## The user's task

Capture a thought quickly, find it again later. The timeline is the product; the composer is always one keystroke
(⌘N on desktop) or one tap (the capture bar on phones) away. Every memo action (pin, edit, archive, copy, delete)
is on the memo's `Menu`, its `ContextMenu` and, on desktop, on keyboard shortcuts while it is open.

States designed for every collection: loading (skeleton cards), empty (an `Empty` with the next action), error
(inline banner with Retry, previous data kept), offline (the cache is shown, writes fail with a message) and
signed-out.

## Tokens

Colors are the iOS app's asset colors, in `theme.json` (light and dark):

| Token | iOS asset | Use |
| --- | --- | --- |
| `background` | Paper | Behind every screen |
| `card` | Card | Memos, composer, grouped rows |
| `well` / `muted` | Well | Recessed boxes in a card, chips, inputs on cards |
| `raised` | | A selection raised off a well (the segmented control's fill): lighter than `well` in both appearances |
| `paper-2` / `sidebar` | Paper 2 | Code blocks; the desktop sidebar |
| `border` | Hairline | Card edges, separators |
| `foreground` / `muted-foreground` / `faint` | Ink / Ink 2 / Ink 3 | Text: primary / metadata / disabled and chevrons |
| `primary` | Memos Blue | Tags, links, selection, the Save commit |
| `primary-wash`, `highlight` | `accentWash`, `searchHighlight` | Selected rows, own reactions, search matches |
| `hover`, `pressed` | | The pointer's wash and the press's, over any surface |
| `destructive` | Danger | Errors and destructive actions only |

Radii: `radius-tight` 6 (tags, thumbnails) < `radius` 8 (controls, popups) < `radius-inner` 10 (blocks inside a
card: code, images, wells) < `radius-card` 16 (cards, composer) < `radius-panel` 24 (the floating capture bar).
Spacing is Tailwind's 4pt scale: 16 screen margins and card padding, 12 between cards and blocks, 8 icon ↔ text.
Type: system sans for everything; system serif (`font-serif`) only for the sign-in wordmark and desktop page
titles. Memo bodies are `text-base` (16) with `leading-relaxed` on both families; row titles `text-sm` (desktop) /
`text-base` (phone); metadata `text-xs` / `text-sm` in `muted-foreground`; section titles `text-sm font-semibold`.

Icons: Lucide 1.61 SVGs in `assets/icons`, drawn by `ui/Icon` with a token tint. No glyph characters as icons.

## Glass (`ui/glass.ts`)

Paper for what you wrote, Liquid Glass for what you do. On iOS 26 and macOS 26 and later the system draws the
material (`glassEffect`); elsewhere `glassFill` stands in (a translucent card with an edge and a blur). A glass
surface takes no fill, border or shadow of its own where the system draws it, and its controls are plain (`ghost`,
`prompt`, a solid `primary` commit): never glass on glass, never glass on content.

| Where | macOS | iOS |
| --- | --- | --- |
| Navigation | The sidebar: a pane of glass inset 8pt from the window's edges, the traffic lights inside its top row (`titleBar.controlsOffset` 20, 19), its buttons round so their washes keep clear of its corners | The system header's bar buttons (`ios.headerRightItems`: SF Symbols, one glass capsule) |
| Toolbar | Page headers float over the content, which scrolls under them (the paper fades out below the title); their buttons sit in glass capsules (`GlassBar shape="capsule"`) | — |
| Bars at the foot | — | The capture bar, the compose page's controls and the search field: `GlassBar` over a scroll edge (the paper rising behind it, so text passing under the glass never competes with its words) |
| Menus | Drawn menus, selects and popovers on glass (`popupMaterial`) | The system's menus (`UIMenu`): the header's ⋯, a memo's ⋯ (`SystemMenu`), and a held finger on a memo, which lifts it over the blurred timeline (`ContextMenu items`) |
| Sheets | — | Drawn sheets (selects) on glass, rounded at the top |
| Transient | Toasts, the lightbox's close button | Toasts, the lightbox's close button |

Settings, cards, the composer on the Mac and every memo stay paper: they are what you wrote, or read like a form.

Icon buttons in a glass capsule are round (`IconButtonShapeContext`), concentric with its ends.

## Layout stability

Nothing moves that the user did not move. A selection changes color and wash, never weight, so its label never
reflows (sidebar rows, the segmented control). The sidebar's Spaces and Tags come in together once the Spaces are
known, from the last run's list at once (`spaces.{server}.{user}`), so the chosen Space's timeline and the sidebar's
shape are right from the first frame. Numbers that update use `tabular-nums`. A tooltip's shortcut is its own, quieter
part.



| Token | Value | For |
| --- | --- | --- |
| `instant` | 120ms, `ease-out` | Hover washes, color changes |
| `fast` | 180ms, `ease-settle` | Presses, a control's state |
| `base` | 240ms, `ease-move` | Selection sliding, glyph swaps, popups leaving |
| `slow` | 360ms, `ease-enter` | Popups and dialogs opening |
| `slower` | 500ms | The timeline's first wave |
| Distances | 4 / 8 / 16pt | Label rise / popup slide / rows entering |
| Scales | press 0.97 (icon buttons 0.95), cards 0.98, enter 0.97 | |

Every transition class pairs with `motion-reduce:transition-none`; motions honor `reduceMotion()` by NSH's default.

## The `ui` layer (`ui/`)

Features import only from `ui/` and layout primitives (`View`, `Text`, `Scroll`, `List`). Core set:
`Icon`, `Button` (primary / secondary / ghost / outline / danger × sm / md / lg), `IconButton`, `Field` (label, `Input`,
help / error), `TextArea` (the composer's editor), `Select`, `Switch`, `Segmented` (a `ToggleGroup`), `Menu` /
`MenuItem` / `MenuSeparator` / `MenuLabel` and `ContextMenu`, `hint` (tooltips), `Dialog`, `confirm` (`AlertDialog`),
`Toaster` / `toast`, `ListRow`, `Card`, `Chip` (tags), `Badge`, `Avatar`, `Separator`, `GlassBar`, `Empty`,
`Skeleton`, `Spinner`, `Banner`, `TextArea`, `SearchField`, `Thumbnail` and `Lightbox` (pictures). No screen needs a `Sheet` yet (menus and selects become
sheets on phones by `nsh/base`); add one to `ui` with the first feature that does. `pages/Gallery.tsx` shows each in every variant, size and state (Settings → Developer
→ Component gallery).

## Screens and motion inventories

Written before the code; each line is checked in the running app before the work is called done
(see "Verification" at the end).

### Sign in

| Change | Motion |
| --- | --- |
| Buttons / fields pressed, hovered | `ui` press: scale 0.97 `fast` ease-settle; hover wash `instant` |
| Mode switch Server ↔ Token (segmented) | One selection fill slides, `base` ease-move |
| Sign in → working | Label swaps to spinner + "Signing in…" (fade, `fast`); button keeps its width |
| Error appears | Banner rises 4pt and fades in, `base` ease-enter |
| Signed in → timeline | Shell cross-fades (`fadeIn`, `slow`) |
| Reduced motion | Everything instant; spinner rotates (it is progress, not decoration) |

### Timeline (home, archive, tag, search results)

| Change | Motion |
| --- | --- |
| Card hover (desktop) | Background wash `instant`; no lift |
| Card pressed | Scale 0.98 `fast` ease-settle |
| First load | Skeleton cards pulse (`opacity` 0.5↔1, 1.2s), cross-fade to content `base` |
| First page arrives | Rows rise 8pt and fade in, 40ms stagger capped at the first 8 rows, `slower` total; once per feed |
| New memo created | Row inserted with `LayoutAnimation` (`base`), new card fades and rises 8pt |
| Memo removed (delete / archive / unarchive) | `LayoutAnimation` delete fade + neighbors glide, `base` |
| Pin toggled | Card moves to/from the pinned group with `LayoutAnimation`, pin glyph swaps (scale 0.6→1 + fade, `base`) |
| Pull to refresh (phone) | System refresh control |
| Loading more | Footer spinner rotates; fades out `fast` when done |
| Loading more fails | Banner with Retry at the list's foot, where the user scrolled; the list keeps its memos |
| Error banner | Rises 4pt and fades in, `base` |
| Reduced motion | No waves, swaps or glides; skeleton rests at 0.7 opacity |

### Composer (inline on desktop, page on phone)

| Change | Motion |
| --- | --- |
| Focus | Card border tints to `ring` `instant` |
| Save disabled ↔ enabled | Fill fades `fast` |
| Saving | Save label → spinner glyph swap, `base` |
| Saved | Editor clears; on phones the page pops (system transition) |
| Visibility menu opens | Popup grows from the trigger's corner, from 0.97 + 8pt slide, `slow` ease-enter; leaves `base` ease-exit |
| File added (picked, pasted, dropped) | Its tile or chip appears at once, the picture fading in `base`; a spinner over it while it uploads |
| File removed | Leaves at once (the × is the user's own act) |
| Files dragged over (desktop) | The composer's edge and wash turn primary `instant` |
| Reduced motion | Popups appear at once; swaps instant |

### An open memo (desktop: in place in the timeline; phone: its page)

| Change | Motion |
| --- | --- |
| Opens in place | `LayoutAnimation` (`base`): the card grows, the cards below glide down; its body fades in `base`. Its text grows up to 60% of the window (at most 560pt), then scrolls inside the card; the editor takes the same limit |
| Long text scrolls inside the card | A fade at the box's foot while more is below, its opacity bound to the scroll offset on the UI thread (`scrollValue` → `interpolate`), clearing over the last 48pt |
| Folds back (Esc, chevron) | `LayoutAnimation` (`base`): the card shrinks, neighbours glide up |
| Another memo opens | The previous one folds as the next grows, one layout pass |
| Task checkbox toggled | Native `TextView` check; the store updates optimistically |
| Actions menu | As the composer's popup |
| Edit mode ↔ read mode | Cross-fade `base` |
| Comments load | Skeleton rows → rows fade in `base` |
| Comment sent | New row rises 8pt + fades in `slow` |
| Reduced motion | All instant |

### Spaces

All Spaces shows the user's own memos, each card naming its Space; a Space shows everyone's memos in it, a member's
with their name and only Copy among its commands. The choice is kept per account. Desktop: the sidebar's Spaces
section, the page header's subtitle. Phone: the home title and a checked section of its ⋯ menu.

| Change | Motion |
| --- | --- |
| Another Space chosen | The page is built again: its list starts at the top with the entrance wave; the row's selection wash cross-fades (`instant`) |
| Reduced motion | Instant |

### Sidebar (desktop)

| Change | Motion |
| --- | --- |
| Hidden / shown (⌃⌘S, its toggle; below 820pt the window starts without it) | `LayoutAnimation` glide `base`: the timeline widens into its place |
| Row hover / press | Wash `instant`; press deepens wash (rows do not scale) |
| Current destination changes | The row's selection wash cross-fades (`instant`). Deviation: a single sliding fill was deferred because the tag rows scroll; revisit with `scrollValue` |
| Tags section loads | Rows fade in `base` |
| Reduced motion | Selection jumps |

### Settings, tags, archive (pages)

| Change | Motion |
| --- | --- |
| Switch toggled | Thumb slides `fast` ease-settle, track color fades `fast` |
| Appearance segmented | Selection fill slides `base` |
| Navigation (phone) | System push / pop |
| Sign out | `confirm` alert (system); shell cross-fades to Sign in |
| Reduced motion | Instant |

### Pictures (attachments)

Images are fetched with the session's bearer token (`store/files`), thumbnails first (`?thumbnail=true`), and shown
from object URLs kept for the session (120 at most). Other files stay listed by name, kind and size.

| Change | Motion |
| --- | --- |
| Thumbnail loading → loaded | Skeleton pulse, then the picture fades in `base` |
| Thumbnail pressed / hovered | Scale 0.97 `fast` ease-settle; hover dims to 0.9 |
| Lightbox opens / closes | Fade (`Dialog` `animation="fade"`); the thumbnail stands in until the whole picture arrives, which fades in `base` |
| Reduced motion | No press scale; fades instant |

One lightbox for the app (`PictureViewer`, mounted beside the toasts), never inside a list cell: recycled cells
would take it with them.

Other files open in `DocumentViewer` (a web view loaded with the session's token: PDFs, text, pages, audio; Office
documents on iOS), on the Mac with "Open" (a copy in the app's data folder handed to its own app with `/usr/bin/open`)
and "Save to Downloads". `nsh.json` declares the capabilities this needs, and so lists everything the app uses.

### Toasts

| Change | Motion |
| --- | --- |
| Toast arrives / leaves | `ToastStack`'s Sonner motion: rises from the bottom edge, leaves faster |

## Platform notes

- Desktop draws its own title bar (`window.titleBar.style: "hidden"`): the sidebar and the content carry their own
  backgrounds up to the window's top edge, the traffic lights sit in the sidebar's top row (`titleBar().left`).
- Phones use the system header (`NavPage` `title`, `headerRightItems` on iOS); desktop pages use `header`. The
  home page's large title takes no `bg-*` header class: iOS paints that background over the large title.
- A `memos://memo/…` link opens the memo on a page of its own on the desktop (back with Esc or the arrow), as the
  memo may be in no timeline the user is looking at; on phones it is pushed as any memo.
- Confirmations are `AlertDialog` everywhere; menus become sheets on phones by `nsh/base`.

## Verification

Automated: `nsh test` (46 tests: pure helpers, and headless flows on iOS and macOS against a fake Connect server in
`tests/fakeServer.ts`: password and token sign-in, validation, capture, comments, pin, delete confirmation, tags,
archive, search, on-device library, sign-out, ⌘N / ⌘↩ / Escape, opening memos in place, long memos bounded and
scrolling inside their card with the fade, memos of only files, switching Spaces on Mac and phone, writing into a
Space, members' memos read-only, the visibility rule, menus following the memo (Pin → Unpin), drafts not coming back
after a quick save, Undo of an archive restoring the pin, comments in a Space's audience, links to memos no timeline
shows, links that arrive before sign-in, a failed next page with Retry, pictures with the session's token and stepping between them, uploads by paste and
picker, removing a file from a memo, a PDF in the viewer, the sidebar stepping aside in a narrow window).

On real targets (Dec 2026, NSH 0.8.0, against a local Memos 26.11 server seeded by `scripts/seed_dev_server.py`),
screens captured with `nsh test --target macos` and `--target ios` in light and dark:

| Screen | macOS | iOS simulator |
| --- | --- | --- |
| Sign in (password, segmented control, errors) | ✓ light / dark | ✓ light / dark |
| Timeline (cards, tags, tasks, readable column) | ✓ | ✓ (large title, glass capture bar) |
| Memo opened in place (long text bounded and scrolling, fade), comments | ✓ | ✓ (page) |
| Spaces (sidebar, subtitle, member's memos, composer's Space) | ✓ local and production | headless only |
| Production server (Memos 26.11.0, 112 memos, read-only, token sign-in) | ✓ CJK, attachments, long memos | — |
| Composer | ✓ inline | ✓ page (Space badge) |
| Settings | ✓ | ✓ |
| Pictures (production: thumbnail, lightbox, Escape / close) | ✓ | ✓ |
| Writes on a local 26.11 server (create, pin, comment, edit, archive + Undo) | ✓ | headless |
| iOS large title, Space title, visibility sheet, member's memo page, dark | — | ✓ |
| Narrow window (660 × 560) | ✓ | — |

Motion lines verified so far: press scale and hover washes (desktop), the segmented control's sliding fill, the
timeline's entrance wave, the in-place open / fold glide, the folded preview's fade, toast enter / exit, the
lightbox's fade and the thumbnail's fade-in. Not yet verified by hand: reduced-motion on device,
the pin glyph swap (implemented as an icon change, no swap animation yet), VoiceOver pass.
