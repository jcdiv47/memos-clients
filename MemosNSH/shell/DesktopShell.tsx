// The desktop workspace: sidebar · timeline, the window's own title bar, the menu bar and the keyboard. A memo opens over
// the timeline, and closes back to it.

import { cleanup, computed, effect, keymap, type JSX, Scroll, signal, Text, untracked, View } from "nsh";
import { currentWindow, Menu as AppMenu } from "nsh/desktop";
import { Composer } from "../components/Composer";
import { SearchHighlight } from "../components/MemoContent";
import { ACCESSORY_HEADER_HEIGHT, PAGE_CONTENT_TOP, PAGE_HEADER_HEIGHT, PageHeader } from "../components/PageHeader";
import { SettingsContent } from "../components/SettingsContent";
import { emptyTop, READABLE, Timeline } from "../components/Timeline";
import { Gallery } from "../pages/Gallery";
import {
  compose,
  composeRequest,
  destination,
  go,
  leaveMemoPage,
  openTag,
  openedMemo,
  search,
  sidebarVisible,
  toggleSidebar,
  searchQuery,
  searchRequest,
  setSearchQuery,
} from "../nav";
import { archiveFeed, type Feed, feedFor, homeFeed, scoped, tags, timelineScoped } from "../store/memos";
import { everyoneShown } from "../store/scope";
import { viewByName, viewEmoji, viewsSupported, viewTitle } from "../store/views";
import { deleteViewPrompt, renameViewPrompt, saveAsView } from "../components/SavedViews";
import { suggestedTitle, viewFilter } from "../lib/viewFilter";
import { selectedSpace, spaceByName, spaceLabel } from "../store/spaces";
import { Button, Chip, Empty, GlassBar, IconButton, type InputRef, Menu, MenuItem, MenuSeparator, SearchField } from "../ui";
import { MemoPageContent, MemoSheet, type SheetDepth } from "./MemoSheet";
import { Sidebar } from "./Sidebar";
import { InboxContent } from "../components/Inbox";
import { AttachmentsContent, dayName, LibraryContent } from "../components/Library";
import { refreshInbox } from "../store/inbox";

function refreshButton(feed: () => Feed) {
  return (
    <IconButton
      icon="refresh-cw"
      label="Refresh"
      shortcut={keymap.label("mod+r")}
      loading={feed().status() === "refreshing" || feed().status() === "loading"}
      onPress={() => void feed().refresh()}
      testID="refresh"
    />
  );
}

function TimelinePage(props: {
  title: string;
  /** The home timeline: inside a Space, the Space is its title. */
  home?: boolean;
  /** Nothing is written here (the archive): its toolbar has no New Memo. */
  readOnly?: boolean;
  /** Before the title, quieter (a tag page's "#"). */
  titleMark?: string;
  feed: () => Feed;
  header?: JSX.Element;
  empty: Parameters<typeof Timeline>[0]["empty"];
  /** Before the title, its emoji (a saved view's). */
  titleEmoji?: string;
  /** The page's own commands (a saved view's), in a ⋯ menu at the toolbar's end. */
  menu?: JSX.Element;
}) {
  const space = () => (selectedSpace() ? spaceByName(selectedSpace()) : undefined);
  const scrolled = signal(false);
  return (
    <View class="flex-1">
      <Timeline
        feed={props.feed()}
        header={props.header}
        empty={props.empty}
        topInset={PAGE_HEADER_HEIGHT}
        onScrolledChange={(s) => scrolled.set(s)}
        testID="timeline"
      />
      <PageHeader
        floating
        scrolled={scrolled()}
        // A Space's own timeline is titled by the Space; other pages inside it name it beside their title.
        title={props.home && space() ? space()!.title : props.title}
        titleEmoji={props.home ? space()?.icon?.emoji : props.titleEmoji}
        titleMark={props.titleMark}
        subtitle={!props.home && space() ? spaceLabel(space()) : undefined}
        toolbar={
          <GlassBar shape="capsule">
            {/* A steady toolbar: New Memo wherever something can be written (⌘N works everywhere). */}
            <If when={!props.readOnly}>
              <IconButton icon="square-pen" label="New memo" shortcut={keymap.label("mod+n")} onPress={compose} testID="new-memo" />
            </If>
            {/* The sidebar has Search; with it hidden, the toolbar does. */}
            <If when={!sidebarVisible()}>
              <IconButton icon="search" label="Search" shortcut={keymap.label("mod+f")} onPress={() => search()} />
            </If>
            {refreshButton(props.feed)}
            {props.menu}
          </GlassBar>
        }
      />
    </View>
  );
}

