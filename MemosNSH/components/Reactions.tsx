// Reactions on a memo: each emoji with how many left it, grouped in the order they were first left. On a card they
// are a quiet summary; on an open memo each toggles the user's own, and a button adds another.

import { signal, View } from "nsh";
import type { Memo, Reaction } from "../api/types";
import { describe, myReaction, toggleReaction } from "../store/memos";
import { reactionChoices } from "../store/profile";
import { currentUser } from "../store/session";
import { haptics, IconButton, pointer, Popover, ReactionChip, ReactionOption, toastError } from "../ui";

/** The reactions grouped by emoji, in the order each was first left, with whether the user is among them. */
export function groupReactions(reactions: readonly Reaction[], me: string): { emoji: string; count: number; mine: boolean }[] {
  const groups = new Map<string, { emoji: string; count: number; mine: boolean }>();
  for (const r of reactions) {
    const group = groups.get(r.reactionType) ?? { emoji: r.reactionType, count: 0, mine: false };
    group.count += 1;
    if (r.creator === me) group.mine = true;
    groups.set(r.reactionType, group);
  }
  return [...groups.values()];
}

function toggle(memo: Memo, emoji: string) {
  haptics.selection();
  toggleReaction(memo.name, emoji).catch((error) => toastError("Couldn’t react to the memo.", describe(error)));
}

/** The memo's reactions as chips; `interactive` on an open memo, where each toggles the user's own. */
export function ReactionSummary(props: { memo: Memo; interactive?: boolean }) {
  const groups = () => groupReactions(props.memo.reactions ?? [], currentUser().name);
  return (
    <If when={groups().length > 0 || props.interactive}>
      <View class="flex-row flex-wrap items-center gap-1.5">
        <Each of={groups()} key={(g) => g.emoji}>
          {(group) => (
            <ReactionChip
              emoji={group().emoji}
              count={group().count}
              mine={group().mine}
              onPress={props.interactive ? () => toggle(props.memo, group().emoji) : undefined}
              testID={`reaction-${group().emoji}`}
            />
          )}
        </Each>
        <If when={props.interactive}>
          <ReactionPicker memo={props.memo} />
        </If>
      </View>
    </If>
  );
}

/** Adds (or takes back) a reaction: a floating tray of the instance's emoji, the user's own highlighted. */
function ReactionPicker(props: { memo: Memo }) {
  const open = signal(false);
  return (
    <Popover
      open={open()}
      onOpenChange={(next) => open.set(next)}
      placement="top"
      align="start"
      popupClass={pointer ? "p-1" : "p-1.5"}
      trigger={(toggle) => (
        <IconButton
          icon="smile-plus"
          label="Add a reaction"
          size="sm"
          shape="round"
          hasPopup
          expanded={open()}
          testID="reaction-add"
          onPress={toggle}
        />
      )}
    >
      <View class={`flex-row flex-wrap items-center gap-0.5 ${pointer ? "max-w-[272px]" : "max-w-[336px]"}`}>
        <Each of={reactionChoices()}>
          {(emoji) => (
            <ReactionOption
              emoji={emoji()}
              mine={!!myReaction(props.memo, emoji())}
              onPress={() => {
                open.set(false);
                toggle(props.memo, emoji());
              }}
              testID={`react-${emoji()}`}
            />
          )}
        </Each>
      </View>
    </Popover>
  );
}
