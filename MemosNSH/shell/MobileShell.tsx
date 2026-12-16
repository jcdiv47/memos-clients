// The phone: a navigation stack with the system's header and back gesture, and the floating capture bar over the
// timeline.

import { computed, createMotion, effect, fontScale, type JSX, keyboardFrame, safeArea, screenReaderEnabled, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import type { ScrollEvent } from "nsh/types";
import { NavPage, NavStack } from "nsh/base";
import type { MenuItem as DesktopMenuItem } from "nsh/desktop";
import { Composer } from "../components/Composer";
import { SearchHighlight } from "../components/MemoContent";
import { CommentBox, createCommentThread, MemoDetail } from "../components/MemoDetail";
import { account } from "../store/session";
import { headerMenuItems, memoCommands, MemoMenuItems, shareMemo } from "../components/memoCommands";
import type { Memo } from "../api/types";
import { SettingsContent } from "../components/SettingsContent";
import { TagList } from "../components/TagList";
import { Timeline } from "../components/Timeline";
import { GalleryContent } from "../pages/Gallery";
import { InboxContent } from "../components/Inbox";
import { AttachmentsContent, dayName, LibraryContent } from "../components/Library";
import { FILTERS } from "../lib/filters";
import type { MemoFilter } from "../api/types";
import { refreshInbox, unreadCount } from "../store/inbox";
import { createBarScrollTracker } from "../lib/barScroll";
import { closeComposeSheet, compose, composeSheet, editMemo, go, nav, openTag, type Route, search } from "../nav";
import { archiveFeed, areTagsLoaded, feedFor, homeFeed, memoByName, refreshTags, scoped, tags, timelineScoped } from "../store/memos";
import { everyoneChosen, everyoneShown, othersReadable, showEveryone } from "../store/scope";
import { viewByName, viewEmoji, viewsSupported, viewTitle } from "../store/views";
import { deleteViewPrompt, renameViewPrompt, saveAsView } from "../components/SavedViews";
import { AccessTokensContent } from "../components/AccessTokens";
import { suggestedTitle, viewFilter } from "../lib/viewFilter";
import type { IconName } from "../ui";
import { selectedSpace, selectSpace, spaceByName, spaceLabel, spaces } from "../store/spaces";
import { Button, Card, duration, Empty, Icon, liquidGlass, PageSheet, Pill, GlassBar, haptics, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, SearchField, transition } from "../ui";

/** The system header in the app's paper, title and buttons in its ink and tint, in both appearances. On iOS 26+
 * Liquid Glass, headers are transparent so scrolling content passes beneath the floating glass bar buttons with
 * UIKit's native scroll edge effect. */
const header = { headerClass: "bg-background text-foreground tint-primary", headerShadowVisible: false, headerTransparent: liquidGlass } as const;
/** A solid header for non-scrolling pages (ComposePage, empty fallback). */
const solidHeader = { headerClass: "bg-background text-foreground tint-primary", headerShadowVisible: false } as const;

/** Under a bar floating at the foot (fallback where the system draws no Liquid Glass scroll edge): the paper fading in
 * toward the screen's edge. On iOS 26+ Liquid Glass, `scrollEdgeElement` handles this natively. */
const scrollEdge = liquidGlass ? "" : "bg-linear-to-t from-background from-55% via-background/85 via-78% to-background/0";
/** As `scrollEdge`, on a grouped page's deeper paper (the Library). */
const groupedScrollEdge = liquidGlass ? "" : "bg-linear-to-t from-paper-2 from-55% via-paper-2/85 via-78% to-paper-2/0";

/** Under a page's header (fallback where the system draws no Liquid Glass scroll edge), the paper fading out over 16
 * points, so cards scrolling up dissolve into the bar rather than being cut at its edge. On iOS 26+ Liquid Glass,
 * UIKit applies the native top scroll edge effect automatically. */
function TopEdge(props: {
  /** Under a transparent header: where its collapsed bar ends. */
  top?: number;
  /** Shown (default true). */
  visible?: boolean;
  /** The page's paper: a grouped list's deeper one. */
  paper?: "grouped";
}) {
  if (liquidGlass) return null;
  const from = props.paper === "grouped" ? "from-paper-2" : "from-background";
  const via = props.paper === "grouped" ? "via-paper-2/75" : "via-background/75";
  const to = props.paper === "grouped" ? "to-paper-2/0" : "to-background/0";
  return (
    <View
      accessibilityElementsHidden
      class={`absolute right-0 left-0 bg-linear-to-b ${props.top ? `h-6 ${from} from-20% ${via}` : `h-4 ${from}`} ${to} transition-opacity duration-120 ease-out motion-reduce:transition-none ${props.visible === false ? "opacity-0" : "opacity-100"}`}
      style={{ top: props.top ?? 0, pointerEvents: "none" }}
    />
  );
}

/** The iOS 26 navigation bar's height under the status bar, once its large title has collapsed. */
const NAV_BAR_HEIGHT = 54;
/** Room a transparent plain header takes above the first item on iOS 26+ Liquid Glass (large titles inset natively). */
const topClearance = () => (liquidGlass ? safeArea().top + NAV_BAR_HEIGHT : 0);

/** Room under the last memo for the capture bar. */
const CAPTURE_CLEARANCE = 96;
/** Room under the last result for the search bar. */
const SEARCH_CLEARANCE = 88;

/** Past iOS's largest standard text size (xxxLarge, about 1.35×): the accessibility sizes. */
const ACCESSIBILITY_FONT_SCALE = 1.4;

/** Whether a split bar is hidden: reading down a list hides it, scrolling back up or reaching either end brings it
 * back (`lib/barScroll`). It stays with a screen reader on and at the accessibility text sizes, where a control that
 * comes and goes with scrolling is one to hunt for. */
function createBarHider() {
  const tracker = createBarScrollTracker();
  const scrolledAway = signal(false);
  return {
    hidden: () => scrolledAway() && !screenReaderEnabled() && fontScale() < ACCESSIBILITY_FONT_SCALE,
    onScroll: (e: ScrollEvent) => {
      const hidden = tracker.update({ offset: e.offset.y, maxOffset: e.contentSize.height - e.size.height });
      if (hidden !== untracked(scrolledAway)) scrolledAway.set(hidden);
    },
    /** Another list in the old one's place, at its top: the bar back again. */
    reset: () => {
      tracker.reset();
      scrolledAway.set(false);
    },
  };
}

/** iOS 26's split bottom bar, as Notes has it: search in its own glass pill, and writing a new memo the prominent glass
 * circle beside it. Two controls, two actions, both in thumb's reach. Reading down the list hides the bar, both
 * controls as one: it sinks toward the screen's edge and fades with the scroll edge under it, so the memos read to the
 * bottom of the screen; scrolling back up brings it back. Its foot rests on the safe area's (the home indicator's
 * clearance), as the system's own bottom bars do. */
function SplitBar(props: {
  searchLabel: string;
  searchAccessibilityLabel?: string;
  onSearch: () => void;
  onCompose: () => void;
  hidden: () => boolean;
  /** The scroll view behind the bar, for iOS 26's native scroll edge effect (`scrollEdgeElement`). */
  scrollView?: ViewRef;
  /** Settles up into place as its page appears (the home page). */
  rises?: boolean;
  /** The page's paper under the bar: a grouped page's deeper one (the Library). */
  paper?: "grouped";
  barTestID?: string;
  searchTestID: string;
  composeTestID: string;
}) {
  const rise = props.rises
    ? createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [10, 0] }, duration: duration.base, easing: "easeOut" } })
    : undefined;
  return (
    <View
      class="absolute right-0 bottom-0 left-0 px-4 pt-10 pb-[env(safe-area-inset-bottom)]"
      style={{ pointerEvents: "box-none" }}
      ios={liquidGlass && props.scrollView && !props.hidden() ? { scrollEdgeElement: { scrollView: props.scrollView, edge: "bottom" } } : undefined}
    >
      {/* Fallback scroll edge where the system draws no native Liquid Glass scroll edge. */}
      <If when={!liquidGlass}>
        <View
          accessibilityElementsHidden
          class={`absolute inset-0 ${props.paper === "grouped" ? groupedScrollEdge : scrollEdge} ${transition.fade} ${props.hidden() ? "opacity-0" : "opacity-100"}`}
          style={{ pointerEvents: "none" }}
        />
      </If>
      {/* Liquid Glass over the timeline; the commit inside is a solid primary, never glass on glass. */}
      <View style={[rise?.style ?? {}, { pointerEvents: "box-none" }]}>
        {/* Both controls as one: they sink toward the edge they sit on, and take no touch while away. */}
        <View
          class={`flex-row items-center gap-2 ${barMotion} ${props.hidden() ? "translate-y-4 opacity-0" : "translate-y-0 opacity-100"}`}
          style={{ pointerEvents: props.hidden() ? "none" : "box-none" }}
          accessibilityElementsHidden={props.hidden()}
        >
          <View class="flex-1">
            <GlassBar shape="pill" interactive testID={props.barTestID}>
              <Button
                label={props.searchLabel}
                variant="prompt"
                icon="search"
                accessibilityLabel={props.searchAccessibilityLabel}
                onPress={() => {
                  haptics.selection();
                  props.onSearch();
                }}
                // 40 points inside the pill's 4-point inset: the pill stands 48 tall, as the compose circle beside it.
                // The Search page's field geometry (12pt inset), so nothing shifts as it opens.
                class="min-h-10 flex-1 rounded-full px-3"
                testID={props.searchTestID}
              />
            </GlassBar>
          </View>
          <IconButton
            icon="square-pen"
            label="New memo"
            variant="glassProminent"
            shape="round"
            size="lg"
            onPress={() => {
              haptics.impact("light");
              props.onCompose();
            }}
            testID={props.composeTestID}
          />
        </View>
      </View>
    </View>
  );
}

