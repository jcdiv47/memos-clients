// The desktop workspace: sidebar · timeline, the window's own title bar, the menu bar and the keyboard. A memo opens
// in place in the timeline.

import { computed, effect, type InputRef, keymap, type JSX, Scroll, signal, untracked, View } from "nsh";
import { Menu as AppMenu } from "nsh/desktop";
import { Composer } from "../components/Composer";
import { PAGE_HEADER_HEIGHT, PageHeader } from "../components/PageHeader";
import { SettingsContent } from "../components/SettingsContent";
import { Timeline } from "../components/Timeline";
import { Gallery } from "../pages/Gallery";
import {
  compose,
  composeRequest,
  destination,
  go,
  leaveMemoPage,
  search,
  sidebarVisible,
  toggleSidebar,
  searchQuery,
  searchRequest,
  setSearchQuery,
} from "../nav";
import { MemoActions, MemoDetail } from "../components/MemoDetail";
import { READABLE } from "../components/Timeline";
import { archiveFeed, type Feed, feedFor, homeFeed, memoByName, scoped } from "../store/memos";
import { selectedSpace, spaceByName, spaceLabel } from "../store/spaces";
import { Empty, GlassBar, IconButton, SearchField } from "../ui";
import { Sidebar } from "./Sidebar";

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

function TimelinePage(props: { title: string; feed: () => Feed; header?: JSX.Element; empty: Parameters<typeof Timeline>[0]["empty"] }) {
  return (
    <View class="flex-1">
      <Timeline feed={props.feed()} header={props.header} empty={props.empty} topInset={PAGE_HEADER_HEIGHT} testID="timeline" />
      <PageHeader
        floating
        title={props.title}
        subtitle={selectedSpace() ? spaceLabel(spaceByName(selectedSpace())) : undefined}
        trailing={
          <GlassBar shape="capsule">
            <IconButton icon="search" label="Search" shortcut={keymap.label("mod+f")} onPress={() => search()} />
            {refreshButton(props.feed)}
          </GlassBar>
        }
      />
    </View>
  );
}

function SearchPage() {
  let field: InputRef | undefined;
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
  const feed = computed(() => feedFor(scoped({ state: "NORMAL", text: settled() })));
  return (
    <View class="flex-1">
      {() => {
        const text = settled().trim();
        if (!text) {
          return <Empty icon="search" title="Search your memos" description="Find memos by any word they contain." class="flex-1" />;
        }
        return (
          <Timeline
            feed={feed()}
            topInset={PAGE_HEADER_HEIGHT}
            empty={{ icon: "search", title: "No matches", description: `Nothing you wrote contains “${text}”.` }}
            testID="search-results"
          />
        );
      }}
      <PageHeader
        floating
        title="Search"
        subtitle={selectedSpace() ? spaceLabel(spaceByName(selectedSpace())) : undefined}
        trailing={
          // A floating Liquid Glass pill, like macOS 26's toolbar search.
          <GlassBar shape="capsule" class="w-72 px-1">
            <SearchField
              ref={(node) => (field = node)}
              value={searchQuery()}
              onChange={setSearchQuery}
              placeholder="Search memos"
              label="Search memos"
              autoFocus
              bare
              class="flex-1"
              testID="search-field"
            />
          </GlassBar>
        }
      />
    </View>
  );
}

function SettingsPage() {
  return (
    <View class="flex-1">
      <Scroll class="flex-1" contentClass="items-center px-6 pb-6" contentStyle={{ paddingTop: PAGE_HEADER_HEIGHT + 16 }}>
        <View class="w-full max-w-xl">
          <SettingsContent />
        </View>
      </Scroll>
      <PageHeader floating title="Settings" />
    </View>
  );
}

/** A memo on a page of its own (opened from a link): its actions in the header, back to where the user was. */
function MemoPage(props: { memo: string }) {
  const memo = () => memoByName(props.memo);
  keymap.bind("escape", leaveMemoPage, { when: "notEditing" });
  return (
    <View class="flex-1">
      <Scroll class="flex-1" contentClass="items-center px-6 pb-6" contentStyle={{ paddingTop: PAGE_HEADER_HEIGHT + 16 }}>
        <View class={`w-full ${READABLE}`}>
          <MemoDetail name={props.memo} variant="page" />
        </View>
      </Scroll>
      <PageHeader
        floating
        title="Memo"
        leading={
          <GlassBar shape="capsule">
            <IconButton icon="arrow-left" label="Back" shortcut="Esc" onPress={leaveMemoPage} testID="memo-page-back" />
          </GlassBar>
        }
        trailing={
          <If when={memo()}>
            {(m) => (
              <GlassBar shape="capsule">
                <MemoActions memo={m()} onClose={leaveMemoPage} collapsible={false} />
              </GlassBar>
            )}
          </If>
        }
      />
    </View>
  );
}

function Main() {
  // A new destination or a new Space builds the page again: its list starts at the top, with its entrance.
  const key = computed(() => {
    const d = destination();
    const where = d.kind === "tag" ? `tag:${d.tag}` : d.kind === "memo" ? `memo:${d.memo}` : d.kind;
    return `${where}|${selectedSpace() ?? ""}`;
  });
  return (
    <View class="flex-1 min-w-0 bg-background">
      {() => {
        key();
        const d = untracked(destination);
        switch (d.kind) {
          case "home":
            return (
              <TimelinePage
                title="Memos"
                feed={homeFeed}
                header={<Composer variant="inline" focusRequest={composeRequest} />}
                empty={{ icon: "sticky-note", title: "No memos yet", description: "Write your first memo above. Press ⌘↩ to save it." }}
              />
            );
          case "archive":
            return (
              <TimelinePage
                title="Archive"
                feed={archiveFeed}
                empty={{ icon: "archive", title: "Nothing archived", description: "Archived memos leave the timeline and wait here." }}
              />
            );
          case "tag":
            return (
              <TimelinePage
                title={`#${d.tag}`}
                feed={() => feedFor(scoped({ state: "NORMAL", tag: d.tag }))}
                empty={{ icon: "hash", title: `No memos tagged #${d.tag}`, description: "Write #" + d.tag + " in a memo to file it here." }}
              />
            );
          case "search":
            return <SearchPage />;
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
  );
}

/** The menu bar: the app's commands with their shortcuts, set once. */
function setApplicationMenu() {
  AppMenu.setApplicationMenu([
    {
      label: "Memos",
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "Settings…", shortcut: "mod+,", onSelect: () => go({ kind: "settings" }) },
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
        { label: "New Memo", shortcut: "mod+n", onSelect: compose },
        { label: "Search", shortcut: "mod+f", onSelect: () => search() },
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
        { label: "Memos", shortcut: "mod+1", onSelect: () => go({ kind: "home" }) },
        { label: "Search", shortcut: "mod+2", onSelect: () => search() },
        { label: "Archive", shortcut: "mod+3", onSelect: () => go({ kind: "archive" }) },
        { type: "separator" },
        { label: "Refresh", shortcut: "mod+r", onSelect: () => void currentFeed()?.refresh() },
        { label: "Toggle Sidebar", shortcut: "ctrl+mod+s", onSelect: toggleSidebar },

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
      return text ? feedFor(untracked(() => scoped({ state: "NORMAL", text }))) : null;
    }
    default:
      return null;
  }
}

export function DesktopShell() {
  setApplicationMenu();
  return (
    <View class="flex-1 flex-row bg-background">
      <If when={sidebarVisible()}>
        <Sidebar />
      </If>
      <Main />
    </View>
  );
}
