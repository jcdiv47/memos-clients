// A memo in a timeline: when and who can see it, what was written, and its commands.

import { computed, createMotion, effect, type JSX, reduceMotion, signal, Text, untracked, View } from "nsh";
import type { Memo } from "../api/types";
import { memoTitle, taskProgress } from "../lib/markdown";
import { same } from "../lib/same";
import { now } from "../store/clock";
import { fullTime, relativeTime } from "../lib/time";
import { openMemo } from "../nav";
import { account, currentUser } from "../store/session";
import { selectedSpace, spaceByName, spaceLabel } from "../store/spaces";
import { expandLongMemos } from "../store/settings";
import { Avatar, Badge, Button, Card, ContextMenu, duration, Hint, Icon, IconButton, Menu, PlaceLabel, pointer, SwipeRow, SystemMenu, type SwipeAction, type SwipeSide } from "../ui";
import { Attachments } from "./Attachments";
import { visibilityIcon, visibilityLabel } from "./visibility";
import { isOwn, MemoContent } from "./MemoContent";
import { type MemoCommand, memoCommands, MemoMenuItems, runCommand, systemMenuItems } from "./memoCommands";
import { ReactionSummary } from "./Reactions";
import { isHidden, reveal } from "../store/profile";
import { isWaiting } from "../store/outbox";
import { SyncNotice, WaitingGlyph } from "./SyncStatus";


/** What a screen reader says for a card: what it is about, then when, so a timeline can be skimmed by ear. */
function memoLabel(memo: Memo): string {
  const title = (isHidden(memo) ? "Sensitive content" : memoTitle(memo.content, 80)) || (memo.attachments?.length ? `${memo.attachments.length} files` : "Empty memo");
  return `${title}, ${relativeTime(memo.displayTime ?? memo.createTime, now())}${memo.pinned ? ", pinned" : ""}`;
}

/** The one card swiped open on a phone: a swipe on another card, a scroll of the timeline or a press closes it. */
const swiped = signal<{ memo: string; side: SwipeSide } | null>(null);
let scrolledTo = 0;

/** The timeline scrolled to `y`: an open card closes once it has moved a little. */
export function closeSwipeOnScroll(y: number) {
  if (untracked(swiped) && Math.abs(y - scrolledTo) > 8) swiped.set(null);
  if (!untracked(swiped)) scrolledTo = y;
}

/** A card's swipe actions, from its commands: a swipe right pins (or, in the archive, restores) it; a swipe left
 * shows Edit and Archive (which a long swipe runs) as circular buttons. Someone else's memo has none. */
function swipeActions(memo: Memo): { leading: SwipeAction[]; trailing: SwipeAction[] } {
  const commands = memoCommands(memo);
  const action = (id: MemoCommand["id"], tone: SwipeAction["tone"], removes = false): SwipeAction[] => {
    const c = commands.find((c) => c.id === id);
    return c ? [{ id: c.id, label: c.label, icon: c.icon, tone, removes, run: c.run, testID: `swipe-${c.id}` }] : [];
  };
  return {
    leading: [...action("pin", "primary"), ...action("restore", "primary", true)],
    trailing: [...action("archive", "neutral", true), ...action("edit", "primary")],
  };
}

/** Memos longer than this fold in the timeline, behind "Show more". */
const LONG_MEMO = 520;
const LONG_MEMO_LINES = 14;

/** When a card says it was written: relative while recent. On phones a timeline groups its cards by day, so under
 * "Yesterday" a card gives the time alone (a pinned one, listed apart, keeps its day). */
function cardTime(memo: Memo): string {
  const text = relativeTime(memo.displayTime ?? memo.createTime, now());
  return !pointer && !memo.pinned && text.startsWith("Yesterday ") ? text.slice("Yesterday ".length) : text;
}

/** A quiet separator between a meta line's clusters. */
function Dot() {
  return (
    <Text accessibilityElementsHidden class="text-xs text-faint">
      ·
    </Text>
  );
}

/** One of a meta line's clusters after the time: behind its middot on the desktops; on phones the cluster itself, with
 * no view around it (a view is work for every card that scrolls in). */