/** The split bar hiding and coming back: opacity and transform, moving between two states (`base`, `move`). */
const barMotion = "transition duration-240 ease-move motion-reduce:transition-none";

/** The home page's header menu, the system's (`UIMenu` in Liquid Glass): the Spaces as one choice, then the places. */
function homeMenu(): DesktopMenuItem[] {
  // The Spaces as one choice (the pills over the timeline scroll away with it), then the places.
  const spaceItems: DesktopMenuItem[] =
    spaces().length > 0
      ? [
          {
            // A submenu: the pills over the timeline are the quick way; the menu keeps it reachable when scrolled.
            label: "Space",
            symbol: "person.2",
            submenu: [
              { label: "All Spaces", checked: !selectedSpace(), onSelect: () => selectSpace(null) },
              ...spaces().map(
                (space): DesktopMenuItem => ({
                  label: spaceLabel(space),
                  checked: selectedSpace() === space.name,
                  onSelect: () => selectSpace(space.name),
                }),
              ),
            ],
          },
        ]
      : [];
  // Whose memos, first, where someone else's are readable: the user's own, or everyone's (the SwiftUI app's title menu).
  const scopeItems: DesktopMenuItem[] = othersReadable()
    ? [
        {
          label: "",
          inline: true,
          submenu: [
            { label: "Mine", symbol: "person", checked: !everyoneChosen(), onSelect: () => showEveryone(false) },
            { label: "Everyone", symbol: "person.3", checked: everyoneChosen(), onSelect: () => showEveryone(true) },
          ],
        },
      ]
    : [];
  // The places first; the Space (also the pills over the timeline) after them, for when the pills have scrolled away.
  return [
    ...scopeItems,
    {
      label: "",
      inline: true,
      submenu: [
        ...(account()?.kind === "server"
          ? [{ label: unreadCount() > 0 ? `Inbox (${unreadCount()})` : "Inbox", symbol: "bell", onSelect: () => go({ kind: "inbox" }) }]
          : []),
        { label: "Library", symbol: "books.vertical", onSelect: () => go({ kind: "library" }) },
        { label: "Tags", symbol: "number", onSelect: () => nav.push({ name: "tags" }) },
        { label: "Archive", symbol: "archivebox", onSelect: () => go({ kind: "archive" }) },
        ...spaceItems,
      ],
    },
    { label: "Settings", symbol: "gearshape", onSelect: () => go({ kind: "settings" }) },
  ];
}

