// A memo in a timeline: when and who can see it, what was written, and its commands.

import { createMotion, effect, keymap, reduceMotion, Text, untracked, View } from "nsh";
import type { Memo } from "../api/types";
import { memoTitle, taskProgress } from "../lib/markdown";
import { now } from "../store/clock";
import { fullTime, relativeTime } from "../lib/time";
import { closeMemo, openMemo, openedMemo } from "../nav";
import { account, currentUser } from "../store/session";
import { selectedSpace, spaceByName, spaceLabel } from "../store/spaces";
import { expandLongMemos } from "../store/settings";
import { Badge, Card, ContextMenu, duration, hint, Icon, IconButton, Menu, pointer, SystemMenu } from "../ui";
import { Attachments } from "./Attachments";
import { MemoActions, MemoDetail } from "./MemoDetail";
import { visibilityIcon, visibilityLabel } from "./visibility";
import { isOwn, MemoContent } from "./MemoContent";
import { MemoMenuItems, runCommand, systemMenuItems } from "./memoCommands";


/** What a screen reader says for a card: what it is about, then when, so a timeline can be skimmed by ear. */
function memoLabel(memo: Memo): string {
  const title = memoTitle(memo.content, 80) || (memo.attachments?.length ? `${memo.attachments.length} files` : "Empty memo");
  return `${title}, ${relativeTime(memo.displayTime ?? memo.createTime, now())}${memo.pinned ? ", pinned" : ""}`;
}

/** Memos longer than this fold in the timeline, behind "Show more". */
const LONG_MEMO = 520;
const LONG_MEMO_LINES = 14;

/** The line over a memo: when it was written, who can see it, whether it is pinned. */
export function MemoMeta(props: { memo: Memo }) {
  const progress = () => taskProgress(props.memo.content);
  const author = () => (props.memo.creator !== currentUser().name ? props.memo.creator.replace(/^users\//, "") : null);
  // Under All Spaces, a card says which Space it is in; inside a Space, the page already does.
  const space = () => (selectedSpace() ? undefined : spaceByName(props.memo.space));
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
    <View class="flex-row flex-wrap items-center gap-2">
      <If when={author()}>
        <View class="flex-row items-center gap-1">
          <Icon name="user-round" size={12} tone="muted" />
          <Text class="text-xs font-medium text-foreground">{author()}</Text>
        </View>
      </If>
      <Text
        class="text-xs text-muted-foreground tabular-nums"
        tooltip={pointer ? hint(fullTime(props.memo.displayTime ?? props.memo.createTime)) : undefined}
      >
        {relativeTime(props.memo.displayTime ?? props.memo.createTime, now())}
      </Text>
      <If when={account()?.kind === "server"}>
        <View class="flex-row items-center gap-1" accessibilityLabel={visibilityLabel[props.memo.visibility]}>
          <Icon name={visibilityIcon[props.memo.visibility] ?? "lock"} size={12} tone="faint" />
        </View>
      </If>
      <If when={progress().total > 0}>
        <View style={donePop.style}>
          <Badge icon="list-todo" label={`${progress().done}/${progress().total}`} tone={allDone() ? "primary" : undefined} />
        </View>
      </If>
      <If when={(props.memo.attachments?.length ?? 0) > 0}>
        <Badge icon="paperclip" label={String(props.memo.attachments!.length)} />
      </If>
      <If when={space()}>
        <Badge label={spaceLabel(space())} />
      </If>
      <If when={props.memo.pinned}>
        <View style={pinPop.style}>
          <Badge icon="pin" label="Pinned" tone="primary" />
        </View>
      </If>
    </View>
  );
}

/** The memo open in place: its whole text, files and comments in the card, its actions in the card's header.
 * Escape (or the chevron) folds it back. */
function ExpandedCard(props: { memo: Memo }) {
  keymap.bind("escape", () => closeMemo(), { when: "notEditing" });
  return (
    <Card selected elevated testID={`memo-card-${props.memo.name}`} class="gap-3 px-4 pt-3 pb-4">
      <View class="flex-row items-center justify-between gap-2">
        <MemoMeta memo={props.memo} />
        <MemoActions memo={props.memo} onClose={closeMemo} />
      </View>
      <MemoDetail name={props.memo.name} variant="inline" />
    </Card>
  );
}

/**
 * One memo of a timeline. Pressing it opens it: in place on the desktops, on its page on phones. Its menu and context menu hold its commands. `enterDelay` plays the timeline's entrance wave for
 * the first rows.
 */
export function MemoCard(props: { memo: Memo; enterDelay?: number; class?: string }) {
  // Long by its length or by its lines (a checklist of short items runs as tall as a page).
  const long = () =>
    !expandLongMemos() && (props.memo.content.length > LONG_MEMO || props.memo.content.split("\n").length > LONG_MEMO_LINES);
  const open = () => pointer && openedMemo() === props.memo.name;
  // Only the wave's rows get a motion: a card that never moves costs no animated values.
  const rise =
    props.enterDelay === undefined
      ? undefined
      : createMotion({
          enter: { keyframes: { opacity: [0, 1], translateY: [8, 0], scale: [0.985, 1] }, duration: 280, easing: "easeOut" },
          delay: props.enterDelay,
        });
  return (
    <View class={props.class} style={rise?.style}>
      <If
        when={open()}
        else={
          <ContextMenu
            // Phones: the system's menu, the card lifting over the blurred timeline.
            items={pointer ? undefined : systemMenuItems(props.memo)}
            onSelect={(id) => runCommand(props.memo, id)}
            trigger={
              <Card
                onPress={() => openMemo(props.memo.name)}
                accessibilityLabel={memoLabel(props.memo)}
                testID={`memo-card-${props.memo.name}`}
                class="gap-2 px-4 pt-3 pb-4"
              >
                <View class="flex-row items-center justify-between gap-2">
                  <MemoMeta memo={props.memo} />
                  <If
                    when={pointer}
                    else={
                      <SystemMenu
                        items={systemMenuItems(props.memo)}
                        onSelect={(id) => runCommand(props.memo, id)}
                        label="Memo actions"
                        icon="ellipsis"
                        testID={`memo-menu-${props.memo.name}`}
                      />
                    }
                  >
                    <Menu
                      trigger={<IconButton
                          icon="ellipsis"
                          label="Memo actions"
                          size="sm"
                          hasPopup
                          tooltip={false}
                          testID={`memo-menu-${props.memo.name}`}
                          // Quiet at rest so the writing leads; full on hover or focus.
                          class="opacity-60 hover:opacity-100 focus-visible:opacity-100"
                        />}
                    >
                      <MemoMenuItems memo={props.memo} />
                    </Menu>
                  </If>
                </View>
                <If when={props.memo.content.trim()}>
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
                <If when={(props.memo.attachments ?? []).length > 0}>
                  <Attachments attachments={props.memo.attachments ?? []} />
                </If>
                <If when={long()}>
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
        }
      >
        <ExpandedCard memo={props.memo} />
      </If>
    </View>
  );
}