function Cluster(props: { children: JSX.Element }) {
  if (!pointer) return <>{props.children}</>;
  return (
    <View class="flex-row items-center gap-1.5">
      <Dot />
      {props.children}
    </View>
  );
}

/** In place of a sensitive memo's words: what it is, and how to see it. */
function SensitiveCover(props: { onReveal: () => void }) {
  return (
    <View class={`flex-row items-center gap-3 rounded-(--radius-inner) bg-well ${pointer ? "px-3 py-2.5" : "px-3.5 py-3"}`}>
      <Icon name="eye-off" size={pointer ? 16 : 18} tone="muted" />
      <View class="flex-1 gap-0.5">
        <Text class={`font-medium text-foreground ${pointer ? "text-[13px]" : "text-[15px]"}`}>Sensitive content</Text>
        <Text class={`text-muted-foreground ${pointer ? "text-xs" : "text-[13px]"}`}>Hidden by a tag’s setting.</Text>
      </View>
      <Button label="Show" variant="secondary" size="sm" onPress={props.onReveal} testID="reveal-memo" />
    </View>
  );
}

/** The line over a memo: when it was written, who can see it, whether it is pinned. */
export function MemoMeta(props: { memo: Memo }) {
  // Each worked out once per memo, however many parts of the line read it.
  const progress = computed(() => taskProgress(props.memo.content), { equals: same });
  const author = computed(() => (props.memo.creator !== currentUser().name ? props.memo.creator.replace(/^users\//, "") : null));
  // Under All Spaces, a card says which Space it is in; inside a Space, the page already does.
  const space = computed(() => (selectedSpace() ? undefined : spaceByName(props.memo.space)));
  // Pop the pinned badge only when a memo becomes pinned, never on list scroll recycling.
  const pinPop = createMotion();
  let lastKey: string | undefined;
  let lastPinned: boolean | undefined;
  effect(() => {
    const key = props.memo.name;
    const pinned = !!props.memo.pinned;
    if (lastKey === key && lastPinned === false && pinned && !untracked(reduceMotion)) {
      void pinPop.play({ keyframes: { scale: [0.84, 1.04, 1], opacity: [0.5, 1, 1] }, duration: duration.fast, easing: "easeOut" });
    }
    lastKey = key;
    lastPinned = pinned;
  });
  // Every task done: the count turns Memos Blue and pops once, on the moment the last one is checked (same memo only).
  const allDone = () => progress().total > 0 && progress().done === progress().total;
  const donePop = createMotion();
  let doneKey: string | undefined;
  let wasDone: boolean | undefined;
  effect(() => {
    const key = props.memo.name;
    const done = allDone();
    if (doneKey === key && wasDone === false && done && !untracked(reduceMotion)) {
      void donePop.play({ keyframes: { scale: [0.88, 1.06, 1] }, duration: duration.fast, easing: "easeOut" });
    }
    doneKey = key;
    wasDone = done;
  });
  return (
    // Clusters (who · when and for whom · tasks · files · where), set apart by quiet middots so each icon belongs to
    // its own words.
    // Phones: no middots; each cluster is led by its icon and stands apart by space (as the open memo's line).
    <View class={`flex-row flex-wrap items-center gap-y-1 ${pointer ? "gap-x-1.5" : "gap-x-3"}`}>
      <If when={author()}>
        <View class="flex-row items-center gap-1">
          <Avatar name={author()!} size="xs" />
          <Text class="text-xs font-medium text-foreground">{author()}</Text>
        </View>
      </If>
      {/* The time and its audience, one cluster: the icon belongs to the time, not to what follows. Each middot stays
          with the cluster after it, so a wrapped line never ends on one. */}
      <View class="flex-row items-center gap-1.5">
        <If when={author()}>
          <If when={pointer}>
            <Dot />
          </If>
        </If>
        {/* The time, then its audience's icon: the order the open memo's line reads in. */}
        <View class={`flex-row items-center ${pointer ? "gap-1" : "gap-2"}`}>
          <Text
            class="text-xs text-muted-foreground tabular-nums"
            tooltip={pointer ? <Hint text={fullTime(props.memo.displayTime ?? props.memo.createTime)} /> : undefined}
          >
            {cardTime(props.memo)}
          </Text>
          {/* While its changes wait for the server, a clock takes the audience's place (the SwiftUI app's). */}
          <If
            when={isWaiting(props.memo.name)}
            else={
              // Private is the quiet default: phones mark only a memo others can read (Notes marks shared notes).
              <If when={account()?.kind === "server" && (pointer || props.memo.visibility !== "PRIVATE")}>
                <View accessibilityLabel={visibilityLabel[props.memo.visibility]}>
                  <Icon name={visibilityIcon[props.memo.visibility] ?? "lock"} size={12} tone="muted" />
                </View>
              </If>
            }
          >
            <WaitingGlyph size={12} />
          </If>
        </View>
      </View>
      <If when={progress().total > 0}>
        {/* Inline with the rest of the line, no pill: an icon and the count, Memos Blue once all are done. */}
        <Cluster>
          <View style={donePop.style} class="flex-row items-center gap-1" accessibilityLabel={`${progress().done} of ${progress().total} tasks done`}>
            <Icon name="circle-check" size={12} tone={allDone() ? "primary" : "muted"} />
            <Text class={`text-xs tabular-nums ${allDone() ? "text-primary" : "text-muted-foreground"}`}>{`${progress().done}/${progress().total}`}</Text>
          </View>
        </Cluster>
      </If>
      <If when={(props.memo.attachments?.length ?? 0) > 0}>
        <Cluster>
          <View class="flex-row items-center gap-1" accessibilityLabel={`${props.memo.attachments!.length} files`}>
            <Icon name="paperclip" size={12} tone="muted" />
            <Text class="text-xs text-muted-foreground tabular-nums">{String(props.memo.attachments!.length)}</Text>
          </View>
        </Cluster>
      </If>
      <If when={space()}>
        {/* Where it lives, said quietly: no pill; its emoji a step smaller so it sits level with the words. */}
        <Cluster>
          <View class="flex-row items-center gap-1">
            <If when={space()!.icon?.emoji} else={<Icon name="users-round" size={12} tone="muted" />}>
              <Text accessibilityElementsHidden class="text-[11px] leading-none">{space()!.icon!.emoji}</Text>
            </If>
            <Text class="text-xs text-muted-foreground">{space()!.title}</Text>
          </View>
        </Cluster>
      </If>
      <If when={props.memo.pinned}>
        <View style={pinPop.style} class="pl-1">
          <Badge icon="pin" label="Pinned" tone="primary" />
        </View>
      </If>
    </View>
  );
}

/**
 * One memo of a timeline. Pressing it opens it: on a page sliding in over the timeline on the desktops;
 * on its page on phones. Its menu and context menu hold its commands. `enterDelay` plays the timeline's entrance wave for
 * the first rows.
 */
export function MemoCard(props: { memo: Memo; enterDelay?: number; class?: string }) {
  // Long by its length or by its lines (a checklist of short items runs as tall as a page).
  const long = computed(
    () => !expandLongMemos() && (props.memo.content.length > LONG_MEMO || props.memo.content.split("\n").length > LONG_MEMO_LINES),
  );
  const hidden = computed(() => isHidden(props.memo));
  // With a card swiped open, a press closes it rather than opening a memo (Mail's way).
  const open = () => (untracked(swiped) ? swiped.set(null) : openMemo(props.memo.name));
  // Phones: a card's commands, built once per memo for its swipe actions and its two system menus.
  const swipe = pointer ? undefined : computed(() => swipeActions(props.memo));
  const systemMenu = pointer ? undefined : computed(() => systemMenuItems(props.memo));
  // Only the wave's rows get a motion: a card that never moves costs no animated values.
  const rise =
    props.enterDelay === undefined
      ? undefined
      : createMotion({
          enter: { keyframes: { opacity: [0, 1], translateY: [8, 0], scale: [0.985, 1] }, duration: 280, easing: "easeOut" },
          delay: props.enterDelay,
        });
  const card = (
    <ContextMenu
      // Phones: the system's menu, the card lifting over the blurred timeline.
      items={systemMenu?.()}
      onSelect={(id) => runCommand(props.memo, id)}
      trigger={
        <Card
          onPress={open}
          accessibilityLabel={memoLabel(props.memo)}
          testID={`memo-card-${props.memo.name}`}
          class={`gap-2.5 px-4 ${pointer ? "pt-3 pb-3.5" : "py-3.5"}`}
        >
          <View class="flex-row items-center justify-between gap-2">
            <MemoMeta memo={props.memo} />
            <If
              when={pointer}
              else={
                <SystemMenu
                  items={systemMenu?.() ?? []}
                  onSelect={(id) => runCommand(props.memo, id)}
                  label="Memo actions"
                  icon="ellipsis"
                  testID={`memo-menu-${props.memo.name}`}
                  // Its 44-point target pulled into the meta line, so the line keeps its own height; quiet, as the
                  // line it sits on (a held finger opens the same menu).
                  class="-my-3 -mr-2.5"
                  tone="faint"
                />
              }
            >
              <Menu
                trigger={<IconButton
                    icon="ellipsis"
                    label="Memo actions"
                    size="sm"
                    shape="round"
                    hasPopup
                    tooltip={false}
                    testID={`memo-menu-${props.memo.name}`}
                    // Out of sight at rest so the writing leads (Things, Mail): it shows with the pointer over the card,
                    // or the keyboard on it.
                    // A 28-point circle, a step past `sm`'s 24. Pulled into the line (-my-1.5) so it does not make the
                    // 16-point line taller, and out to the right (-mr-2.5) so it sits 7 points from both the card's top
                    // and right edges: centered on the corner's diagonal, it follows the card's rounded corner.
                    class="size-7 -my-1.5 -mr-2.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity duration-120 motion-reduce:transition-none"
                  />}
              >
                <MemoMenuItems memo={props.memo} />
              </Menu>
            </If>
          </View>
          <If when={hidden()}>
            {/* A tag the user marked sensitive (the web's "blur content"): its words wait behind a press. */}
            <SensitiveCover onReveal={() => reveal(props.memo.name)} />
          </If>
          <If when={!hidden() && !!props.memo.content.trim()}>
            <View class={long() ? "max-h-72 overflow-hidden" : ""}>
              <MemoContent memo={props.memo.name} content={props.memo.content} readOnly={!isOwn(props.memo)} />
              <If when={long()}>
                {/* The text fades into the card where it folds, rather than stopping mid-line. */}
                <View
                  accessibilityElementsHidden
                  style={{ pointerEvents: "none" }}
                  class="absolute right-0 bottom-0 left-0 h-16 bg-linear-to-t from-card from-20% via-card/80 to-card/0"
                />
              </If>
            </View>
          </If>
          <If when={!hidden() && (props.memo.attachments ?? []).length > 0}>
            <Attachments attachments={props.memo.attachments ?? []} />
          </If>
          {/* Where it was written, when it has a name (the SwiftUI app's card). */}
          <If when={hidden() ? undefined : props.memo.location?.placeholder}>
            {(name) => <PlaceLabel name={name()} testID={`memo-place-${props.memo.name}`} />}
          </If>
          <SyncNotice memo={props.memo} />
          <If when={(props.memo.reactions ?? []).length > 0}>
            <ReactionSummary memo={props.memo} />
          </If>
          <If when={long() && !hidden()}>
            <View class="flex-row items-center gap-1 pt-0.5">
              <Text class="text-sm font-medium text-primary">Show more</Text>
              <Icon name="chevron-down" size={14} tone="primary" />
            </View>
          </If>
        </Card>
      }
    >
      <MemoMenuItems memo={props.memo} shortcuts={pointer} />
    </ContextMenu>
  );
  if (pointer) {
    return (
      <View class={props.class} style={rise?.style}>
        {card}
      </View>
    );
  }
  return (
    <SwipeRow
      class={props.class}
      style={rise?.style}
      leading={swipe?.().leading}
      trailing={swipe?.().trailing}
      open={swiped()?.memo === props.memo.name ? swiped()!.side : null}
      onOpenChange={(side) => swiped.set(side ? { memo: props.memo.name, side } : null)}
      rowKey={props.memo.name}
    >
      {card}
    </SwipeRow>
  );
}
