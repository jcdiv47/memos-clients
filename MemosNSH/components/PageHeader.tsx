// The desktop's page header: the window's top row over the content column, which drags the window like a title bar.
// Phones show the system's header from the page's `title` instead.

import { type JSX, keymap, Text, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { sidebarVisible, toggleSidebar } from "../nav";
import { GlassBar, IconButton } from "../ui";

/** Height of the window's top row, the hidden title bar's (nsh.json `window.titleBar.height`). */
export const TITLE_BAR_HEIGHT = 52;
/** The room a floating header takes over its page's content. */
export const PAGE_HEADER_HEIGHT = TITLE_BAR_HEIGHT + 12;

export function PageHeader(props: {
  title: string;
  subtitle?: string;
  /** Before the title (a back button). */
  leading?: JSX.Element;
  /** At the end: the page's actions. */
  trailing?: JSX.Element;
  /** Room for the window's controls at the start. */
  insetStart?: boolean;
  /** Over the page's scrolling content, which passes under it (macOS 26's toolbar): no rule, the paper fading out
   * below the title so it stays legible; the page leaves `PAGE_HEADER_HEIGHT` of room at its top. */
  floating?: boolean;
  class?: string;
}) {
  const win = currentWindow();
  // With the sidebar hidden, the header holds the traffic lights' room and the way back to the sidebar.
  const bare = () => !sidebarVisible();
  return (
    <View
      desktop={{ windowDrag: true }}
      class={`flex-row items-center gap-2 px-6 ${
        props.floating ? "absolute top-0 right-0 left-0 z-10 pb-2 bg-linear-to-b from-background from-72% via-background/92 to-background/0" : "border-b border-border"
      } ${props.class ?? ""}`}
      style={{
        minHeight: (win.titleBar().height || TITLE_BAR_HEIGHT) + (props.floating ? 12 : 0),
        paddingLeft: props.insetStart || bare() ? win.titleBar().left + 8 : undefined,
      }}
    >
      <If when={bare()}>
        <GlassBar shape="capsule">
          <IconButton icon="panel-left" label="Show sidebar" shortcut={keymap.label("ctrl+mod+s")} onPress={toggleSidebar} testID="show-sidebar" />
        </GlassBar>
      </If>
      {props.leading}
      <View class="flex-1 gap-0.5">
        <Text role="header" class="truncate font-serif text-xl font-semibold tracking-tight text-foreground">
          {props.title}
        </Text>
        <If when={props.subtitle}>
          <Text class="truncate text-xs text-muted-foreground">{props.subtitle}</Text>
        </If>
      </View>
      {props.trailing}
    </View>
  );
}