/** The Spaces as a row of scopes over the home timeline: which memos it shows, at a glance and a tap away. */
function SpaceScopes() {
  const choose = (name: string | null) => {
    if (untracked(selectedSpace) === name) return;
    haptics.selection();
    selectSpace(name);
  };
  return (
    <Scroll horizontal scrollbar={false} class="-mx-4" contentClass="flex-row gap-2 px-4 pt-1 pb-1">
      <Pill label="All" selected={!selectedSpace()} onPress={() => choose(null)} testID="scope-all" />
      <Each of={spaces()} key={(s) => s.name}>
        {(space) => (
          <Pill
            label={space().title}
            leading={
              <If when={space().icon?.emoji}>
                <Text accessibilityElementsHidden class="text-sm leading-none">{space().icon!.emoji}</Text>
              </If>
            }
            selected={selectedSpace() === space().name}
            onPress={() => choose(space().name)}
            testID={`scope-${space().name.replace("spaces/", "")}`}
          />
        )}
      </Each>
    </Scroll>
  );
}

/** The navigation bar's height with its large title showing, under the status bar. */
const LARGE_TITLE_BAR = 106;

/** How far the home list scrolls before its large title has collapsed into the bar. */
const LARGE_TITLE_COLLAPSE = 52;

/** The home page. Its header is the plain bar, not a large title: the title would only name the scope, which the Space
 * pills under the bar already show (and the bar's own title still names when they have scrolled away), so the memos
 * start right under the bar's buttons instead of a title's height lower. */
