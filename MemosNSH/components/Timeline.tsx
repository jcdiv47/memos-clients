// A feed's memos as a virtualized list of cards, with its loading, empty, error and end states. The list owns the
// scrolling; the page around it owns the header.

import { effect, type JSX, List, signal, Text, View } from "nsh";
import type { Feed } from "../store/memos";
import { Banner, Button, Empty, type IconName, pointer, Skeleton, Spinner, waveDelay } from "../ui";
import { MemoCard } from "./MemoCard";

/** The widest a column of memos runs before lines get hard to read (the iOS app's `readableWidth`, 680pt). */
export const READABLE = "max-w-170 self-center";

/** How far below the list's header an empty page's message sits on the desktop: centered in the room left under the
 * header (`inset`), lifted a little toward the top as optical centering does. */
export function emptyTop(height: number, inset: number): number {
  const EMPTY_HEIGHT = 150;
  return Math.max(24, (height - inset - EMPTY_HEIGHT) / 2 - 100);
}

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
  /** What the header is: a `composer` (the default) stands apart from the memos; a `label` (a result count) sits with
   * them. */
  headerKind?: "composer" | "label";
  empty: { icon: IconName; title: string; description?: string; action?: JSX.Element };
  /** Room under the last memo for a bar floating over the list (the phone's capture bar). */
  bottomInset?: number;
  /** Room over the first memo for a header floating over the list (the desktop's toolbar). */
  topInset?: number;
  /** Whether the list has scrolled from its top: the floating header's scroll edge follows it. */
  onScrolledChange?: (scrolled: boolean) => void;
  /** How far the list has scrolled, for what depends on more than leaving the top (a header out of view). */
  onScrollOffset?: (y: number) => void;
  testID?: string;
}) {
  effect(() => props.feed.ensureLoaded());
  const height = signal(0);
  const status = () => props.feed.status();
  const memos = () => props.feed.memos();

  const Header = () => (
    // One rhythm on every page: the first thing under the header (the composer, a result count, or the first card)
    // starts 8 points under it. A composer stands apart from what was already written (16 more); a label sits with
    // the list (the list's own gap); with nothing, the list starts there.
    <View
      class={`w-full gap-3 ${pointer ? (props.header ? (props.headerKind === "label" ? "" : "pb-6") : "") : "pb-3"} ${READABLE}`}
      style={{ paddingTop: props.topInset === undefined ? 0 : props.topInset + (pointer && !props.header ? -2 : 8) }}
    >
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
    // Empty pages put their message in the same place, in the upper third, as the search page does (EMPTY_TOP).
    <View class={`w-full ${READABLE}`} style={{ paddingTop: pointer && !props.header ? emptyTop(height(), (props.topInset ?? 0) + 16) : 24 }}>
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
      onLayout={({ bounds }) => height.set(bounds.size.height)}
      onScroll={
        props.onScrolledChange || props.onScrollOffset
          ? (e) => {
              props.onScrolledChange?.(e.offset.y > 1);
              props.onScrollOffset?.(e.offset.y);
            }
          : undefined
      }
      testID={props.testID}
      contentClass={`${pointer ? "gap-2.5 px-6 pt-1" : "gap-3 px-4 pt-2"}`}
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