/** Where the search page's content starts: under its header and the field in it. */
const SEARCH_TOP = ACCESSORY_HEADER_HEIGHT + 16;

/** The searches of this session, newest first: what the empty search page offers again. */
const recentSearches = signal<string[]>([]);

function rememberSearch(text: string) {
  const query = text.trim();
  if (query.length < 2) return;
  recentSearches.update((list) => [query, ...list.filter((q) => q.toLowerCase() !== query.toLowerCase())].slice(0, 6));
}

function SearchPage() {
  let field: InputRef | undefined;
  // A search is kept once the user moves on from it: to another page, or by clearing the field.
  cleanup(() => rememberSearch(untracked(searchQuery)));
  let last = untracked(searchQuery);
  effect(() => {
    const text = searchQuery();
    if (!text.trim() && last.trim()) rememberSearch(last);
    last = text;
  });
  // The query settles for a moment before it becomes a new feed.
  const settled = signal(untracked(searchQuery));
  effect(() => {
    const text = searchQuery();
    const timer = setTimeout(() => settled.set(text), 250);
    return () => clearTimeout(timer);
  });
  effect(() => {
    searchRequest();
    field?.focus();
  });
  const feed = computed(() => feedFor(timelineScoped({ state: "NORMAL", text: settled() })));
  const height = signal(0);
  const save = () => {
    const search = { text: untracked(settled) };
    saveAsView(viewFilter(search), suggestedTitle(search));
  };
  const scrolled = signal(false);
  return (
    <View class="flex-1" onLayout={({ bounds }) => height.set(bounds.size.height)}>
      {() => {
        const text = settled().trim();
        if (!text) {
          return (
            // Where a timeline's empty message sits: under the header's room and the list's top padding.
            <View class={`w-full ${READABLE}`} style={{ paddingTop: SEARCH_TOP + Math.max(24, emptyTop(height(), SEARCH_TOP) - 48) }}>
              <Empty
                icon="search"
                title="Search your memos"
                description={`Find any word you remember, or a #tag, in ${selectedSpace() ? spaceLabel(spaceByName(selectedSpace())) : "all your Spaces"}.`}
                action={
                  // A way in without typing: this session's searches again, or else the most used tags.
                  <If
                    when={recentSearches().length > 0}
                    else={
                      // The sidebar lists the tags already: with it showing, a hint instead.
                      <If
                        when={tags().length > 0 && !sidebarVisible()}
                        else={null}
                      >
                        <View class="items-center gap-2 pt-2">
                          <Text class="text-xs text-muted-foreground">Or browse a tag</Text>
                          <View class="max-w-130 flex-row flex-wrap justify-center gap-1.5">
                            <Each of={tags().slice(0, 6)} key={(t) => t.tag}>
                              {(entry) => <Chip label={`#${entry().tag}`} onPress={() => openTag(entry().tag)} testID={`search-tag-${entry().tag}`} />}
                            </Each>
                          </View>
                        </View>
                      </If>
                    }
                  >
                    <View class="items-center gap-2 pt-2">
                      <Text class="text-xs text-muted-foreground">Recent searches</Text>
                      <View class="max-w-130 flex-row flex-wrap justify-center gap-1.5">
                        <Each of={recentSearches()} key={(q) => q}>
                          {(query) => <Button label={query()} icon="search" size="sm" variant="secondary" onPress={() => setSearchQuery(query())} />}
                        </Each>
                      </View>
                    </View>
                  </If>
                }
              />
            </View>
          );
        }
        const count = () => feed().memos().length;
        return (
          <SearchHighlight.Provider value={text}>
            <Timeline
              feed={feed()}
              topInset={ACCESSORY_HEADER_HEIGHT - 4}
              headerKind="label"
              onScrolledChange={(s) => scrolled.set(s)}
              header={
                <If when={count() > 0}>
                  <Text class="px-1 text-xs text-muted-foreground tabular-nums">
                    {`${count()}${feed().hasMore() ? "+" : ""} ${count() === 1 ? "memo contains" : "memos contain"} “${text}”`}
                  </Text>
                </If>
              }
              empty={{ icon: "search", title: "No matches", description: `Nothing you wrote contains “${text}”.` }}
              testID="search-results"
            />
          </SearchHighlight.Provider>
        );
      }}
      <PageHeader
        floating
        scrolled={scrolled() && !!settled().trim()}
        title="Search"
        subtitle={selectedSpace() ? spaceLabel(spaceByName(selectedSpace())) : undefined}
        toolbar={
          <If when={viewsSupported() && !!settled().trim()}>
            <GlassBar shape="capsule">
              <IconButton icon="bookmark" label="Save as view" onPress={save} testID="search-save" />
            </GlassBar>
          </If>
        }
        // The page's one input leads, under its title in the column the results fill.
        accessory={
          <SearchField
            ref={(node) => (field = node)}
            value={searchQuery()}
            onChange={setSearchQuery}
            placeholder={selectedSpace() ? `Search ${spaceLabel(spaceByName(selectedSpace()))}` : "Search all your memos"}
            label="Search memos"
            autoFocus
            size="lg"
            testID="search-field"
          />
        }
      />
    </View>
  );
}

