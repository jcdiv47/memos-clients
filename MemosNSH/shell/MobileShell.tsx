// The phone: a navigation stack with the system's header and back gesture, and the floating capture bar over the
// timeline.

import { computed, createMotion, effect, type JSX, keyboardFrame, safeArea, Scroll, signal, Text, untracked, View } from "nsh";
import { NavPage, NavStack } from "nsh/base";
import type { MenuItem as DesktopMenuItem } from "nsh/desktop";
import { Composer } from "../components/Composer";
import { SearchHighlight } from "../components/MemoContent";
import { CommentBox, createCommentThread, MemoDetail } from "../components/MemoDetail";
import { account } from "../store/session";
import { headerMenuItems, memoCommands, MemoMenuItems } from "../components/memoCommands";
import type { Memo } from "../api/types";
import { SettingsContent } from "../components/SettingsContent";
import { TagList } from "../components/TagList";
import { Timeline } from "../components/Timeline";
import { GalleryContent } from "../pages/Gallery";
import { closeComposeSheet, compose, composeSheet, editMemo, go, nav, openTag, type Route, search } from "../nav";
import { archiveFeed, areTagsLoaded, feedFor, homeFeed, memoByName, refreshTags, scoped, tags } from "../store/memos";
import { selectedSpace, selectSpace, spaceByName, spaceLabel, spaces } from "../store/spaces";
import { Button, Card, duration, Empty, PageSheet, Pill, GlassBar, haptics, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, SearchField } from "../ui";

/** The system header in the app's paper, title and buttons in its ink and tint, in both appearances. */
const header = { headerClass: "bg-background text-foreground tint-primary", headerShadowVisible: false } as const;
/** The home page's large title: no background class, which iOS would paint over the large title (the system bar's
 * own material shows the paper beneath it). */
const largeTitleHeader = { headerClass: "bg-background text-foreground tint-primary", headerShadowVisible: false, headerTransparent: true, headerBackgroundOnScroll: true } as const;

/** Under a bar floating at the foot: the paper fading in toward the screen's edge. */
const scrollEdge = "bg-linear-to-t from-background from-55% via-background/85 via-78% to-background/0";

/** Under a page's header, the paper fading out over 16 points, so cards scrolling up dissolve into the bar rather than
 * being cut at its edge. Paper on paper: invisible at rest. */