function HomePage() {
  const bar = createBarHider();
  const listRef = signal<ViewRef>();
  // Another Space, or Mine / Everyone, builds the timeline again from its top (below): Search comes back with it.
  effect(() => {
    selectedSpace();
    everyoneShown();
    untracked(bar.reset);
  });
  return (
    <NavPage
      {...header}
      title={selectedSpace() ? (spaceByName(selectedSpace())?.title ?? "Memos") : everyoneShown() ? "Everyone" : "Memos"}
      // iOS: the system's bar buttons, in Liquid Glass, the ⋯ opening the system's menu. `headerRight` stays the
      // header of the other phones.
      ios={{
        headerRightItems: [
          // Search lives at the foot, beside New memo (Notes): the header keeps the menu, and the Inbox's bell beside
          // it on a server (a dot on the bell while something is unread, as Mail's badge).
          { key: "home-more", symbol: "ellipsis", label: "More", menu: homeMenu() },
          ...(account()?.kind === "server"
            ? [
                {
                  key: "home-inbox",
                  symbol: unreadCount() > 0 ? "bell.badge" : "bell",
                  label: unreadCount() > 0 ? `Inbox, ${unreadCount()} unread` : "Inbox",
                  onPress: () => go({ kind: "inbox" }),
                },
              ]
            : []),
        ],
      }}
      headerRight={
        <View class="flex-row items-center">
          <IconButton icon="search" label="Search" onPress={() => search()} testID="open-search" />
          <If when={account()?.kind === "server"}>
            <IconButton
              icon="bell"
              label={unreadCount() > 0 ? `Inbox, ${unreadCount()} unread` : "Inbox"}
              onPress={() => go({ kind: "inbox" })}
              testID="open-inbox"
            />
          </If>
          <Menu trigger={<IconButton icon="ellipsis" label="More" hasPopup testID="home-more" />}>
            <If when={othersReadable()}>
              <MenuItem label="Mine" checked={!everyoneChosen()} onSelect={() => showEveryone(false)} testID="scope-mine" />
              <MenuItem label="Everyone" checked={everyoneChosen()} onSelect={() => showEveryone(true)} testID="scope-everyone" />
              <MenuSeparator />
            </If>
            <If when={spaces().length > 0}>
              <MenuLabel label="Spaces" />
              <MenuItem label="All Spaces" checked={!selectedSpace()} onSelect={() => selectSpace(null)} testID="space-all" />
              {spaces().map((space) => (
                <MenuItem
                  label={spaceLabel(space)}
                  checked={selectedSpace() === space.name}
                  onSelect={() => selectSpace(space.name)}
                  testID={`space-${space.name.replace("spaces/", "")}`}
                />
              ))}
              <MenuSeparator />
            </If>
            <MenuItem label="Library" icon="library" onSelect={() => go({ kind: "library" })} testID="open-library" />
            <MenuItem label="Tags" icon="tag" onSelect={() => nav.push({ name: "tags" })} testID="open-tags" />
            <MenuItem label="Archive" icon="archive" onSelect={() => go({ kind: "archive" })} testID="open-archive" />
            <MenuSeparator />
            <MenuItem label="Settings" icon="settings" onSelect={() => go({ kind: "settings" })} testID="open-settings" />
          </Menu>
        </View>
      }
    >
      <View class="flex-1 bg-background">
        {() => {
          // Another Space, or Mine / Everyone, builds the timeline again, from its top.
          const space = selectedSpace();
          const everyone = everyoneShown();
          return (
            <Timeline
              feed={untracked(homeFeed)}
              topInset={liquidGlass ? topClearance() : undefined}
              headerHeight={liquidGlass ? topClearance() : undefined}
              bottomInset={CAPTURE_CLEARANCE}
              onScroll={bar.onScroll}
              scrollRef={listRef.set}
              header={spaces().length > 0 ? <SpaceScopes /> : undefined}
              empty={
                space
                  ? { icon: "users-round", title: `Nothing in ${spaceByName(space)?.title ?? "this Space"} yet`, description: "Capture a thought and it lands here." }
                  : everyone
                    ? { icon: "users", title: "Nothing to read yet", description: "Memos you write and others share with you show here." }
                    : { icon: "sticky-note", title: "No memos yet", description: "Capture your first thought with the bar below." }
              }
              testID="timeline"
            />
          );
        }}
        {/* The scroll edge at the top (iOS 26): under the bar the paper fades out, so a card passing beneath it
            dissolves into the bar instead of being cut. Paper on paper: invisible at rest. */}
        <TopEdge />
        <SplitBar
          searchLabel="Search"
          searchAccessibilityLabel="Search memos"
          onSearch={() => search()}
          onCompose={() => compose()}
          hidden={bar.hidden}
          scrollView={listRef()}
          rises
          barTestID="capture-bar"
          searchTestID="bottom-search"
          composeTestID="capture"
        />
      </View>
    </NavPage>
  );
}

function FeedPage(props: {
  title: string;
  feed: ReturnType<typeof feedFor>;
  empty: Parameters<typeof Timeline>[0]["empty"];
  /** A memo written from here starts with this (a tag's page: the tag). */
  composeWith?: string;
  /** A top-level place (Archive): a large title. */
  large?: boolean;
  /** The page's own commands (a saved view's Rename… and Delete), in its ⋯ menu. */
  actions?: PageAction[];
}) {
  const collapsed = signal(false);
  const bar = createBarHider();
  const listRef = signal<ViewRef>();
  return (
    <NavPage
      {...(props.large ? largePlace("bg-background") : header)}
      title={props.title}
      ios={props.actions ? { headerRightItems: [{ key: "page-more", symbol: "ellipsis", label: "More", menu: props.actions.map(systemAction) }] } : undefined}
      headerRight={props.actions ? <PageActionsMenu actions={props.actions} /> : undefined}
    >
      <View class="flex-1 bg-background pb-[env(safe-area-inset-bottom)]">
        <Timeline
          feed={props.feed}
          empty={props.empty}
          topInset={!props.large && liquidGlass ? topClearance() : undefined}
          headerHeight={props.large ? safeArea().top + LARGE_TITLE_BAR : liquidGlass ? topClearance() : undefined}
          onScrollOffset={props.large ? (y) => collapsed.set(y > LARGE_TITLE_COLLAPSE) : undefined}
          bottomInset={props.composeWith ? CAPTURE_CLEARANCE : undefined}
          onScroll={props.composeWith ? bar.onScroll : undefined}
          scrollRef={listRef.set}
          testID="timeline"
        />
        {/* Writing from here: New memo where it is on the home page, at the thumb's corner, starting with the tag. */}
        <If when={props.composeWith}>
          {/* The home's split bar, scoped to the tag: search within it, and New memo starting with it. */}
          <SplitBar
            searchLabel={`Search ${props.title}`}
            onSearch={() => search(`${props.composeWith!.trim()} `)}
            onCompose={() => compose(props.composeWith)}
            hidden={bar.hidden}
            scrollView={listRef()}
            searchTestID="feed-search"
            composeTestID="feed-compose"
          />
        </If>
        {/* Under a large title the edge waits for the title to collapse, at the bar's bottom. */}
        <TopEdge top={props.large ? safeArea().top + NAV_BAR_HEIGHT : 0} visible={!props.large || collapsed()} />
      </View>
    </NavPage>
  );
}