function SettingsPage() {
  const scrolled = signal(false);
  return (
    <View class="flex-1">
      <Scroll
        class="flex-1"
        contentClass="items-center px-6 pb-6"
        contentStyle={{ paddingTop: PAGE_CONTENT_TOP }}
        onScroll={(e) => scrolled.set(e.offset.y > 1)}
      >
        {/* A form, not a reading column: System Settings' width keeps each label near its control. It starts where
            every page's column starts, so the title never moves between destinations. */}
        <View class="w-full max-w-170 self-center">
          <View class="w-full max-w-140">
            <SettingsContent />
          </View>
        </View>
      </Scroll>
      <PageHeader floating scrolled={scrolled()} title="Settings" />
    </View>
  );
}

/** A page of content in the reading column, under a floating header: Inbox, Library, Files. */
function ContentPage(props: { title: string; children: JSX.Element; toolbar?: JSX.Element }) {
  const scrolled = signal(false);
  return (
    <View class="flex-1">
      <Scroll
        class="flex-1"
        contentClass="items-center px-6 pb-6"
        contentStyle={{ paddingTop: PAGE_CONTENT_TOP }}
        onScroll={(e) => scrolled.set(e.offset.y > 1)}
      >
        <View class={`w-full ${READABLE}`}>{props.children}</View>
      </Scroll>
      <PageHeader floating scrolled={scrolled()} title={props.title} toolbar={props.toolbar} />
    </View>
  );
}

/** A saved view's memos, under its emoji and name, with Rename… and Delete in its ⋯ menu. */
function ViewPage(props: { view: string }) {
  const view = untracked(() => viewByName(props.view));
  if (!view)
    return (
      <ContentPage title="Saved view">
        <Empty icon="bookmark" title="This view is gone" description="It was deleted, here or on the web." />
      </ContentPage>
    );
  const current = () => viewByName(props.view) ?? view;
  return (
    <TimelinePage
      title={viewTitle(current())}
      titleEmoji={viewEmoji(current())}
      feed={() => feedFor(scoped({ state: "NORMAL", filter: view.filter }))}
      empty={{ icon: "bookmark", title: "Nothing in this view", description: "Memos matching it show here as you write them." }}
      menu={
        <Menu align="end" trigger={<IconButton icon="ellipsis" label="View actions" hasPopup testID="view-more" />}>
          <MenuItem label="Rename…" icon="pencil" onSelect={() => renameViewPrompt(current())} testID="view-rename" />
          <MenuSeparator />
          <MenuItem label="Delete View" icon="trash-2" destructive onSelect={() => void deleteViewPrompt(current())} testID="view-delete" />
        </Menu>
      }
    />
  );
}

