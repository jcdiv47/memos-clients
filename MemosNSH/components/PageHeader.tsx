// The desktop's page header: the window's top row over the content column, which drags the window like a title bar.
// Phones show the system's header from the page's `title` instead.

import { type JSX, keymap, platform, signal, Text, View } from "nsh";
import { titleBar } from "nsh/desktop";
import { sidebarVisible, toggleSidebar } from "../nav";
import { GlassBar, IconButton, ScrollEdge } from "../ui";
import { READABLE } from "./Timeline";

/** Height of the window's top row, the hidden title bar's (nsh.json `window.titleBar.height`). */
export const TITLE_BAR_HEIGHT = 52;
/** Show / Hide Sidebar's keys, for its tooltip: the Mac's menu bar has them; a browser has no such menu, and Control
 * is its `mod` already. */
export const SIDEBAR_KEYS = platform.os === "macos" ? keymap.label("ctrl+mod+s") : undefined;
/** The room a floating header takes over its page's content. */
export const PAGE_HEADER_HEIGHT = TITLE_BAR_HEIGHT + 4;
/** Where a page's content starts under a floating header. */
export const PAGE_CONTENT_TOP = PAGE_HEADER_HEIGHT + 8;
/** The row a header's `accessory` (the search page's field) takes under the title. */
export const HEADER_ACCESSORY_HEIGHT = 52;
/** The room a floating header with an accessory takes: the title bar, the accessory, and a short fade under it. */
export const ACCESSORY_HEADER_HEIGHT = TITLE_BAR_HEIGHT + HEADER_ACCESSORY_HEIGHT + 12;

