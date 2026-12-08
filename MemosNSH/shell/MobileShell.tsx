// The phone: a navigation stack with the system's header and back gesture, and the floating capture bar over the
// timeline.

import { computed, createMotion, effect, type JSX, keyboardFrame, safeArea, Scroll, signal, untracked, View } from "nsh";
import { NavPage, NavStack } from "nsh/base";
import type { MenuItem as DesktopMenuItem } from "nsh/desktop";
import { Composer } from "../components/Composer";
import { MemoDetail } from "../components/MemoDetail";
import { headerMenuItems, MemoMenuItems } from "../components/memoCommands";
import { SettingsContent } from "../components/SettingsContent";
import { TagList } from "../components/TagList";
import { Timeline } from "../components/Timeline";
import { GalleryContent } from "../pages/Gallery";
import { compose, go, nav, type Route, search } from "../nav";
import { archiveFeed, feedFor, homeFeed, memoByName, scoped } from "../store/memos";
import { selectedSpace, selectSpace, spaceByName, spaceLabel, spaces } from "../store/spaces";
import { Button, duration, Empty, GlassBar, haptics, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, SearchField } from "../ui";

/** The system header in the app's paper, title and buttons in its ink and tint, in both appearances. */
const header = { headerClass: "bg-background text-foreground tint-primary", headerShadowVisible: false } as const;
/** The home page's large title: no background class, which iOS would paint over the large title (the system bar's
 * own material shows the paper beneath it). */
const largeTitleHeader = { headerClass: "text-foreground tint-primary", headerShadowVisible: false } as const;

/** Under a bar floating at the foot: the paper fading in toward the screen's edge. */
const scrollEdge = "bg-linear-to-t from-background from-70% via-background/92 to-background/0";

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
    <View class={`absolute right-0 bottom-0 left-0 px-4 pt-14 pb-[env(safe-area-inset-bottom)] ${scrollEdge}`} style={{ pointerEvents: "box-none" }}>
      {/* Liquid Glass over the timeline; the commit inside is a solid primary, never glass on glass. */}
      <View style={rise.style}>
        <GlassBar class="mb-2" testID="capture-bar">
          <Button label="Capture a thought…" variant="prompt" accessibilityLabel="New memo" onPress={capture} class="flex-1 rounded-(--radius-panel)" testID="capture" />
          <IconButton icon="plus" label="New memo" variant="primary" class="rounded-full" onPress={capture} />
        </GlassBar>
      </View>
    </View>
  );
}

/** The home page's header menu, the system's (`UIMenu` in Liquid Glass): the Spaces as one choice, then the places. */
function homeMenu(): DesktopMenuItem[] {
  const spaceItems: DesktopMenuItem[] =
    spaces().length > 0
      ? [
          {
            label: "Spaces",
            inline: true,
            submenu: [
              { label: "All Spaces", symbol: "square.stack", checked: !selectedSpace(), onSelect: () => selectSpace(null) },
              ...spaces().map(
                (space): DesktopMenuItem => ({
                  label: spaceLabel(space),
                  symbol: space.icon?.emoji ? undefined : "person.2",
                  checked: selectedSpace() === space.name,
                  onSelect: () => selectSpace(space.name),
                }),
              ),
            ],
          },
        ]
      : [];
  return [
    ...spaceItems,
    {
      label: "Go",
      inline: true,
      submenu: [
        { label: "Tags", symbol: "number", onSelect: () => nav.push({ name: "tags" }) },
        { label: "Archive", symbol: "archivebox", onSelect: () => go({ kind: "archive" }) },
      ],
    },
    { label: "Settings", symbol: "gearshape", onSelect: () => go({ kind: "settings" }) },
  ];
}

