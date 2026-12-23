// A feed's memos as a virtualized list of cards, with its loading, empty, error and end states. The list owns the
// scrolling; the page around it owns the header.

import { effect, type JSX, List, signal, Text, View, type ViewRef } from "nsh";
import type { ScrollEvent } from "nsh/types";
import type { Memo } from "../api/types";
import { dayGroup } from "../lib/time";
import { now } from "../store/clock";
import type { Feed } from "../store/memos";
import { Banner, Button, Empty, type IconName, pointer, Skeleton, Spinner, waveDelay } from "../ui";
import { closeSwipeOnScroll, MemoCard } from "./MemoCard";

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
  /** Phones: the height of a transparent header the list scrolls under (a large title), so an empty page's message
   * centers in the room below it (the list's content already starts under the header, and its height includes it). */
  headerHeight?: number;
  /** Room under the last memo for a bar floating over the list (the phone's capture bar). */
  bottomInset?: number;
  /** Room over the first memo for a header floating over the list (the desktop's toolbar). */
  topInset?: number;
  /** Whether the list has scrolled from its top: the floating header's scroll edge follows it. */
  onScrolledChange?: (scrolled: boolean) => void;
  /** How far the list has scrolled, for what depends on more than leaving the top (a header out of view). */
  onScrollOffset?: (y: number) => void;
  /** Where the list is, all of it (offset, content and viewport): a bar that minimizes as the memos scroll. */
  onScroll?: (event: ScrollEvent) => void;
  /** The list's scroll view, for iOS 26's native floating bar scroll edge (`scrollEdgeElement`). */
  scrollRef?: (ref: ViewRef) => void;
  testID?: string;
}) {
  effect(() => props.feed.ensureLoaded());
  const height = signal(0);
  const status = () => props.feed.status();
  const memos = () => props.feed.memos();
  /** The day group a memo is listed under (phones). */
  const groupOf = (memo: Memo) => (memo.pinned ? "Pinned" : dayGroup(memo.displayTime ?? memo.createTime, now()));
  /** Whether row `index` opens a group: the first row, or one whose group differs from the row above. */
  const startsGroup = (index: number) => {
    const list = memos();
    if (index <= 0) return true;
    return !!list[index] && !!list[index - 1] && groupOf(list[index]) !== groupOf(list[index - 1]);
  };

  const Header = () => (
    // One rhythm on every page: the first thing under the header (the composer, a result count, or the first card)
    // starts 8 points under it. A composer stands apart from what was already written (16 more); a label sits with
    // the list (the list's own gap); with nothing, the list starts there.
    <View
      class={`w-full gap-3 ${pointer ? (props.header ? (props.headerKind === "label" ? "" : "pb-6") : "") : props.header ? (props.headerKind === "label" ? "pt-2" : "pb-2") : ""} ${READABLE}`}
      style={{ paddingTop: props.topInset === undefined ? 0 : pointer ? props.topInset + (!props.header ? -2 : 8) : props.topInset }}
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
    // Empty pages put their message in the same place, in the upper third, as the search page does (EMPTY_TOP); on
    // phones a little above the middle of the room the list has.
    <View class={`w-full ${READABLE}`} style={{ paddingTop: pointer && !props.header ? emptyTop(height(), (props.topInset ?? 0) + 16) : pointer ? 24 : Math.max(24, (height() - (props.headerHeight ?? 0) * 2 - (props.bottomInset ?? 0) - 150) / 2 - 24) }}>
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
      ref={props.scrollRef}
      each={memos()}
      keyExtractor={(memo) => memo.name}
      estimatedItemSize={pointer ? 180 : 200}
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
        // Phones always listen: a scroll closes a card swiped open.
        !pointer || props.onScrolledChange || props.onScrollOffset || props.onScroll
          ? (e) => {
              if (!pointer) closeSwipeOnScroll(e.offset.y);
              props.onScrolledChange?.(e.offset.y > 1);
              props.onScrollOffset?.(e.offset.y);
              props.onScroll?.(e);
            }
          : undefined
      }
      testID={props.testID}
      scrollbarInset={!pointer && props.topInset ? { top: props.topInset } : undefined}
      contentClass={`${pointer ? "gap-2.5 px-6 pt-1" : "gap-3 px-4 pt-2"}`}
      class="flex-1"
    >
      {(memo, index) =>
        // The desktops' timeline has no day headings, so its row is the card itself: a view less on every row.
        pointer ? (
          <MemoCard class={`w-full ${READABLE}`} memo={memo()} enterDelay={waveDelay(index())} />
        ) : (
          <View class={`w-full ${READABLE}`}>
            {/* Phones: the memos grouped by day as Notes groups a list, each group under its own heading; pinned ones
                first, with no heading of their own: each card's Pinned badge already says so (search results, headed
                by their count, stay one list). Worked out from the data alone, so a recycled cell shows its row's
                heading. */}
            <If when={props.headerKind !== "label" && startsGroup(index()) && !memo().pinned}>
              <Text role="header" class={`px-1 pb-2 text-[15px] font-semibold text-foreground ${index() === 0 ? "" : "pt-3"}`}>
                {groupOf(memo())}
              </Text>
            </If>
            <MemoCard class="w-full" memo={memo()} enterDelay={waveDelay(index())} />
          </View>
        )
      }
    </List>
  );
}