/** A memo on a page of its own (opened from a link): back to where the user was. */
function MemoPage(props: { memo: string }) {
  keymap.bind("escape", leaveMemoPage, { when: "notEditing" });
  keymap.bind("mod+[", leaveMemoPage, { when: "notEditing" });
  return <MemoPageContent name={props.memo} onBack={leaveMemoPage} />;
}

function Main() {
  // A new destination or a new Space builds the page again: its list starts at the top, with its entrance.
  const key = computed(() => {
    const d = destination();
    const where =
      d.kind === "tag" ? `tag:${d.tag}` : d.kind === "memo" ? `memo:${d.memo}` : d.kind === "day" ? `day:${d.day}` : d.kind === "view" ? `view:${d.view}` : d.kind;
    return `${where}|${selectedSpace() ?? ""}|${everyoneShown() ? "everyone" : "mine"}`;
  });
  // The column's size, for the open memo's page; the scrim it casts over the timeline.
  const size = signal({ width: 0, height: 0 });
  const depth = signal<SheetDepth | null>(null);
  return (
    <View
      onLayout={({ bounds }) => size.set({ width: bounds.size.width, height: bounds.size.height })}
      class="flex-1 min-w-0 overflow-hidden bg-background"
    >
      {/* The page's own box, under the open memo. NSH hosts a text input's AppKit view in the parent of the outermost
          transformed view around it (`translateX: 0` here), above that parent's other children: here, inside this box
          rather than in the column, where it would draw over the open memo's page. */}
      <View class="flex-1">
      <View class="flex-1" style={{ transform: [{ translateX: 0 }] }}>
      {() => {
        key();
        const d = untracked(destination);
        switch (d.kind) {
          case "home":
            return (
              <TimelinePage
                title={everyoneShown() ? "Everyone" : "Memos"}
                home
                feed={homeFeed}
                header={<Composer variant="inline" focusRequest={composeRequest} />}
                empty={{ icon: "sticky-note", title: "No memos yet", description: "Write your first memo above. Press ⌘↩ to save it." }}
              />
            );
          case "archive":
            return (
              <TimelinePage
                title="Archive"
                readOnly
                feed={archiveFeed}
                empty={{ icon: "archive", title: "Nothing archived", description: "Archived memos leave the timeline and wait here." }}
              />
            );
          case "tag":
            return (
              <TimelinePage
                title={d.tag}
                titleMark="#"
                feed={() => feedFor(scoped({ state: "NORMAL", tag: d.tag }))}
                empty={{ icon: "hash", title: `No memos tagged #${d.tag}`, description: "Write #" + d.tag + " in a memo to file it here." }}
              />
            );
          case "search":
            return <SearchPage />;
          case "inbox":
            return (
              <ContentPage
                title="Inbox"
                toolbar={
                  <GlassBar shape="capsule">
                    <IconButton icon="refresh-cw" label="Refresh" shortcut={keymap.label("mod+r")} onPress={() => void refreshInbox()} />
                  </GlassBar>
                }
              >
                <InboxContent />
              </ContentPage>
            );
          case "library":
            return (
              <ContentPage title="Library">
                <LibraryContent />
              </ContentPage>
            );
          case "attachments":
            return (
              <ContentPage title="Files">
                <AttachmentsContent />
              </ContentPage>
            );
          case "day":
            return (
              <TimelinePage
                title={dayName(d.day)}
                readOnly
                feed={() => feedFor(scoped({ state: "NORMAL", day: d.day }))}
                empty={{ icon: "calendar", title: "Nothing written that day" }}
              />
            );
          case "view":
            return <ViewPage view={d.view} />;
          case "settings":
            return <SettingsPage />;
          case "gallery":
            return <Gallery />;
          case "memo":
            return <MemoPage memo={d.memo} />;
          default:
            return null;
        }
      }}
      </View>
      </View>
      <If when={openedMemo()}>
        {(name) => (
          <>
            <View
              accessibilityElementsHidden
              class="absolute inset-0 bg-scrim"
              style={{ pointerEvents: "none", opacity: depth()?.scrim ?? 0 }}
            />
            <MemoSheet name={name()} size={size} onDepth={(d) => depth.set(d)} />
          </>
        )}
      </If>
    </View>
  );
}