export function PageHeader(props: {
  /** Empty: no title shown (an open memo, whose own words lead); `accessibilityTitle` names the page instead. */
  title: string;
  accessibilityTitle?: string;
  /** A toolbar's title (13pt semibold sans), not a page's: the open memo's once scrolled; any title beside Show
   * Sidebar. */
  compactTitle?: boolean;
  /** Before the title in a quieter color (a tag page's "#"), so the name leads. */
  titleMark?: string;
  /** Before the title, a step smaller so it sits with the serif's capitals (a Space's emoji). */
  titleEmoji?: string;
  subtitle?: string;
  /** At the pane's leading edge, as a toolbar's first item (a back button). */
  leading?: JSX.Element;
  /** At the end of the title, in the column (the search field). */
  trailing?: JSX.Element;
  /** At the pane's trailing edge, as a macOS toolbar's items: the page's commands, in a glass capsule. */
  toolbar?: JSX.Element;
  /** A row under the title, in the column (the search page's field): the header grows by
   * `HEADER_ACCESSORY_HEIGHT`. */
  accessory?: JSX.Element;
  /** Over the page's scrolling content, which passes under it (macOS 26's toolbar): no fill and no rule, the content
   * blurring and fading into the bar so the title stays legible; the page leaves `PAGE_HEADER_HEIGHT` of room at its
   * top. */
  floating?: boolean;
  /** The content under it has scrolled: the soft scroll edge fades in under the bar. At the top nothing is drawn. */
  scrolled?: boolean;
  /** The column the title lines up with, when the page's is not the memos' (Settings' narrower form). */
  column?: string;
  /** The page is not a column of memos (the component gallery): the title starts at the pane's edge. */
  wide?: boolean;
  class?: string;
}) {
  // With the sidebar hidden, the header holds the traffic lights' room and the way back to the sidebar.
  const bare = () => !sidebarVisible();
  const barHeight = () => titleBar().height || TITLE_BAR_HEIGHT;
  // The pane's width and what its edge items take: in a narrow pane the column's title steps clear of them.
  const width = signal(0);
  const startItems = signal(0);
  const endItems = signal(0);
  // With the sidebar hidden the title keeps beside the Show Sidebar button, as a toolbar's title does, rather than
  // floating out over the middle of a wide window.
  // The title lines up with the column of memos it heads, with the sidebar shown or hidden (one voice, one place);
  // in a pane too narrow to clear the toolbar's edge items it steps aside (clearance).
  const edgeTitle = () => !!props.wide;
  const clearance = (items: number) => {
    if (edgeTitle()) return 0;
    const column = Math.max(0, (width() - 48 - (props.column ? 560 : 680)) / 2);
    return items > 0 ? Math.max(0, items + 12 - 24 - column) : 0;
  };
  return (
    <View
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      desktop={{ windowDrag: true }}
      class={`px-6 ${
        // Over scrolling content it is clear, a toolbar of glass and words over the page; what scrolls under it is
        // softened by the scroll edge below, never cut by a fill or a rule.
        props.floating ? "absolute top-0 right-0 left-0 z-10" : "border-b border-border"
      } ${props.class ?? ""}`}
      style={{ height: props.accessory ? ACCESSORY_HEADER_HEIGHT : props.floating ? PAGE_HEADER_HEIGHT : barHeight() }}
    >
      {/* The scroll edge (macOS 26): the content passing under the bar blurs and fades into it, first in the stack
          so the title and the glass draw over it. */}
      <If when={props.floating}>
        <ScrollEdge height={props.accessory ? ACCESSORY_HEADER_HEIGHT - 12 : PAGE_HEADER_HEIGHT} visible={!!props.scrolled} />
      </If>
      {/* The title lines up with the column of memos below (Things, Craft); the row is the title bar's height, so it
          centers on the traffic lights. */}
      <View
        class={`w-full flex-row items-center gap-3 ${edgeTitle() ? "" : props.column ?? READABLE}`}
        style={{ height: barHeight(), paddingLeft: edgeTitle() ? Math.max(0, startItems() + 12 - 24) : clearance(startItems()), paddingRight: edgeTitle() ? Math.max(0, endItems() + 12 - 24) : clearance(endItems()) }}
      >
        {/* One line, centered on the traffic lights: the title, then what qualifies it (a Space, a memo's time and
            audience) on the same baseline, quieter, giving way first when room runs short. */}
        <View class={`flex-1 min-w-0 flex-row ${props.titleEmoji ? "items-center gap-2" : "items-baseline gap-2.5"}`}>
          <If
            when={props.title}
            else={<Text role="header" accessibilityLabel={props.accessibilityTitle} class="h-0 w-0 opacity-0">{props.accessibilityTitle ?? ""}</Text>}
          >
            <If when={props.titleEmoji}>
              <Text accessibilityElementsHidden class="-mt-0.5 text-[19px] leading-none">{props.titleEmoji}</Text>
            </If>
            <Text
              role="header"
              class={`shrink-0 max-w-full truncate text-foreground ${
                props.compactTitle ? "text-[13px] font-semibold" : "font-serif text-[22px] font-medium tracking-tight"
              }`}
            >
              {/* A tag's "#" in the title's own run, quieter, so the two set as one word. */}
              <If when={props.titleMark}>
                <Text class="text-faint">{props.titleMark}</Text>
              </If>
              {props.title}
            </Text>
          </If>
          <If when={props.subtitle}>
            <Text class="shrink truncate text-sm text-muted-foreground tabular-nums">{props.subtitle}</Text>
          </If>
        </View>
        {props.trailing}
      </View>
      <If when={props.accessory}>
        <View class={`w-full justify-center pt-2 ${READABLE}`} style={{ height: HEADER_ACCESSORY_HEIGHT }}>
          {props.accessory}
        </View>
      </If>
      {/* The toolbar's items keep to the pane's edges, as macOS toolbars do; the title stays with the column. */}
      <View
        onLayout={({ bounds }) => startItems.set(bounds.size.width > 0 ? bounds.origin.x + bounds.size.width : 0)}
        class="absolute top-0 flex-row items-center gap-2"
        style={{ left: bare() ? titleBar().left + 8 : 16, height: barHeight() }}
      >
        <If when={bare()}>
          <GlassBar shape="capsule">
            <IconButton icon="panel-left" label="Show sidebar" shortcut={SIDEBAR_KEYS} onPress={toggleSidebar} testID="show-sidebar" />
          </GlassBar>
        </If>
        {props.leading}
      </View>
      <If when={props.toolbar}>
        <View
          onLayout={({ bounds }) => endItems.set(bounds.size.width + 16)}
          class="absolute top-0 right-4 flex-row items-center"
          style={{ height: barHeight() }}
        >
          {props.toolbar}
        </View>
      </If>
    </View>
  );

}