function TopEdge(props: {
  /** Under a transparent header: where its collapsed bar ends. */
  top?: number;
  /** Shown (default true). */
  visible?: boolean;
  /** The page's paper: a grouped list's deeper one. */
  paper?: "grouped";
}) {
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

/** Room under the last memo for the capture bar. */
const CAPTURE_CLEARANCE = 96;
/** Room under the last result for the search bar. */
const SEARCH_CLEARANCE = 88;

function CaptureBar() {
  // The bar settles up into place as the home page appears.
  const rise = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [10, 0] }, duration: duration.base, easing: "easeOut" } });
  const capture = () => {
    haptics.impact("light");
    compose();
  };
  return (
    // The scroll edge (iOS 26): the paper rises behind the bar, so the memos passing under its glass never compete
    // with its words.
    <View class={`absolute right-0 bottom-0 left-0 px-4 pt-10 pb-[env(safe-area-inset-bottom)] ${scrollEdge}`} style={{ pointerEvents: "box-none" }}>
      {/* Liquid Glass over the timeline; the commit inside is a solid primary, never glass on glass. */}
      <View style={rise.style}>
        {/* iOS 26's split bottom bar, as Notes has it: search in its own glass pill, and writing a new memo the
            prominent glass circle beside it. Two controls, two actions, both in thumb's reach. */}
        <View class="mb-3 flex-row items-center gap-2">
          <GlassBar shape="pill" class="flex-1" testID="capture-bar">
            <Button
              label="Search"
              variant="prompt"
              icon="search"
              accessibilityLabel="Search memos"
              onPress={() => {
                haptics.selection();
                search();
              }}
              // 40 points inside the pill's 4-point inset: the pill stands 48 tall, as the compose circle beside it.
              // The Search page's field geometry (12pt inset), so nothing shifts as it opens.
                  class="min-h-10 flex-1 rounded-full px-3"
              testID="bottom-search"
            />
          </GlassBar>
          <IconButton icon="square-pen" label="New memo" variant="glassProminent" shape="round" size="lg" onPress={capture} testID="capture" />
        </View>
      </View>
    </View>
  );
}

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
  // The places first; the Space (also the pills over the timeline) after them, for when the pills have scrolled away.
  return [
    {
      label: "",
      inline: true,
      submenu: [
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

function HomePage() {
  // The scroll edge under the bar shows only once the large title has gone up into it: at rest it would fade the
  // title itself.
  const collapsed = signal(false);
  return (
    <NavPage
      {...largeTitleHeader}
      title={selectedSpace() ? (spaceByName(selectedSpace())?.title ?? "Memos") : "Memos"}
      headerLargeTitle
      // iOS: the system's bar buttons, in Liquid Glass, the ⋯ opening the system's menu. `headerRight` stays the
      // header of the other phones.
      ios={{
        headerRightItems: [
          // Search lives at the foot, beside New memo (Notes): the header keeps the menu.
          { key: "home-more", symbol: "ellipsis", label: "More", menu: homeMenu() },
        ],
      }}
      headerRight={
        <View class="flex-row items-center">
          <IconButton icon="search" label="Search" onPress={() => search()} testID="open-search" />
          <Menu trigger={<IconButton icon="ellipsis" label="More" hasPopup testID="home-more" />}>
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
          // Another Space builds the timeline again, from its top.
          const space = selectedSpace();
          return (
            <Timeline
              feed={untracked(homeFeed)}
              bottomInset={CAPTURE_CLEARANCE}
              headerHeight={safeArea().top + LARGE_TITLE_BAR}
              onScrollOffset={(y) => collapsed.set(y > LARGE_TITLE_COLLAPSE)}
              header={spaces().length > 0 ? <SpaceScopes /> : undefined}
              empty={
                space
                  ? { icon: "users-round", title: `Nothing in ${spaceByName(space)?.title ?? "this Space"} yet`, description: "Capture a thought and it lands here." }
                  : { icon: "sticky-note", title: "No memos yet", description: "Capture your first thought with the bar below." }
              }
              testID="timeline"
            />
          );
        }}
        {/* The scroll edge at the top (iOS 26): under the collapsed header the paper fades out over 20 points, so a
            card passing beneath it dissolves into the bar instead of being cut. Paper on paper: invisible at rest. */}
        <TopEdge top={safeArea().top + NAV_BAR_HEIGHT} visible={collapsed()} />
        <CaptureBar />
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
}) {
  const write = () => {
    haptics.impact("light");
    compose(props.composeWith);
  };
  const collapsed = signal(false);
  return (
    <NavPage
      {...(props.large ? largePlace("bg-background") : header)}
      title={props.title}
    >
      <View class="flex-1 bg-background pb-[env(safe-area-inset-bottom)]">
        <Timeline
          feed={props.feed}
          empty={props.empty}
          headerHeight={props.large ? safeArea().top + LARGE_TITLE_BAR : undefined}
          onScrollOffset={props.large ? (y) => collapsed.set(y > LARGE_TITLE_COLLAPSE) : undefined}
          bottomInset={props.composeWith ? CAPTURE_CLEARANCE : undefined}
          testID="timeline"
        />
        {/* Writing from here: New memo where it is on the home page, at the thumb's corner, starting with the tag. */}
        <If when={props.composeWith}>
          {/* The home's split bar, scoped to the tag: search within it, and New memo starting with it. */}
          <View class={`absolute right-0 bottom-0 left-0 px-4 pt-10 pb-[env(safe-area-inset-bottom)] ${scrollEdge}`} style={{ pointerEvents: "box-none" }}>
            <View class="mb-3 flex-row items-center gap-2">
              <GlassBar shape="pill" class="flex-1">
                <Button
                  label={`Search ${props.title}`}
                  variant="prompt"
                  icon="search"
                  onPress={() => {
                    haptics.selection();
                    search(`${props.composeWith!.trim()} `);
                  }}
                  // The Search page's field geometry (12pt inset), so nothing shifts as it opens.
                  class="min-h-10 flex-1 rounded-full px-3"
                  testID="feed-search"
                />
              </GlassBar>
              <IconButton icon="square-pen" label="New memo" variant="glassProminent" shape="round" size="lg" onPress={write} testID="feed-compose" />
            </View>
          </View>
        </If>
        {/* Under a large title the edge waits for the title to collapse, at the bar's bottom. */}
        <TopEdge top={props.large ? safeArea().top + NAV_BAR_HEIGHT : 0} visible={!props.large || collapsed()} />
      </View>
    </NavPage>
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
  const feed = computed(() => feedFor(scoped({ state: "NORMAL", text: settled() })));
  // iOS 26's search: the field floats at the foot in Liquid Glass, over the results and above the keyboard.
  const bottom = () => Math.max(safeArea().bottom, keyboardFrame().height);
  return (
    <NavPage {...header} title="Search">
      <View class="flex-1 bg-background">
        {() => {
          const query = settled().trim();
          // Centered in the room the keyboard and the floating field leave, so neither covers it.
          if (!query)
            return (
              // Scrolls (a small phone, a large text size) and a drag puts the keyboard away.
              <Scroll class="flex-1" contentClass="grow" keyboardDismissMode="on-drag" contentStyle={{ paddingBottom: bottom() + SEARCH_CLEARANCE - 24 }}>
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
                headerKind="label"
                header={
                  <If when={count() > 0}>
                    <Text class="px-1 text-sm text-muted-foreground tabular-nums">
                      {`${count()}${feed().hasMore() ? "+" : ""} ${count() === 1 ? "memo contains" : "memos contain"} “${query}”`}
                    </Text>
                  </If>
                }
                empty={{ icon: "search", title: "No matches", description: `Nothing you wrote contains “${query}”.` }}
                testID="search-results"
              />
            </SearchHighlight.Provider>
          );
        }}
        <TopEdge />
        <View class={`absolute right-0 left-0 bottom-0 px-4 pt-14 ${scrollEdge}`} style={{ paddingBottom: bottom() + 12, pointerEvents: "box-none" }}>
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
          class="flex-1"
          contentClass="px-4 pt-4"
          contentStyle={{ paddingBottom: docked() ? COMMENT_CLEARANCE + bottom() : safeArea().bottom + 16 }}
          keyboardDismissMode="interactive"
        >
          <MemoDetail name={props.memo} comments={docked() ? thread : undefined} />
        </Scroll>
        <TopEdge />
        {/* The comment box at the foot, in Liquid Glass over the scroll edge, riding the keyboard (Messages). */}
        <If when={docked()}>
          <View class={`absolute right-0 bottom-0 left-0 px-4 pt-10 ${scrollEdge}`} style={{ paddingBottom: bottom() + 12, pointerEvents: "box-none" }}>
            <GlassBar shape="pill">
              <CommentBox thread={thread} bare />
            </GlassBar>
          </View>
        </If>
      </View>
    </NavPage>
  );
}

function ComposePage(props: { edit?: string }) {
  const memo = props.edit ? untracked(() => memoByName(props.edit!)) : undefined;
  return (
    <NavPage {...header} title={memo ? "Edit memo" : "New memo"}>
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
const groupedHeader = { headerClass: "bg-paper-2 text-foreground tint-primary", headerShadowVisible: false } as const;
/** A top-level place reached from the home's menu (Settings, Tags, Archive): a large title, as the home has, the bar
 * clear at rest and taking the page's paper once the content scrolls under it. */
const largePlace = (bg: "bg-background" | "bg-paper-2") =>
  ({ headerClass: `${bg} text-foreground tint-primary`, headerShadowVisible: false, headerLargeTitle: true, headerTransparent: true, headerBackgroundOnScroll: true }) as const;

function ScrollPage(props: { title: string; grouped?: boolean; large?: boolean; children: JSX.Element }) {
  const collapsed = signal(false);
  return (
    <NavPage {...(props.large ? largePlace(props.grouped ? "bg-paper-2" : "bg-background") : props.grouped ? groupedHeader : header)} title={props.title}>
      <View class={`flex-1 ${props.grouped ? "bg-paper-2" : "bg-background"}`}>
        <Scroll
          class="flex-1"
          contentClass="px-4 pt-4 pb-[env(safe-area-inset-bottom)]"
          onScroll={props.large ? (e) => collapsed.set(e.offset.y > LARGE_TITLE_COLLAPSE) : undefined}
        >
          {props.children}
        </Scroll>
        <TopEdge
          top={props.large ? safeArea().top + NAV_BAR_HEIGHT : undefined}
          visible={!props.large || collapsed()}
          paper={props.grouped ? "grouped" : undefined}
        />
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