/** A command of a page's ⋯ menu. */
interface PageAction {
  label: string;
  /** The SF Symbol of iOS's menu, and the icon elsewhere. */
  symbol: string;
  icon: IconName;
  destructive?: boolean;
  onSelect: () => void;
  testID: string;
}

const systemAction = (a: PageAction): DesktopMenuItem => ({ label: a.label, symbol: a.symbol, destructive: a.destructive, onSelect: a.onSelect });

/** A page's ⋯ menu on the phones without the system's header menu. */
function PageActionsMenu(props: { actions: PageAction[] }) {
  return (
    <Menu trigger={<IconButton icon="ellipsis" label="More" hasPopup testID="page-more" />}>
      {props.actions.map((a) => (
        <MenuItem label={a.label} icon={a.icon} destructive={a.destructive} onSelect={a.onSelect} testID={a.testID} />
      ))}
    </Menu>
  );
}

/** A saved view's memos, under its emoji and name, with Rename… and Delete in its menu. */
function ViewPage(props: { view: string }) {
  const view = untracked(() => viewByName(props.view));
  if (!view)
    return (
      <NavPage {...solidHeader} title="Saved view">
        <View class="flex-1 bg-background">
          <Empty icon="bookmark" title="This view is gone" description="It was deleted, here or on the web." class="flex-1" />
        </View>
      </NavPage>
    );
  return (
    <FeedPage
      title={`${viewEmoji(viewByName(props.view) ?? view)} ${viewTitle(viewByName(props.view) ?? view)}`}
      feed={untracked(() => feedFor(scoped({ state: "NORMAL", filter: view.filter })))}
      empty={{ icon: "bookmark", title: "Nothing in this view", description: "Memos matching it show here as you write them." }}
      actions={[
        { label: "Rename…", symbol: "pencil", icon: "pencil", onSelect: () => renameViewPrompt(viewByName(props.view) ?? view), testID: "view-rename" },
        { label: "Delete view", symbol: "trash", icon: "trash-2", destructive: true, onSelect: () => void deleteViewPrompt(viewByName(props.view) ?? view), testID: "view-delete" },
      ]}
    />
  );
}

