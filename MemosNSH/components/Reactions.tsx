// Reactions on a memo: each emoji with how many left it, grouped in the order they were first left. On a card they
// are a quiet summary; on an open memo each toggles the user's own, and a button adds another.

import { View } from "nsh";
import type { Memo, Reaction } from "../api/types";
import { describe, myReaction, toggleReaction } from "../store/memos";
import { reactionChoices } from "../store/profile";
import { currentUser } from "../store/session";
import { haptics, IconButton, Menu, MenuItem, pointer, ReactionChip, SystemMenu, toastError } from "../ui";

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

/** Adds (or takes back) a reaction: the instance's emoji, the user's own checked. The system's menu on phones. */
function ReactionPicker(props: { memo: Memo }) {
  return (
    <If
      when={pointer}
      else={
        <SystemMenu
          items={reactionChoices().map((emoji) => ({ id: emoji, label: emoji, checked: !!myReaction(props.memo, emoji) }))}
          onSelect={(emoji) => toggle(props.memo, emoji)}
          label="Add a reaction"
          icon="smile-plus"
          title="React"
          testID="reaction-add"
          class="-my-2"
        />
      }
    >
      <Menu align="start" trigger={<IconButton icon="smile-plus" label="Add a reaction" size="sm" hasPopup testID="reaction-add" />}>
        <>
          {() =>
            reactionChoices().map((emoji) => (
              <MenuItem label={emoji} checked={!!myReaction(props.memo, emoji)} onSelect={() => toggle(props.memo, emoji)} testID={`react-${emoji}`} />
            ))
          }
        </>
      </Menu>
    </If>
  );
}
