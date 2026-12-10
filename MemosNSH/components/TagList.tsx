// The user's tags with how many memos carry each, most used first: the desktop sidebar's section and the phone's
// Tags page.

import { createMotion, effect, type JSX, Text, View } from "nsh";
import { destination, openTag } from "../nav";
import { areTagsLoaded, refreshTags, tags } from "../store/memos";
import { backend } from "../store/session";
import { selectedSpace } from "../store/spaces";
import { duration, haptics, ListRow, pointer, Separator, Skeleton } from "../ui";

export function TagList(props: {
  class?: string;
  /** Each row's extra classes (the sidebar's softer corners). */
  rowClass?: string;
  /** A sidebar's rows: compact. */
  dense?: boolean;
}) {
  effect(() => {
    selectedSpace();
    if (backend()) void refreshTags();
  });
  const current = () => {
    const d = destination();
    return pointer && d.kind === "tag" ? d.tag : null;
  };
  return (
    <View class={`${pointer ? "gap-0.5" : ""} ${props.class ?? ""}`}>
      <If when={!areTagsLoaded()}>
        <View class="gap-2 px-2 py-1">
          <Skeleton class="h-3 w-2/3" />
          <Skeleton class="h-3 w-1/2" />
        </View>
      </If>
      <If when={areTagsLoaded() && tags().length === 0}>
        <Text class={`px-2 py-1 text-muted-foreground ${pointer ? "text-xs" : "text-sm"}`}>
          Tags appear here when you write #something in a memo.
        </Text>
      </If>
      <If when={areTagsLoaded() && tags().length > 0}>
        <Settle>
          <Each of={tags()} key={(t) => t.tag}>
            {(entry, index) => (
              <>
              {/* Phones: an inset-grouped list, a hairline between rows from the label's edge. */}
              <If when={!pointer && index() > 0}>
                <Separator quiet class={`ml-8.5 ${props.rowClass ? "-mr-4" : ""}`} />
              </If>
              <ListRow
                // A quiet # in a fixed column and the bare name, so a list of tags scans by name (Bear, Notes).
                label={entry().tag}
                icon="hash"
                detail={String(entry().count)}
                selected={current() === entry().tag}
                dense={props.dense}
                chevron={!pointer}
                onPress={() => {
                  haptics.selection();
                  openTag(entry().tag);
                }}
                testID={`tag-${entry().tag}`}
                class={props.rowClass}
              />
              </>
            )}
          </Each>
        </Settle>
      </If>
    </View>
  );
}

/** The tags settling in once known, instead of snapping in over the placeholder: its motion is made, and so plays,
 * when it mounts. */
function Settle(props: { children: JSX.Element }) {
  const settle = createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: duration.fast, easing: "easeOut" } });
  return (
    <View class={pointer ? "gap-0.5" : ""} style={settle.style}>
      {props.children}
    </View>
  );
}