/** The menu bar: the app's commands with their shortcuts, set once. It stays while the window is closed (hidden, on a
 * Mac), so a command that shows something brings the window back first. */
function setApplicationMenu() {
  const win = currentWindow();
  const inWindow = (command: () => void) => () => {
    win.focus();
    command();
  };
  AppMenu.setApplicationMenu([
    {
      label: "Memos",
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "Settings…", shortcut: "mod+,", onSelect: inWindow(() => go({ kind: "settings" })) },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "showAll" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        { label: "New Memo", shortcut: "mod+n", onSelect: inWindow(compose) },
        { label: "Search", shortcut: "mod+f", onSelect: inWindow(() => search()) },
        { type: "separator" },
        { role: "close" },
      ],
    },
    {
      label: "Edit",
      submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }],
    },
    {
      label: "View",
      submenu: [
        { label: "Memos", shortcut: "mod+1", onSelect: inWindow(() => go({ kind: "home" })) },
        { label: "Search", shortcut: "mod+2", onSelect: inWindow(() => search()) },
        { label: "Archive", shortcut: "mod+3", onSelect: inWindow(() => go({ kind: "archive" })) },
        { label: "Inbox", shortcut: "mod+4", onSelect: inWindow(() => go({ kind: "inbox" })) },
        { label: "Library", shortcut: "mod+5", onSelect: inWindow(() => go({ kind: "library" })) },
        { type: "separator" },
        { label: "Refresh", shortcut: "mod+r", onSelect: () => void currentFeed()?.refresh() },
        { label: "Toggle Sidebar", shortcut: "ctrl+mod+s", onSelect: inWindow(toggleSidebar) },

        { type: "separator" },
        { role: "toggleFullScreen" },
      ],
    },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
  ]);
}

/** The feed the main column shows, for Refresh. */
function currentFeed(): Feed | null {
  const d = untracked(destination);
  switch (d.kind) {
    case "home":
      return homeFeed();
    case "archive":
      return archiveFeed();
    case "tag":
      return feedFor(untracked(() => scoped({ state: "NORMAL", tag: d.tag })));
    case "search": {
      // An empty search shows no feed: ⌘R there has nothing to refresh.
      const text = untracked(searchQuery).trim();
      return text ? feedFor(untracked(() => timelineScoped({ state: "NORMAL", text }))) : null;
    }
    case "view": {
      const view = untracked(() => viewByName(d.view));
      return view ? feedFor(untracked(() => scoped({ state: "NORMAL", filter: view.filter }))) : null;
    }
    default:
      return null;
  }
}

export function DesktopShell() {
  setApplicationMenu();
  return (
    <View class="flex-1 flex-row bg-background">
      {/* The window's first key view, drawing nothing: when the window opens AppKit hands the keyboard focus to it
          rather than to the sidebar's first button, which would show its focus ring before anyone pressed a key. */}
      <View focusable accessibilityElementsHidden class="absolute top-0 left-0 size-px opacity-0" />
      <If when={sidebarVisible()}>
        <Sidebar />
      </If>
      <Main />
    </View>
  );
}