function SearchPage(props: { query?: string }) {
  if (!untracked(areTagsLoaded)) void refreshTags();
  const text = signal(props.query ?? "");
  const settled = signal(props.query ?? "");
  effect(() => {
    const value = text();
    const timer = setTimeout(() => settled.set(value), 250);
    return () => clearTimeout(timer);
  });
  // Quick filters (Open tasks, This week, Files…), alone or with words.
  const filters = signal<MemoFilter[]>([]);
  const toggleFilter = (id: MemoFilter) => {
    haptics.selection();
    filters.update((list) => (list.includes(id) ? list.filter((f) => f !== id) : [...list, id]));
  };
  const feed = computed(() => feedFor(timelineScoped({ state: "NORMAL", text: settled(), filters: filters() })));
  // A search worth keeping: words, or a filter.
  const savable = () => viewsSupported() && (!!settled().trim() || filters().length > 0);
  const save = () => {
    haptics.selection();
    const search = { text: untracked(settled), filters: untracked(filters) };
    saveAsView(viewFilter(search), suggestedTitle(search));
  };
  const filterLabel = () =>
    filters()
      .map((id) => FILTERS.find((f) => f.id === id)?.label ?? id)
      .join(", ");
  // iOS 26's search: the field floats at the foot in Liquid Glass, over the results and above the keyboard.
  const bottom = () => Math.max(safeArea().bottom, keyboardFrame().height);
  const resultsRef = signal<ViewRef>();
  return (
    <NavPage
      {...header}
      title="Search"
      ios={{ headerRightItems: savable() ? [{ key: "search-save", symbol: "bookmark", label: "Save as view", onPress: save }] : [] }}
      headerRight={
        <If when={savable()}>
          <IconButton icon="bookmark" label="Save as view" onPress={save} testID="search-save" />
        </If>
      }
    >
      <View class="flex-1 bg-background" style={liquidGlass ? { paddingTop: topClearance() } : undefined}>
        {/* The quick filters, a row of pills under the header: each narrows the results, alone or with words. A tap
            toggles one at once, with the keyboard up too (it would otherwise only put the keyboard away). */}
        <Scroll horizontal scrollbar={false} class="grow-0" contentClass="flex-row gap-2 px-4 pt-1 pb-2" keyboardShouldPersistTaps="handled">
          <Each of={FILTERS} key={(f) => f.id}>
            {(filter) => (
              <Pill
                label={filter().label}
                leading={<Icon name={filter().icon} size={14} tone={filters().includes(filter().id) ? "onSolid" : "muted"} />}
                selected={filters().includes(filter().id)}
                onPress={() => toggleFilter(filter().id)}
                testID={`filter-${filter().id}`}
              />
            )}
          </Each>
        </Scroll>
        {() => {
          const query = settled().trim();
          const filtered = filters().length > 0;
          // Centered in the room the keyboard and the floating field leave, so neither covers it.
          if (!query && !filtered)
            return (
              // Scrolls (a small phone, a large text size) and a drag puts the keyboard away.
              <Scroll ref={resultsRef.set} class="flex-1" contentClass="grow" keyboardDismissMode="on-drag" contentStyle={{ paddingBottom: bottom() + SEARCH_CLEARANCE - 24 }}>
                <Empty
                  icon="search"
                  title="Search your memos"
                  description="Find memos by any word, or jump to a tag."
                  // The most used tags, a tap from their memos.
                  action={
                    <If when={tags().length > 0}>
                      <View class="max-w-96 flex-row flex-wrap justify-center gap-2 pt-2">
                        <Each of={tags().slice(0, 8)} key={(t) => t.tag}>
                          {(entry) => <Pill label={`#${entry().tag}`} tone="tag" onPress={() => openTag(entry().tag)} testID={`search-tag-${entry().tag}`} />}
                        </Each>
                      </View>
                    </If>
                  }
                  class="flex-1"
                />
              </Scroll>
            );
          const count = () => feed().memos().length;
          // Each match marked in the warm highlight, and how many there are above them, as on the desktop.
          return (
            <SearchHighlight.Provider value={query}>
              <Timeline
                feed={feed()}
                bottomInset={SEARCH_CLEARANCE + bottom()}
                scrollRef={resultsRef.set}
                headerKind="label"
                header={
                  <If when={count() > 0}>
                    <Text class="px-1 text-sm text-muted-foreground tabular-nums">
                      {query
                        ? `${count()}${feed().hasMore() ? "+" : ""} ${count() === 1 ? "memo contains" : "memos contain"} “${query}”${filtered ? ` · ${filterLabel()}` : ""}`
                        : `${count()}${feed().hasMore() ? "+" : ""} ${count() === 1 ? "memo" : "memos"} · ${filterLabel()}`}
                    </Text>
                  </If>
                }
                empty={{
                  icon: "search",
                  title: "No matches",
                  description: query ? `Nothing you wrote contains “${query}”${filtered ? ` with these filters` : ""}.` : "No memo answers these filters.",
                }}
                testID="search-results"
              />
            </SearchHighlight.Provider>
          );
        }}
        <TopEdge />
        <View
          class={`absolute right-0 left-0 bottom-0 px-4 pt-14 ${scrollEdge}`}
          style={{ paddingBottom: keyboardFrame().height > 0 ? keyboardFrame().height + 12 : safeArea().bottom, pointerEvents: "box-none" }}
          ios={liquidGlass && resultsRef() && keyboardFrame().height === 0 ? { scrollEdgeElement: { scrollView: resultsRef()!, edge: "bottom" } } : undefined}
        >
          <GlassBar shape="pill">
            <SearchField
              value={text()}
              onChange={text.set}
              // Searching inside a Space says so, as the results are only its memos.
              placeholder={selectedSpace() ? `Search ${spaceByName(selectedSpace())?.title ?? "this Space"}` : "Search memos"}
              label="Search memos"
              autoFocus
              bare
              class="flex-1"
              testID="search-field"
            />
          </GlassBar>
        </View>
      </View>
    </NavPage>
  );
}

/** Whether the user may edit the memo: its commands offer Edit. */
const canEdit = (memo: Memo) => memoCommands(memo).some((c) => c.id === "edit");

/** Room under an open memo's comments for the comment bar. */
const COMMENT_CLEARANCE = 80;

