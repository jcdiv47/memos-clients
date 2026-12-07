// The user's tags with how many memos carry each, most used first: the desktop sidebar's section and the phone's
// Tags page.

import { effect, Text, View } from "nsh";
import { destination, openTag } from "../nav";
import { areTagsLoaded, refreshTags, tags } from "../store/memos";
import { backend } from "../store/session";
import { selectedSpace } from "../store/spaces";
import { ListRow, pointer, Skeleton } from "../ui";

export function TagList(props: { class?: string }) {
  effect(() => {
    selectedSpace();
    if (backend()) void refreshTags();
  });
  const current = () => {
    const d = destination();
    return pointer && d.kind === "tag" ? d.tag : null;
  };
  return (
    <View class={`gap-0.5 ${props.class ?? ""}`}>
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
      <Each of={tags()} key={(t) => t.tag}>
        {(entry) => (
          <ListRow
            label={entry().tag}
            icon="hash"
            detail={String(entry().count)}
            selected={current() === entry().tag}
            chevron={!pointer}
            onPress={() => openTag(entry().tag)}
            testID={`tag-${entry().tag}`}
          />
        )}
      </Each>
    </View>
  );
}
