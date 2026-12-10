# Memos for NSH — design

The Native Shell (NSH 0.9) client for self-hosted [Memos](https://github.com/usememos/memos), for macOS and iOS
from one TSX code base. It keeps the idea of the SwiftUI app (on the `swift-ios` branch)
([`design/DESIGN_SYSTEM.md`](../design/DESIGN_SYSTEM.md)): **paper for what you wrote, glass for what you do.**
This file holds the decisions every screen follows; the NSH Design and Coding Guides are the rules beneath it.

## Targets

| Family | Platforms | Shell | Density |
| --- | --- | --- | --- |
| Desktop | macOS (also runs on Windows, Linux, desktop web) | Two columns: sidebar · timeline; a memo opens over the timeline and swipes back; own title bar | Compact: controls 32pt, sidebar rows 28pt with 13pt labels, icons 16pt |
| Mobile | iOS / iPadOS (also Android) | `NavStack` with the system header; floating capture bar | Touch: 44pt targets, 17pt body |

TUI is not a target. Both families share the store, the API client, the `ui` layer and every page's content; they
differ in the shell (`App.tsx` picks it by `platform.desktop`), in control sizes (`ui/size.ts`) and in how overlays
present (on phones, selects open the system's pull-down menu and drawn menus become sheets).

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
| `primary` | Memos Blue | Tags, links, checks, accent icons |
| `primary-solid` | | Filled commits (Save, Send, checked boxes, switches): AppKit's accent fill, white label in both appearances |
| `selection` | | The sidebar's current destination: a neutral fill, its icon in `primary` (macOS 26's source lists) |
| `primary-wash`, `highlight` | `accentWash`, `searchHighlight` | Tag chips and primary badges; search matches (warm amber, apart from the blue tags) |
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
The one exception is a popup over content (a menu, a select's list): it keeps 95% of the `popover` fill, a
`popover-border` hairline and a shadow, because the clear material alone lets the text under it show through its
items, and a dark popup over a dark card needs its edge drawn.

| Where | macOS | iOS |
| --- | --- | --- |
| Navigation | The sidebar: full height and flush with the window's edges (Mail), `sidebar` paper set off from the content by a hairline, so no corners of its own sit inside the window's; the traffic lights lead its top row (`titleBar.controlsOffset` 20, 19) and its toggle ends it, a round button reached by ⌃⌘S rather than Tab | The system header's bar buttons (`ios.headerRightItems`: SF Symbols, one glass capsule) |
| Toolbar | Page headers float over the content with no bar of their own (macOS 26): words and glass over the page, never a fill or a rule. Once content scrolls under them, the soft scroll edge (`ScrollEdge`) raises the page's paper behind the title and fades it out 24pt below, so what passes under dissolves into the page instead of being cut at a line. The title lines up with the 680pt column of memos; the page's commands sit in a Liquid Glass capsule at the pane's trailing edge (`toolbar`), Back at its leading edge. The title stays on that column with the sidebar shown or hidden, and Settings' narrower form starts on the same left edge, so the title never moves between destinations. With the sidebar hidden the capsule gains Search | — |
| Bars at the foot | — | The capture bar, the compose sheet's controls, an open memo's comment box and the search field: `GlassBar` over a scroll edge (the paper rising behind it, so text passing under the glass never competes with its words) |
| Menus | Drawn menus, selects and popovers on glass (`popupMaterial`) | The system's menus (`UIMenu`): the header's ⋯, a memo's ⋯ (`SystemMenu`), every `Select` (the composer's audience, Settings' default visibility: one choice checked, growing from its trigger above the keyboard), and a held finger on a memo, which lifts it over the blurred timeline (`ContextMenu items`) |
| Sheets | — | Drawn sheets (`Menu`s without system items) on glass, rounded at the top |
| Transient | Toasts, the lightbox's close button | Toasts, the lightbox's close button |

Settings, cards, the composer on the Mac and every memo stay paper: they are what you wrote, or read like a form.

Icon buttons in a glass capsule are round (`IconButtonShapeContext`), concentric with its ends.
The sidebar’s bottom account row has the rows’ 10pt radius.
The iOS Compose bar’s Save button is a pill, concentric with the bar.

## Layout stability

Nothing moves that the user did not move. A selection changes color and wash, never weight, so its label never
reflows (sidebar rows, the segmented control). The sidebar has one selection, the current destination; the Space is
a scope chosen from the switcher at its top (`ScopeButton` + `Menu`, the chosen Space checked), which titles the
home timeline ("🎨 Studio") and qualifies other pages' titles. The switcher and Tags come in once the Spaces are
known, from the last run's list at once (`spaces.{server}.{user}`), so the chosen Space's timeline and the sidebar's
shape are right from the first frame. Numbers that update use `tabular-nums`. A tooltip's shortcut is its own, quieter
part.


## Desktop decisions (and why)

- **The page title.** One voice in one place: the 22pt serif title lines up with the 680pt column of memos it heads
  (Things, Craft), with the sidebar shown or hidden, stepping aside only when a narrow pane would put it under the
  toolbar's items. The toolbar's commands keep to the pane's edges.
- **The scroll edge.** Headers are clear over content at rest; once the content scrolls under them, the paper rises
  behind the title and fades out below it (no fill shape, no hairline), so nothing half-shows under the title and
  nothing is cut at a line. A fade, not a blur: NSH 0.9 draws a masked backdrop blur on macOS with almost no strength,
  and the unmasked system material ends in a hard edge.
- **One selection in the sidebar.** The Space is a scope, chosen from the switcher at the sidebar's top and set off by
  a hairline; the rows below have a single selection, the current destination, as a neutral fill with an accent icon.
- **The open memo is a page.** On the Mac and the phone it is read straight on the paper, no card around it (on the
  phone its meta line drops the middots: icon-led clusters spaced apart, so a wrapped line never starts or ends on
  one). On the Mac it is read (15.5pt, 1.65 leading), headed by a quiet
  line (day and time · audience · tasks · Space), its commands in the toolbar. Cards are for lists of memos.
- **Search marks matches** in the warm `highlight` without changing the text's own color, so a match inside a link
  stays a link (blue, underlined). (Tried: ink on a solid amber in the dark; it broke links and read as a sticker.)
- **Dark mode** separates surfaces by luminance, not strokes: cards are a step lighter than the page, their edge a
  7% white hairline (`card-border`). Inputs follow the same rule: one standing on the page (the composer, search,
  the comment box) is `card`, a step up; one inside a card (sign-in, settings) is the recessed `field`.
- **A disabled commit recedes** (Save with nothing to save, Send with nothing written): a faint well at half strength
  with a faint label, lighter than any enabled secondary button, so it never reads as an action.

## Motion tokens (`ui/motion.ts`)

| Token | Value | For |
| --- | --- | --- |
| `instant` | 120ms | Hover washes, color changes, tooltip entrances |
| `fast` | 180ms | Presses, control state changes, popup entrances |
| `base` | 240ms | Fades and layout glides |
| `slow` | 360ms | Longer reveals |
| `slower` | 500ms | Unhurried entrances |
| `settle` | `[0.22, 1, 0.36, 1]` | Press feedback and control states |
| `enter` | `[0.16, 1, 0.3, 1]` | Entrances and popups |
| `exit` | `[0.32, 0, 0.67, 0]` | Exits |
| `move` | `[0.4, 0, 0.2, 1]` | Movement between states |
| `spring.snappy` | `{ stiffness: 440, damping: 42, mass: 1 }` | Segmented selection fill |
| `spring.gentle` | `{ stiffness: 320, damping: 36, mass: 1 }` | Larger surfaces |
| `spring.pop` | `{ stiffness: 520, damping: 26, mass: 1 }` | Small overshoots |
| Distances | 4 / 6 / 16pt | Label rise / popup slide / item entrance |
| Scales | press 0.97 (icon buttons 0.95), cards 0.98, enter 0.97 | Press feedback and entrances |
| `waveDelay` | 0, 32, 60, 84, 104, 120, 134, 146ms | Decelerating stagger for the first eight items, with progressively shorter gaps |
| `glideNextLayout` | `LayoutAnimation` at 240ms with spring damping 1, insert fade 180ms and delete fade 150ms | Add, remove or move views |
| `popupStartingFor` | Fade and scale from 0.97 with a placement-aware 6pt slide away from the trigger, 180ms `ease-enter` | Anchored menus and selects. Exit fades and shrinks to 0.97 over 120ms `ease-exit` |
| `tooltipMotion` | Fade and scale from 0.97 over 120ms `ease-enter`, fade out over 100ms `ease-exit` | Tooltips |

Transition classes use `motion-reduce:transition-none`. Entrance motions, stagger and layout glides honor `reduceMotion()`.

## The `ui` layer (`ui/`)

Features import only from `ui/` and layout primitives (`View`, `Text`, `Scroll`, `List`). Core set:
`Icon`, `Button` (primary / secondary / ghost / outline / danger × sm / md / lg), `IconButton`, `Field` (label, `Input`,
help / error), `TextArea` (the composer's editor), `Select`, `Switch`, `Segmented` (a `ToggleGroup`), `Menu` /
`MenuItem` / `MenuSeparator` / `MenuLabel` and `ContextMenu`, `hint` (tooltips), `Dialog`, `confirm` (`AlertDialog`),
`Toaster` / `toast`, `ListRow`, `Card`, `Chip` (tags), `Badge`, `Avatar`, `Separator`, `GlassBar`, `ScrollEdge`, `Empty`,
`Skeleton`, `Spinner`, `Banner`, `TextArea`, `SearchField`, `Thumbnail` and `Lightbox` (pictures), `ReactionChip`
and `Heatmap` / `HeatmapLegend` (the Library). No screen needs a `Sheet` yet (menus and selects become
sheets on phones by `nsh/base`); add one to `ui` with the first feature that does. `pages/Gallery.tsx` shows each in every variant, size and state (Settings → Developer
→ Component gallery).

## Screens and motion inventories

Written before the code; each line is checked in the running app before the work is called done
(see "Verification" at the end).

### Sign in

| Change | Motion |
| --- | --- |
| Buttons / fields pressed, hovered | `ui` press: scale 0.97 `fast` ease-settle; hover wash `instant` |
| Mode switch Server ↔ Token (segmented) | The selection fill slides with `spring.snappy` and the form glides with `glideNextLayout` |
| Sign in → working | Label swaps to spinner + "Signing in…" (fade, `fast`); button keeps its width |
| Error appears | Banner rises 4pt and fades in over 180ms, ease-out |
| Signed in → timeline | Shell cross-fades (`fadeIn`, `slow`) |
| Reduced motion | Everything instant; spinner rotates (it is progress, not decoration) |

### Sign in with a provider (SSO)

The server is looked up when the address field loses the focus (or on Return), as the SwiftUI app does. The
provider's page opens in the browser; the system has no sign-in sheet for NSH 0.9, so its answer comes back as a
`memos://auth/callback` link.

| Change | Motion |
| --- | --- |
| The server offers providers: "Continue with …" buttons arrive | The form glides to make room (`glideNextLayout`); the buttons fade in and rise `distance.item / 2` over `base`, ease-enter |
| The server has passwords off: username and password give way to a note | The form glides (`glideNextLayout`); the note fades in over `fast`. Sign in leaves with the fields |
| Another address: the buttons or the note leave | The form glides; they leave at once (no exit motion: what replaces them is the subject) |
| Back from the browser, signing in | That provider's button swaps its glyph for the spinner and reads "Signing in…" (the `ui` Button's loading); the others disable |
| The provider's answer is refused or doesn't match | The error Banner, as above |
| Reduced motion | No rise or fade; the glide is instant |

### Timeline (home, archive, tag, search results)

| Change | Motion |
| --- | --- |
| Card hover (desktop) | Background wash `instant`; no lift; its ⋯ fades in `instant` (hidden at rest, shown on hover or focus) |
| Card pressed | Scale 0.98 `fast` ease-settle |
| First load | Skeleton cards pulse (`opacity` 0.45↔0.85, 1.3s) |
| First page arrives | The first eight rows rise 8pt, fade in and scale 0.985→1 over 280ms, with the `waveDelay` stagger |
| New memo created | `glideNextLayout` fades in the inserted row and springs neighboring rows into place |
| Memo removed (delete / archive / unarchive) | `glideNextLayout` fades out the removed row and springs neighboring rows into place |
| Pin toggled | `glideNextLayout` moves the card to or from the pinned group. The open memo’s pin glyph pops 0.78→1.05→1 over 180ms on toggle. The Pinned badge fades and pops 0.84→1.04→1 over 180ms when pinned |
| All tasks completed | The task count turns Memos Blue and pops 0.88→1.06→1 over 180ms |
| Search typed (desktop) | The field sits under the Search title in the column; after the query settles (250ms) the results come in with the entrance wave, a count above them, each match marked in `highlight` (outside code, links' targets, URLs and tags) |
| Pull to refresh (phone) | System refresh control |
| Loading more | Footer spinner rotates; fades out `fast` when done |
| Loading more fails | Banner with Retry at the list's foot, where the user scrolled; the list keeps its memos |
| Error banner | Rises 4pt and fades in, `base` |
| Reading down (phone: home, a tag's page and the Library) | After 44pt of scrolling down, the split bar hides, Search and New memo as one: they fade and sink 16pt toward the screen’s edge, and the scroll edge behind the bar fades out, `base` ease-move. Scrolling back up 20pt, or coming within 24pt of the top or 44pt of the end, reverses it. Lists with less than 120pt to scroll never hide it. Switching Space or Mine / Everyone rebuilds the timeline at its top with the bar whole. The bar stays whole with VoiceOver on or at accessibility text sizes (`lib/barScroll`, the Swift app's `BottomBarScrollTracker`) |
| Reduced motion | No waves, swaps or glides; skeleton stays still; the split bar hides without moving |

### Composer (inline on desktop, a sheet on phone)

| Change | Motion |
| --- | --- |
| Focus | Inline card border tints to `ring` and a small shadow appears over 120ms |
| Save disabled ↔ enabled | Fill fades `fast` |
| Idle ↔ focused (inline) | One line at rest; two once focused or holding a draft. ⌘↩ fades in beside Save once there is something to save |
| Saving | Save label → spinner glyph swap, `base` |
| Saved | Editor clears; on phones the sheet slides down (system transition) |
| Sheet opens / closes (phone) | iOS page sheet: slides up with the page behind stepping back; ✕, a swipe down or Save closes it (system motion) |
| Visibility menu opens | Desktop: anchored popup follows `popupStartingFor` and `popupMotion`. Phone: the system's `UIMenu` grows from the trigger (system motion) |
| File added (picked, pasted, dropped) | Its tile or chip appears at once, the picture fading in `base`; a spinner over it while it uploads |
| File removed | Leaves at once (the × is the user's own act) |
| Files dragged over (desktop) | The composer's edge and wash turn primary `instant` |
| Take Photo (phone, where there is a camera) | The system's camera covers the composer (system motion); the photo joins the files as a picked one does, fading in `base` |
| Current Location: finding it | The form glides open (`glideNextLayout`) for a place chip with a spinner and "Finding where you are…" |
| Current Location: found | The chip's spinner swaps for the pin and its name, the form gliding to the new width; on a failure the chip leaves (glide) and a toast says why |
| Place removed | The chip leaves at once, the form gliding closed (the × is the user's own act) |
| Reduced motion | Popups appear at once; swaps instant; glides instant |

A memo's place shows under its files: a small pin and its name in the metadata's tone, on the card when it has a
name and on the open memo always ("Location" when it has none), as the SwiftUI app's `MemoCard` and
`MemoDetailView` do. It appears and leaves with the memo, with no motion of its own. NSH has no reverse geocoder, so
a place added here is named by its coordinates (the SwiftUI app's fallback); places named elsewhere keep their names.

### An open memo (desktop: a page over the timeline; phone: its page)

On the Mac the open memo has no page title: Back and its commands float at the toolbar's edges, and the memo is a
sheet of paper (15pt reading text) headed by its day and time, audience, Space, task progress and states, so its own
words lead (Bear, Notes). Comments are a conversation: avatar, name and time, then the words; the comment box is one
field with a round send button inside it.

On the Mac the memo takes the whole main column, over the timeline, which stays mounted (and scrolled where it was)
beneath a scrim. It goes back to the right, as Safari and Finder do: two fingers on the trackpad, Esc, ⌘[, the back
button, or the mouse's back button. A trackpad swipe follows the fingers, stays where they rest, and on lifting
leaves (past 40% of the column, or flicked right faster than 320pt/s) or springs back (short of it, or pulled back
left); fingers landing on a page that is still springing back catch it. Vertical scrolls, leftward swipes and the
glide after the fingers lift never move it. NSH's `onWheel` carries no gesture phases, so `ext/memos-native` reports
AppKit's (`Trackpad`, an `NSEvent` monitor that only observes); `lib/swipe.ts` decides, `ui/swipeBack.ts` moves.

| Change | Motion |
| --- | --- |
| Opens (desktop) | At once, no slide: opening a memo is a quick, frequent hop, and a slide on every one made reading feel slow |
| Swiped (trackpad) | The page tracks the fingers 1:1 (UI-thread `AnimatedValue`), its left edge casting a soft shadow; the scrim thins as it goes |
| Let go past the line / flicked | Springs off to the right (`spring.snappy`) from the fingers' speed, then the page is dropped |
| Let go short / pulled back | Springs back to 0 (`spring.snappy`) with the fingers' speed |
| Esc, ⌘[, back buttons | At once, no slide: the timeline shows as it was |
| Task checkbox toggled | Native `TextView` check; the store updates optimistically |
| Actions menu | As the composer's popup |
| Edit mode ↔ read mode | Incoming mode fades in over 180ms, ease-out, as `glideNextLayout` springs the desktop layout into place |
| Comments load | Skeleton rows give way to rows that rise 8pt and fade in over 240ms with `waveDelay` |
| Comment sent | New row rises 8pt and fades in over 240ms |
| Reduced motion | Opens and leaves at once; a swipe still follows the fingers (direct manipulation) and lands at once |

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
| Content scrolls under a page header | The soft scroll edge fades in, opacity `fast` `ease-settle` (none with reduced motion) |
| Hidden / shown (⌃⌘S, its toggle; below 820pt the window starts without it). The window opens with no focus ring: a transparent first key view takes AppKit's initial focus | `glideNextLayout` springs the timeline into the available width |
| Row hover / press | Wash `instant`; press deepens wash (rows do not scale) |
| Current destination changes | The row's neutral selection fill cross-fades (`instant`). Deviation: a single sliding fill was deferred because the tag rows scroll; revisit with `scrollValue` |
| Space switcher opens | Anchored menu (`popupStartingFor`) |
| Tags section loads | Rows fade in over 180ms |
| Reduced motion | Selection jumps |

### Settings, tags, archive (pages)

| Change | Motion |
| --- | --- |
| Switch toggled | Thumb slides with `ease-spring-[500,36]` and track color fades over 180ms `ease-settle` |
| Appearance segmented | Selection fill slides with `spring.snappy` |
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
| Lightbox steps between photos | Incoming photo fades in and settles from scale 0.985→1 over 180ms, ease-out |
| Reduced motion | No press scale; fades instant |

One lightbox for the app (`PictureViewer`, mounted beside the toasts), never inside a list cell: recycled cells
would take it with them.

Other files open in `DocumentViewer` (a web view loaded with the session's token: PDFs, text, pages, audio; Office
documents on iOS), on the Mac with "Open" (a copy in the app's data folder handed to its own app with `/usr/bin/open`)
and "Save to Downloads". `nsh.json` declares the capabilities this needs, and so lists everything the app uses.

### Reactions, links and Move to (an open memo)

Reactions sit under the memo's words as small pills (`ReactionChip`: the emoji, its count in `tabular-nums`, the
user's own on Memos Blue's wash), with a smile that adds one of the instance's emoji (the system's menu on iOS, a
drawn `Menu` on the Mac). Cards show the same pills, quiet and not pressable. Links follow: "Links" and "Linked from",
each memo a row a tap from opening. Share…, Move to, Copy link, Create share link and Link a memo… are memo commands
(every menu of the memo has them); Move to is a submenu of the Spaces with the memo's own checked. Share… hands the
memo to the system's share sheet (`nsh-extra`'s `Share`): its web address with its title and a preview on a server,
its text on the device; where there is no sheet, the same goes to the clipboard with a toast saying so. On iPhone,
as in the SwiftUI app, Share is also a glass circle of the bar's height (48pt) beside the comment box at the open
memo's foot (alone on the device), the sheet pointing at it on iPad.

| Change | Motion |
| --- | --- |
| Reaction toggled | The pill's count and wash change in place at once (optimistic); a new emoji's pill appears, one taken back to nothing leaves; press scale 0.95 `fast` ease-settle |
| Share pressed (phone's foot) | `ui` press: scale 0.95 `fast` ease-settle with a light impact; the system's share sheet slides up (system motion) |
| Reaction picker opens | iOS: the system's `UIMenu` grows from the smile. Mac: `popupStartingFor` |
| Link a memo… | Phone: page sheet (system motion), the field focused; Mac: `Dialog` fade. Choosing closes it and the row appears under "Links" |
| Moved to another Space | `glideNextLayout`: the card leaves a timeline scoped to the old Space; a toast says where it went |
| Reduced motion | Press scale off; sheets and menus as the system does |

### Inbox

A grouped card of rows (avatar, what happened in a line, the words it is about, when), unread rows in ink with Memos
Blue's dot (Mail), read ones muted. A comment or mention offers Open memo and Done; an invitation Join and Decline in
place. A held finger (or a right click) marks one done or deletes it. The bell beside ⋯ on the phone's home shows
`bell.badge` while something is unread; the Mac's sidebar row counts them.

| Change | Motion |
| --- | --- |
| Opens | System push (phone); the page builds with the card rising 8pt and fading in over 240ms |
| Marked done | The dot goes and the headline turns muted at once (optimistic) |
| Deleted | The row leaves at once |
| Pull to refresh (phone) | System refresh control |
| Reduced motion | No rise |

### Library

Activity first: three numbers (memos, days written, day streak), then a 27-week heatmap (Sunday at the top, today in
the last column) in five depths of Memos Blue by each day's rank among the active days, with a Less–More legend. A day
with memos is a button that opens that day's timeline. Then Collections: Files (every attached file, as a memo's
files show), Tags (phone), Archive. On the phone the home's split bar floats at its foot (Search, New memo), its
scroll edge on the grouped page's deeper paper, as the SwiftUI app's Library has it.

| Change | Motion |
| --- | --- |
| Activity arrives | Skeletons give way to the stats and heatmap rising 8pt and fading in over 240ms |
| A day pressed | Scale 0.9 `fast` ease-settle, then the day's timeline is pushed (phone) or shown (Mac) |
| Reading down (phone) | The split bar hides and comes back as on the timeline |
| Reduced motion | No rise or press scale |

### Search filters (phone)

A row of pills under the header (Open tasks, This week, Files, Tasks, Links, Code, Pinned), each toggling; the
chosen ones filled in Memos Blue with a white glyph. With filters alone, the results show without words, headed by
their count and the filters' names.

| Change | Motion |
| --- | --- |
| Filter toggled | Fill and ink change at once (a selection, never a size change); results come in with the entrance wave |

### Saved views

The web's named filters (`users/{user}/views/{view}`, Memos 26 and later). The Library lists them under Collections
(and the Mac's sidebar under Views): the view's emoji in the icon column (its icon, else an emoji leading its title,
as the web names views it has no icon for, else 🔖), its name, and its filter in words ("#idea · Pinned") unless that
is its name; a filter search could not have written shows as written. A view opens its memos on a timeline of its
own, titled by its emoji and name, with Rename… and Delete view in its ⋯ menu. Search saves one (the bookmark beside
it): its words, tag and quick filters as the web's CEL, "This week" as `now - duration("168h")` so it rolls.

| Change | Motion |
| --- | --- |
| Name sheet (phone) / dialog (Mac) opens and closes | `FormSheet`: the system's page sheet; the Mac's dialog fades |
| View opened | Pushed (phone) / shown (Mac); its memos come in with the entrance wave |
| View deleted | Its page is left at once; the row goes from the Library |

### Mine / Everyone

Where someone else's memos are readable, the home menu (phone) and the sidebar's scope picker (Mac) offer Mine and
Everyone; Everyone titles the home timeline and lists every memo the user may read, each other author named on
its card, in search too. Kept per account. Not offered where nobody else shares (the choice would change nothing).

| Change | Motion |
| --- | --- |
| Scope chosen | The timeline is built again from its top, with the entrance wave (as choosing a Space) |

### Access tokens

Settings → Access tokens (a page on phones, a group on the Mac): each token's name, when it was last used and when it
ends, revoked with the trash after asking. New access token… asks a description and a lifetime (30, 90 days, a year,
never), then shows the secret once, selectable, with Copy.

| Change | Motion |
| --- | --- |
| New token sheet / dialog | `FormSheet` (as Saved views); the secret replaces the form in place |
| Token revoked | After the system's alert, the list reloads without it |

### Dates written out (composer)

A date typed the way people say it at the end of the text ("tomorrow 8pm", "next Wednesday", "Dec 20", "明天晚上8点")
is offered written out in full ("Fri, Dec 11, 2026 at 8:00 PM") in a tinted suggestion over the controls; a tag being
typed comes first. Not in code or math, not a span ("until tomorrow"), not a date already naming its year.

| Change | Motion |
| --- | --- |
| Suggestion appears / goes | At once, with the text it follows (a suggestion tracks typing; a fade would lag it) |
| Taken | The phrase is replaced in place; the caret stays at the end |

### Sensitive memos

A memo carrying a tag the web marks "blur content" shows, in place of its words and files, a well with an eye-off
glyph, "Sensitive content" and Show; Show reveals it for the session. The open memo shows it whole (opening it is
the user's choice). Screen readers hear "Sensitive content", never the words.

### Offline outbox

A change to one of the user's memos (write, edit, pin, archive, move, check a task, delete) made with no connection,
or when the server doesn't answer, is kept on the device and sent when it answers again: the change shows at once
and stays. While it waits, the card's audience icon is a `clock` ("Waiting to sync"), as the SwiftUI app's. A change
the server refuses for good stays queued with "Couldn't upload: …" in `destructive` under the card's words, and the
memo's later changes wait behind it. When the text was changed elsewhere meanwhile, the device's version is saved as
its own memo, linked to the original, saying "Edited on another device. Your version was saved separately."
Settings' Sync group (server accounts) counts what waits, lists the refused changes with Discard, and has Sync now;
its footer says when the device is offline. Signing out with changes waiting says how many will be lost.

| Change | Motion |
| --- | --- |
| A memo starts or stops waiting | The clock and the audience icon cross-fade over `instant` (120ms) |
| Refused, or saved apart: the notice appears | It fades in over `fast` (180ms); the card grows to hold it at once (it comes from a send in the background, with no user action to glide from) |
| A memo written offline arrives | As any new memo: the timeline's insertion glide |
| Synced memo settles | Nothing moves: the text is the same, only the clock goes |
| Discard in Settings | The row leaves with `glideNextLayout`'s delete fade; the count changes in place |
| Reduced motion | No glide; the fades are instant |

### Link preview (an open memo)

The first web link in the memo's words (outside code) gets a card under its words and files, as the SwiftUI app's:
the site's picture on a `well` tile at `radius-inner` (the site's first letter in serif while it loads or when it
has none), the page's title in two lines at most, the site's host in `muted-foreground`, and `arrow-up-right`. The
whole card is the `ui` `Card`'s press target and opens the page in the browser. The server fetches the page
(`GetLinkMetadata`); a page with no title, an address the server won't fetch, the device offline or the on-device
library show no card. Answers are kept for the session, by address. Screen readers hear "Link preview: <title>, <host>".

| Change | Motion |
| --- | --- |
| The preview arrives | The card rises 8pt and fades in over `base` (240ms) on `enter`, below the words, which don't move |
| The site's picture loads | It fades in over the letter over `base` (`Image`'s `fadeDuration`) |
| Pressed | The `Card`'s press: scale 0.98 over `fast` on `settle` |
| An edit changes the first link | The old card goes at once; the new one arrives as above |
| Reduced motion | No rise or fade; the picture appears at once |

### Code and math

A fenced block that names its language (` ```swift `, `py`, `bash`, `json`…) is colored by `TextView`'s own
highlighter in its code palette, which follows the appearance; a block without a language stays plain `foreground`.
The block is a `paper-2` box at `radius-inner`, its long lines scrolling sideways without a scroll bar, as the
SwiftUI app's do. `$…$` and `$$…$$` are typeset by `TextView` (KaTeX) in the text's color; a `$$…$$` block sits at the text's
leading edge (the SwiftUI app centers it; `TextView`'s `mathBlock` part did not center it on iOS). Nothing here moves: the
colors are there on first draw, and an appearance change recolors in place with the rest of the screen.

### Toasts

| Change | Motion |
| --- | --- |
| Toast arrives / leaves | `ToastStack`'s Sonner motion: rises from the bottom edge, leaves faster |

## Phone decisions (and why)

- **Writing is a sheet** (`PageSheet`, iOS's page sheet with its grabber), as Notes and Mail compose: a glass ✕ at
  the leading edge, the title (and the Space the memo goes into) in the middle, Save as a prominent ✓ at the trailing
  edge. Under the title, two small pull-downs (system menus dropping from the head): who can see it and, for a new
  memo, its Space (starting with the timeline's; choosing one narrows the audience by the Space rule). The tools above
  the keyboard hug each other in one glass capsule in full ink (attach, a checklist item, a tag's `#`), with Hide
  keyboard on its own at the far edge. The editor writes at the 17pt the memo is read at. Cancel keeps the draft, even
  straight after typing. A disabled ✓ recedes to plain glass with a muted glyph.
- **The home's foot is iOS 26's split bar** (Notes): a Search pill, and New memo as a prominent glass circle beside
  it; the header keeps only the ⋯ menu. Its foot rests on the safe area's (the home indicator's clearance), as the
  system's bottom bars do; the Search page's field sits there too while the keyboard is down, so opening it shifts
  nothing. Reading down hides the bar, both controls together (one bar, not a lone button left floating over the
  memos), so memos read to the screen's edge; scrolling back up brings it back.
- **Spaces are a row of pills** over the home timeline (All, then each Space), the chosen one filled in Memos Blue; the ⋯
  menu keeps them too. The chosen pill takes Memos Blue (`primary-solid`), of a piece with the rest of the accent.
- **The home's header is the plain bar, not a large title.** A large title there would only name the scope, which the
  pills under the bar already show, at the cost of a title's height (about 52pt) above the first memo. The bar's own
  title still names the scope (Memos, the Space, Everyone) once the pills have scrolled away. Other top-level places
  (Archive, Settings, Tags, Inbox, Library) keep their large titles, which have nothing else naming them.
- **The open memo** reads at iOS's 17pt body with no page title (its words head it), Edit beside ⋯ in the header's
  capsule, and the comment box docked at the foot in glass, riding the keyboard.
- **Timelines are grouped by day** on phones, as Notes groups a list: pinned memos first, then Today, Yesterday,
  Previous 7 Days, Previous 30 Days, then by month, each group under a 15pt semibold heading; under Yesterday a card
  gives the time alone. The pinned memos take no heading: each card's Pinned badge already says it, and the heading's
  height would push the first memo down. Search results, headed by their count, stay one list.
- **Cards' meta lines** drop the middots on phones: clusters spaced apart, in the open memo's order: the time and its
  audience's icon, the tasks, the Space.
- **Checklists** take 18pt boxes with room beside them, a finger's target (19pt on the open memo's 17pt text).
- **Single-line glass bars are pills** (`GlassBar shape="pill"`: capture, search, comment), their round buttons
  concentric at a 4pt inset; their keyboard clearance is 12pt everywhere.
- **Switches** take iOS 26's proportions: a 64 × 28pt track with a pill thumb.
- **The scroll edge under a collapsed large title** (Archive, a tag, Settings, Tags): the header turns paper once
  content passes under it, and a 24pt paper fade (solid for its first fifth) starts at the bar's bottom, shown only
  once the large title has collapsed (at rest it would fade the title). Under a plain header, a light 16pt one that
  leaves the first row legible. (Tried: 10–32pt, with and without a solid band; shallower cut text, deeper left a
  card's bottom edge floating.)
- **A tag's page has the home's split bar**, scoped: Search within the tag, and New memo starting with it.

- **Tags list by name**: a quiet `#` in a fixed column, the bare name beside it (Bear, Notes), so the list scans by
  name; tags in running text stay `#name` chips. (Tried: `#name` as one word per row; the repeated `#` slowed scanning.)
- **Settings**: Appearance's segmented control stands on the page under its title (a capsule needs no card around it);
  how memos show and start share one group (Show long memos in full, Default visibility).
- **Settings and Tags are inset-grouped lists**, as iOS Settings: borderless cards on the deeper paper (`paper-2`), full-width rows at least 44pt tall, a
  quiet hairline between rows from the label's edge, values at the row's own size in `muted-foreground`. Sign out is a
  red row on its own at the foot. Segmented controls are capsules, as iOS 26 draws them. Section titles 13pt semibold in `muted-foreground`.
- **Search** centers its empty state (with the most used tags as pills) in the room the keyboard and the floating
  field leave; the keyboard's return key reads Search; results carry the
  match count above them and the warm `highlight` on each match, as on the desktop.
- **Avatars** draw one initial for a single name ("mira" is M), two for two words, as Contacts does.

## Platform notes

- On iOS, `ui/haptics.ts` gives selections a tick, actions such as Pin a light impact, and outcomes
  success, warning or error feedback. The helper also enables Android and is silent on desktop.

- Desktop draws its own title bar (`window.titleBar.style: "hidden"`): the sidebar and the content carry their own
  backgrounds up to the window's top edge, the traffic lights sit in the sidebar's top row (`titleBar().left`).
- Phones use the system header (`NavPage` `title`, `headerRightItems` on iOS); desktop pages use `header`. A large
  title's header (`largePlace`) is transparent at rest and turns paper once content scrolls under it.
- A `memos://memo/…` link opens the memo on a page of its own on the desktop (back with Esc, ⌘[ or the arrow), as the
  memo may be in no timeline the user is looking at; on phones it is pushed as any memo.
- Nothing that wraps a text input may take a `transform` (the shell's entrance binds opacity only): NSH hosts an
  input's AppKit view in the parent of its outermost transformed ancestor, above that parent's other children, so a
  transform high up would draw the composer over the open memo. The timeline sits in a box of its own with an
  identity transform, so its inputs stay in that box, beneath the page.
- Confirmations are `AlertDialog` everywhere; menus become sheets on phones by `nsh/base`.

## Verification

Automated: `nsh test` (87 tests: pure helpers, and headless flows on iOS and macOS against a fake Connect server in
`tests/fakeServer.ts`: password and token sign-in, validation, capture, comments, pin, delete confirmation, tags,
archive, search, on-device library, sign-out, ⌘N / ⌘↩ / Escape, opening a memo over the timeline and back by Esc,
⌘[ and the back button, a long memo whole on its page, the trackpad swipe's decisions (`lib/swipe.test.tsx`: follow,
rest, leave, spring back, flick, vertical and leftward scrolls ignored, momentum ignored, catching), memos of only files, switching Spaces on Mac and phone, writing into a
Space, members' memos read-only, the visibility rule, menus following the memo (Pin → Unpin), drafts not coming back
after a quick save, Undo of an archive restoring the pin, comments in a Space's audience, links to memos no timeline
shows, links that arrive before sign-in, a failed next page with Retry, pictures with the session's token and stepping between them, uploads by paste and
picker, removing a file from a memo, a PDF in the viewer, the sidebar stepping aside in a narrow window, and the
features in `features.test.tsx`, Share among them: the link to the fake share sheet, the device's text, the clipboard
where there is no sheet).

On real targets (Dec 2026, NSH 0.8.0, against a local Memos 26.11 server seeded by `scripts/seed_dev_server.py`),
screens captured with `nsh test --target macos` and `--target ios` in light and dark:

| Screen | macOS | iOS simulator |
| --- | --- | --- |
| Sign in (password, segmented control, errors) | ✓ light / dark | ✓ light / dark |
| Sign in with a provider (local Memos 26.11 and a fake OAuth provider: the button arrives on blur, the browser opens with PKCE, passwords off; the return is headless only, since `memos://` goes to another installed app on this simulator) | — | ✓ light / dark |
| Composer: Current Location (the system's prompt with the app's reason, refused → toast inside the sheet, found → place chip, saved to local Memos 26.11), the place on the card and the open memo; Take Photo absent on the simulator, which has no camera | — | ✓ light / dark |
| Timeline (cards, tags, tasks, readable column) | ✓ | ✓ (plain bar, glass capture bar) |
| Memo opened over the timeline (zoom from the card, comments) | ✓ | ✓ (page) |
| Trackpad swipe back (held mid-way, pulled back, past the line), with AppKit phases posted through the HID event tap | ✓ | — |
| Spaces (sidebar, subtitle, member's memos, composer's Space) | ✓ local and production | headless only |
| Production server (Memos 26.11.0, 112 memos, read-only, token sign-in) | ✓ CJK, attachments, long memos | — |
| Composer | ✓ inline | ✓ page (Space badge) |
| Open memo foot: comment box with Share beside it | — | ✓ light / dark |
| Settings | ✓ | ✓ |
| Pictures (production: thumbnail, lightbox, Escape / close) | ✓ | ✓ |
| Writes on a local 26.11 server (create, pin, comment, edit, archive + Undo) | ✓ | headless |
| iOS large title, Space title, visibility sheet, member's memo page, dark | — | ✓ |
| Narrow window (660 × 560) | ✓ | — |
| Mine / Everyone (local: Mira's shared memo, her name on the card) | headless | ✓ light |
| Saved views (local and production, read-only: emoji titles, web filters, `now` filter, rename sheet) | headless | ✓ light / dark |
| Access tokens (local: made, secret once, list) | headless | ✓ light / dark |
| Date written out in the composer | headless | ✓ dark |

Motion lines verified so far: press scale and hover washes (desktop), the segmented control's sliding fill, the
timeline's entrance wave, the open memo sliding in, the swipe back (held, cancelled, completed), the folded preview's fade, toast enter / exit, the
lightbox's fade and the thumbnail's fade-in. Not yet verified by hand: reduced-motion on device,
the updated pin and badge pops, the read/edit transition, the sign-in layout glide, both scroll-edge fades,
photo stepping, haptics, the swipe on a physical trackpad (verified with synthetic phased events) and a VoiceOver pass.