function HomePage() {
  return (
    <NavPage
      {...largeTitleHeader}
      title={selectedSpace() ? (spaceByName(selectedSpace())?.title ?? "Memos") : "Memos"}
      headerLargeTitle
      // iOS: the system's bar buttons, in Liquid Glass, the ⋯ opening the system's menu. `headerRight` stays the
      // header of the other phones.
      ios={{
        headerRightItems: [
          { key: "home-more", symbol: "ellipsis", label: "More", menu: homeMenu() },
          { key: "open-search", symbol: "magnifyingglass", label: "Search", onPress: () => search() },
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
              empty={
                space
                  ? { icon: "users-round", title: `Nothing in ${spaceByName(space)?.title ?? "this Space"} yet`, description: "Capture a thought and it lands here." }
                  : { icon: "sticky-note", title: "No memos yet", description: "Capture your first thought with the bar below." }
              }
              testID="timeline"
            />
          );
        }}
        <CaptureBar />
      </View>
    </NavPage>
  );
}

function FeedPage(props: { title: string; feed: ReturnType<typeof feedFor>; empty: Parameters<typeof Timeline>[0]["empty"] }) {
  return (
    <NavPage {...header} title={props.title}>
      <View class="flex-1 bg-background pb-[env(safe-area-inset-bottom)]">
        <Timeline feed={props.feed} empty={props.empty} testID="timeline" />
      </View>
    </NavPage>
  );
}

function SearchPage(props: { query?: string }) {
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
          if (!query) return <Empty icon="search" title="Search your memos" description="Find memos by any word they contain." class="flex-1" />;
          return (
            <Timeline
              feed={feed()}
              bottomInset={SEARCH_CLEARANCE}
              empty={{ icon: "search", title: "No matches", description: `Nothing you wrote contains “${query}”.` }}
              testID="search-results"
            />
          );
        }}
        <View class={`absolute right-0 left-0 bottom-0 px-4 pt-14 ${scrollEdge}`} style={{ paddingBottom: bottom() + 8, pointerEvents: "box-none" }}>
          <GlassBar>
            <SearchField
              value={text()}
              onChange={text.set}
              placeholder="Search memos"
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

function MemoPage(props: { memo: string }) {
  const memo = () => memoByName(props.memo);
  return (
    <NavPage
      {...header}
      title="Memo"
      ios={{
        headerRightItems: memo() ? [{ key: "memo-page-more", symbol: "ellipsis", label: "Memo actions", menu: headerMenuItems(memo()!) }] : [],
      }}
      headerRight={
        <If when={memo()}>
          {(m) => (
            <Menu trigger={<IconButton icon="ellipsis" label="Memo actions" hasPopup testID="memo-page-more" />}>
              <MemoMenuItems memo={m()} />
            </Menu>
          )}
        </If>
      }
    >
      <Scroll class="flex-1 bg-background" contentClass="px-4 pt-4 pb-[env(safe-area-inset-bottom)]" keyboardDismissMode="interactive">
        <MemoDetail name={props.memo} variant="page" />
      </Scroll>
    </NavPage>
  );
}

function ComposePage(props: { edit?: string }) {
  const memo = props.edit ? untracked(() => memoByName(props.edit!)) : undefined;
  return (
    <NavPage {...header} title={memo ? "Edit memo" : "New memo"}>
      <View class="flex-1 bg-background px-4 pt-3" style={{ paddingBottom: 12 }}>
        <View class="flex-1 pb-[env(keyboard-inset-height)]">
          <Composer memo={memo} variant="page" autoFocus onDone={() => nav.pop()} />
        </View>
      </View>
    </NavPage>
  );
}

function ScrollPage(props: { title: string; children: JSX.Element }) {
  return (
    <NavPage {...header} title={props.title}>
      <Scroll class="flex-1 bg-background" contentClass="px-4 pt-4 pb-[env(safe-area-inset-bottom)]">
        {props.children}
      </Scroll>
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
        />
      );
    case "tags":
      return (
        <ScrollPage title="Tags">
          <TagList />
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
        <ScrollPage title="Settings">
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

export function MobileShell() {
  return (
    <NavStack state={nav} class="flex-1 bg-background">
      {(route) => page(route)}
    </NavStack>
  );
}