function MemoPage(props: { memo: string }) {
  const memo = () => memoByName(props.memo);
  const thread = createCommentThread(props.memo);
  // A server's memo (not a comment) takes comments.
  const docked = () => account()?.kind === "server" && !!memo() && !memo()!.parent;
  // What the memo shares: its web address on a server, its text on the device.
  const sharable = () => !!memo() && memoCommands(memo()!).some((c) => c.id === "share");
  let shareAnchor: ViewRef | undefined;
  const scrollRef = signal<ViewRef>();
  const bottom = () => Math.max(safeArea().bottom, keyboardFrame().height);
  return (
    <NavPage
      {...header}
      // No title: the memo's own words head the page (Notes).
      title=""
      ios={{
        // Edit at hand (a notes app's first command), the rest in the ⋯ menu: one glass capsule.
        headerRightItems: memo()
          ? [
              { key: "memo-page-more", symbol: "ellipsis", label: "Memo actions", menu: headerMenuItems(memo()!) },
              ...(canEdit(memo()!) ? [{ key: "memo-page-edit", symbol: "pencil", label: "Edit", onPress: () => editMemo(memo()!.name) }] : []),
            ]
          : [],
      }}
      headerRight={
        <If when={memo()}>
          {(m) => (
            <View class="flex-row items-center">
              <If when={canEdit(m())}>
                <IconButton icon="pencil" label="Edit" onPress={() => editMemo(m().name)} testID="memo-page-edit" />
              </If>
              <Menu trigger={<IconButton icon="ellipsis" label="Memo actions" hasPopup testID="memo-page-more" />}>
                <MemoMenuItems memo={m()} />
              </Menu>
            </View>
          )}
        </If>
      }
    >
      <View class="flex-1 bg-background">
        <Scroll
          ref={scrollRef.set}
          class="flex-1"
          contentClass="px-4"
          contentStyle={{ paddingTop: topClearance() + 16, paddingBottom: sharable() || docked() ? COMMENT_CLEARANCE + bottom() : safeArea().bottom + 16 }}
          scrollbarInset={liquidGlass ? { top: topClearance() } : undefined}
          keyboardDismissMode="interactive"
        >
          <MemoDetail name={props.memo} comments={docked() ? thread : undefined} />
        </Scroll>
        <TopEdge />
        {/* The comment box at the foot, in Liquid Glass over the scroll edge, riding the keyboard (Messages), and Share
            beside it in a glass circle of the bar's height (the SwiftUI app's foot). On the device, Share alone. */}
        <If when={docked() || sharable()}>
          <View
            class={`absolute right-0 bottom-0 left-0 px-4 pt-10 ${scrollEdge}`}
            style={{ paddingBottom: keyboardFrame().height > 0 ? keyboardFrame().height + 12 : safeArea().bottom, pointerEvents: "box-none" }}
            ios={liquidGlass && scrollRef() && keyboardFrame().height === 0 ? { scrollEdgeElement: { scrollView: scrollRef()!, edge: "bottom" } } : undefined}
          >
            <View class="flex-row items-center justify-end gap-2" style={{ pointerEvents: "box-none" }}>
              <If when={docked()}>
                <GlassBar shape="pill" class="flex-1">
                  <CommentBox thread={thread} bare />
                </GlassBar>
              </If>
              <If when={sharable()}>
                <View ref={shareAnchor}>
                  <IconButton icon="share" label="Share" variant="glass" shape="round" size="lg" onPress={() => void shareMemo(memo()!, shareAnchor)} testID="memo-page-share" />
                </View>
              </If>
            </View>
          </View>
        </If>
      </View>
    </NavPage>
  );
}

function ComposePage(props: { edit?: string }) {
  const memo = props.edit ? untracked(() => memoByName(props.edit!)) : undefined;
  return (
    <NavPage {...solidHeader} title={memo ? "Edit memo" : "New memo"}>
      {/* The controls' glass bar rides the keyboard, and clears the home indicator when it is down. */}
      <View class="flex-1 bg-background px-4 pt-3" style={{ paddingBottom: keyboardFrame().height > 0 ? 4 : Math.max(12, safeArea().bottom - 8) }}>
        <View class="flex-1 pb-[env(keyboard-inset-height)]">
          <Composer memo={memo} variant="page" autoFocus onDone={() => nav.pop()} />
        </View>
      </View>
    </NavPage>
  );
}

/** A grouped list's page (Settings, Tags): its cards stand on the deeper paper, as iOS's grouped backgrounds. */
const groupedHeader = { headerClass: "bg-paper-2 text-foreground tint-primary", headerShadowVisible: false, headerTransparent: liquidGlass } as const;
/** A top-level place reached from the home's menu (Settings, Tags, Archive): a large title, clear at rest and
 * staying clear over Liquid Glass's native scroll edge on iOS 26+ (taking the page's paper on earlier systems). */
const largePlace = (bg: "bg-background" | "bg-paper-2") =>
  ({ headerClass: `${bg} text-foreground tint-primary`, headerShadowVisible: false, headerLargeTitle: true, headerTransparent: true, headerBackgroundOnScroll: !liquidGlass }) as const;

