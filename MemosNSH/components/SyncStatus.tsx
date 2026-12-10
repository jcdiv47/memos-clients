// Where a memo stands with the server while the outbox holds its changes: a clock while they wait, a notice when the
// server refused one, and one on a copy saved apart because the original was edited elsewhere.

import { createMotion, reduceMotion, Text, untracked, View, type JSX } from "nsh";
import type { Memo } from "../api/types";
import { conflictOf, failureOf } from "../store/outbox";
import { duration, Icon, pointer } from "../ui";

/** Fades its content in as it appears (a glyph taking another's place, a notice arriving). */
export function FadeIn(props: { children: JSX.Element; ms?: number; class?: string }) {
  const fade = untracked(reduceMotion)
    ? undefined
    : createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: props.ms ?? duration.fast, easing: "easeOut" } });
  return (
    <View class={props.class} style={fade?.style}>
      {props.children}
    </View>
  );
}

/** The clock of a memo whose changes wait for the server, in place of its audience's icon. */
export function WaitingGlyph(props: { size: number }) {
  return (
    <FadeIn ms={duration.instant}>
      <View accessibilityLabel="Waiting to sync" testID="memo-waiting">
        <Icon name="clock" size={props.size} tone="muted" />
      </View>
    </FadeIn>
  );
}

/** Under a memo's words: why its change didn't upload, or that it is a copy saved apart. Nothing otherwise. */
export function SyncNotice(props: { memo: Memo; class?: string }) {
  const text = `${pointer ? "text-xs" : "text-[13px]"} leading-snug`;
  return (
    <If when={failureOf(props.memo.name) || conflictOf(props.memo.name)}>
      <FadeIn class={props.class}>
        <If
          when={failureOf(props.memo.name)}
          else={
            <View class="flex-row items-start gap-1.5" testID="memo-conflict">
              <Icon name="git-fork" size={pointer ? 13 : 14} tone="muted" class="mt-px" />
              <Text class={`flex-1 text-muted-foreground ${text}`}>Edited on another device. Your version was saved separately.</Text>
            </View>
          }
        >
          <View class="flex-row items-start gap-1.5" testID="memo-refused">
            <Icon name="triangle-alert" size={pointer ? 13 : 14} tone="destructive" class="mt-px" />
            <Text class={`flex-1 text-destructive ${text}`}>{`Couldn’t upload: ${failureOf(props.memo.name)}`}</Text>
          </View>
        </If>
      </FadeIn>
    </If>
  );
}
