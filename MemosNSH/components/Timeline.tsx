// A feed's memos as a virtualized list of cards, with its loading, empty, error and end states. The list owns the
// scrolling; the page around it owns the header.

import { effect, type JSX, List, Text, View } from "nsh";
import type { Feed } from "../store/memos";
import { Banner, Button, Empty, type IconName, pointer, Skeleton, Spinner, waveDelay } from "../ui";
import { MemoCard } from "./MemoCard";

/** The widest a column of memos runs before lines get hard to read (the iOS app's `readableWidth`, 680pt). */
export const READABLE = "max-w-170 self-center";

function LoadingCards() {
  return (
    <View class="gap-3" accessibilityLabel="Loading memos" role="progressbar">
      {[0, 1, 2].map(() => (
        <View class="gap-3 rounded-(--radius-card) border border-border bg-card p-4">
          <Skeleton class="h-3 w-24" />
          <Skeleton class="h-3 w-full" />
          <Skeleton class="h-3 w-3/4" />
        </View>
      ))}
    </View>
  );
}

export function Timeline(props: {
  feed: Feed;
  /** Above the memos, scrolling with them (the desktop's inline composer). */
  header?: JSX.Element;
  empty: { icon: IconName; title: string; description?: string; action?: JSX.Element };
  /** Room under the last memo for a bar floating over the list (the phone's capture bar). */
  bottomInset?: number;
  /** Room over the first memo for a header floating over the list (the desktop's toolbar). */
  topInset?: number;
  testID?: string;
}) {
  effect(() => props.feed.ensureLoaded());
  const status = () => props.feed.status();
  const memos = () => props.feed.memos();

  const Header = () => (
    <View class={`w-full gap-3 pb-3 ${READABLE}`} // Clear of a floating header's scroll-edge fade, so the first card's top edge reads crisply below it.
      style={{ paddingTop: props.topInset === undefined ? 0 : props.topInset + 8 }}>
      {props.header}
      <If when={status() === "error" && memos().length > 0}>
        <Banner
          title="Couldn’t refresh"
          description={props.feed.error() ?? undefined}
          action={<Button label="Retry" size="sm" variant="ghost" onPress={() => void props.feed.refresh()} />}
        />
      </If>
    </View>
  );

  const EmptyState = () => (
    <View class={`w-full pt-6 ${READABLE}`}>
      <If
        when={status() === "error"}
        else={
          <If when={status() === "loading" || status() === "idle"} else={<Empty {...props.empty} />}>
            <LoadingCards />
          </If>
        }
      >
        <Empty
          icon="cloud-off"
          title="Couldn’t load memos"
          description={props.feed.error() ?? undefined}
          action={<Button label="Try again" onPress={() => void props.feed.refresh()} />}
        />
      </If>
    </View>
  );

  const Footer = () => (
    <View class="min-h-16 items-center justify-center py-4" style={{ marginBottom: props.bottomInset ?? 0 }}>
      <If when={status() === "loadingMore"}>
        <Spinner label="Loading more memos" />
      </If>
      <If when={props.feed.loadMoreError()}>
        <View class={`w-full ${READABLE}`}>
          <Banner
            title="Couldn’t load more memos"
            description={props.feed.loadMoreError() ?? undefined}
            action={<Button label="Retry" size="sm" variant="ghost" onPress={() => void props.feed.loadMore()} />}
          />
        </View>
      </If>
      <If when={!props.feed.hasMore() && memos().length > 8 && status() === "ready"}>
        <View class={`w-full flex-row items-center gap-3 ${READABLE}`}>
          <View accessibilityElementsHidden class="h-px flex-1 bg-border" />
          <Text class="text-xs text-faint">That’s everything</Text>
          <View accessibilityElementsHidden class="h-px flex-1 bg-border" />
        </View>
      </If>
    </View>
  );

  return (
    <List
      each={memos()}
      keyExtractor={(memo) => memo.name}
      estimatedItemSize={pointer ? 140 : 170}
      header={Header}
      empty={EmptyState}
      footer={Footer}
      onLoadMore={() => {
        // After a failure the footer's Retry asks again, not every scroll near the end.
        if (!props.feed.loadMoreError()) void props.feed.loadMore();
      }}
      loadMoreThreshold={1.5}
      refreshing={!pointer && status() === "refreshing"}
      onRefresh={pointer ? undefined : () => void props.feed.refresh()}
      keyboardDismissMode="on-drag"
      testID={props.testID}
      contentClass={`gap-3 ${pointer ? "px-6 pt-1" : "px-4 pt-2"}`}
      class="flex-1"
    >
      {(memo, index) => (
        <MemoCard
          class={`w-full ${READABLE}`}
          memo={memo()}
          enterDelay={waveDelay(index())}
        />
      )}
    </List>
  );
}