function ScrollPage(props: {
  title: string;
  grouped?: boolean;
  large?: boolean;
  /** Pull to refresh: what reads the page's content again. */
  onRefresh?: () => Promise<void>;
  /** The home's split bar at the foot (the Library, as the SwiftUI app has it): Search, and New memo. */
  capture?: boolean;
  children: JSX.Element;
}) {
  const collapsed = signal(false);
  const bar = createBarHider();
  const scrollRef = signal<ViewRef>();
  const refreshing = signal(false);
  const refresh = props.onRefresh
    ? () => {
        refreshing.set(true);
        void props.onRefresh!().finally(() => refreshing.set(false));
      }
    : undefined;
  return (
    <NavPage {...(props.large ? largePlace(props.grouped ? "bg-paper-2" : "bg-background") : props.grouped ? groupedHeader : header)} title={props.title}>
      <View class={`flex-1 ${props.grouped ? "bg-paper-2" : "bg-background"}`}>
        <Scroll
          ref={scrollRef.set}
          class="flex-1"
          contentClass="px-4 pb-[env(safe-area-inset-bottom)]"
          contentStyle={{
            paddingTop: props.large ? 16 : topClearance() + 16,
            ...(props.capture ? { paddingBottom: safeArea().bottom + CAPTURE_CLEARANCE } : {}),
          }}
          scrollbarInset={!props.large && liquidGlass ? { top: topClearance() } : undefined}
          onScroll={
            props.large || props.capture
              ? (e) => {
                  if (props.large) collapsed.set(e.offset.y > LARGE_TITLE_COLLAPSE);
                  if (props.capture) bar.onScroll(e);
                }
              : undefined
          }
          refreshing={refresh ? refreshing() : undefined}
          onRefresh={refresh}
        >
          {props.children}
        </Scroll>
        <TopEdge
          top={props.large ? safeArea().top + NAV_BAR_HEIGHT : undefined}
          visible={!props.large || collapsed()}
          paper={props.grouped ? "grouped" : undefined}
        />
        <If when={props.capture}>
          <SplitBar
            searchLabel="Search"
            searchAccessibilityLabel="Search memos"
            onSearch={() => search()}
            onCompose={() => compose()}
            hidden={bar.hidden}
            scrollView={scrollRef()}
            paper={props.grouped ? "grouped" : undefined}
            barTestID="library-bar"
            searchTestID="library-search"
            composeTestID="library-compose"
          />
        </If>
      </View>
    </NavPage>
  );
}

function page(route: Route): JSX.Element {
  switch (route.name) {
    case "home":
      return <HomePage />;
    case "archive":
      return (
        <FeedPage
          title="Archive"
          large
          feed={untracked(archiveFeed)}
          empty={{ icon: "archive", title: "Nothing archived", description: "Archived memos leave the timeline and wait here." }}
        />
      );
    case "tag":
      return (
        <FeedPage
          title={`#${route.tag}`}
          feed={untracked(() => feedFor(scoped({ state: "NORMAL", tag: route.tag })))}
          empty={{ icon: "hash", title: `No memos tagged #${route.tag}` }}
          composeWith={`#${route.tag} `}
          large
        />
      );
    case "tags":
      return (
        <ScrollPage title="Tags" grouped large>
          <Card grouped class="px-4 py-1">
            <TagList rowClass="-mx-3" />
          </Card>
        </ScrollPage>
      );
    case "search":
      return <SearchPage query={route.query} />;
    case "memo":
      return <MemoPage memo={route.memo} />;
    case "compose":
      return <ComposePage edit={route.edit} />;
    case "settings":
      return (
        <ScrollPage title="Settings" grouped large>
          <SettingsContent />
        </ScrollPage>
      );
    case "inbox":
      return (
        <ScrollPage title="Inbox" grouped large onRefresh={refreshInbox}>
          <InboxContent />
        </ScrollPage>
      );
    case "library":
      return (
        <ScrollPage title="Library" grouped large capture>
          <LibraryContent />
        </ScrollPage>
      );
    case "attachments":
      return (
        <ScrollPage title="Files">
          <AttachmentsContent />
        </ScrollPage>
      );
    case "day":
      return (
        <FeedPage
          title={dayName(route.day)}
          feed={untracked(() => feedFor(scoped({ state: "NORMAL", day: route.day })))}
          empty={{ icon: "calendar", title: "Nothing written that day" }}
        />
      );
    case "view":
      return <ViewPage view={route.view} />;
    case "tokens":
      return (
        <ScrollPage title="Access tokens" grouped>
          <AccessTokensContent />
        </ScrollPage>
      );
    case "gallery":
      return (
        <ScrollPage title="Component gallery">
          <GalleryContent />
        </ScrollPage>
      );
    default:
      return <HomePage />;
  }
}

/** Writing, over the page it came from: a new memo, or the one being edited. */
function ComposeSheet() {
  const editing = () => composeSheet()?.edit;
  return (
    <PageSheet open={composeSheet() !== null} onClose={closeComposeSheet} label={editing() ? "Edit memo" : "New memo"} testID="compose-sheet">
      {() => {
        const state = composeSheet();
        if (!state) return null;
        const memo = state.edit ? untracked(() => memoByName(state.edit!)) : undefined;
        return (
          // The controls' glass bar rides the keyboard, and clears the home indicator when it is down.
          <View class="flex-1 px-4 pt-5" style={{ paddingBottom: keyboardFrame().height > 0 ? 4 : Math.max(12, safeArea().bottom - 8) }}>
            <View class="flex-1 pb-[env(keyboard-inset-height)]">
              <Composer memo={memo} variant="page" title={memo ? "Edit memo" : "New memo"} initialText={state.text} autoFocus onDone={closeComposeSheet} />
            </View>
          </View>
        );
      }}
    </PageSheet>
  );
}

export function MobileShell() {
  return (
    <View class="flex-1 bg-background">
      <NavStack state={nav} class="flex-1 bg-background">
        {(route) => page(route)}
      </NavStack>
      <ComposeSheet />
    </View>
  );
}
