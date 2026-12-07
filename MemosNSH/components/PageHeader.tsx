// The desktop's page header: the window's top row over the content column, which drags the window like a title bar.
// Phones show the system's header from the page's `title` instead.

import { type JSX, Text, View } from "nsh";
import { currentWindow } from "nsh/desktop";

/** Height of the window's top row, the hidden title bar's (nsh.json `window.titleBar.height`). */
export const TITLE_BAR_HEIGHT = 52;

export function PageHeader(props: {
  title: string;
  subtitle?: string;
  /** Before the title (a back button). */
  leading?: JSX.Element;
  /** At the end: the page's actions. */
  trailing?: JSX.Element;
  /** Room for the window's controls at the start. */
  insetStart?: boolean;
  class?: string;
}) {
  const win = currentWindow();
  return (
    <View
      desktop={{ windowDrag: true }}
      class={`flex-row items-center gap-2 border-b border-border px-4 ${props.class ?? ""}`}
      style={{
        minHeight: win.titleBar().height || TITLE_BAR_HEIGHT,
        paddingLeft: props.insetStart ? win.titleBar().left + 8 : undefined,
      }}
    >
      {props.leading}
      <View class="flex-1 gap-0.5">
        <Text role="header" class="truncate text-base font-semibold text-foreground">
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
