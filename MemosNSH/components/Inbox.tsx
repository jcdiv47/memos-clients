// The Inbox: who commented on the user's memos, who mentioned them, and who invited them to a Space, newest first.
// A row opens the memo (and is done); an invitation is answered in place; a held finger or a right click marks a row
// done or deletes it.

import { createMotion, Text, untracked, View } from "nsh";
import type { UserNotification } from "../api/types";
import { relativeTime } from "../lib/time";
import { openMemo } from "../nav";
import { now } from "../store/clock";
import {
  answerInvitation,
  deleteNotification,
  inboxError,
  inboxStatus,
  markDone,
  notificationMemo,
  notifications,
  refreshInbox,
} from "../store/inbox";
import { describe } from "../store/memos";
import { spaceLabel } from "../store/spaces";
import {
  Avatar,
  Banner,
  Button,
  Card,
  ContextMenu,
  duration,
  Empty,
  haptics,
  MenuItem,
  MenuSeparator,
  pointer,
  Separator,
  Skeleton,
  toast,
  toastError,
  waveDelay,
} from "../ui";

function senderName(n: UserNotification): string {
  return n.senderUser?.displayName || n.senderUser?.username || (n.sender ?? "").replace(/^users\//, "") || "Someone";
}

/** What happened, in a line. */
export function headline(n: UserNotification): string {
  const who = senderName(n);
  switch (n.type) {
    case "MEMO_COMMENT":
      return `${who} commented on your memo`;
    case "MEMO_MENTION":
      return `${who} mentioned you`;
    case "SPACE_INVITATION":
      return `${who} invited you to ${spaceLabel(n.spaceInvitation?.space) === "All Spaces" ? "a Space" : spaceLabel(n.spaceInvitation?.space)}`;
    default:
      return `${who} sent you a notification`;
  }
}

/** The words it is about: the comment, the mention, or the Space's description. */
function snippet(n: UserNotification): string {
  return (n.memoComment?.memoSnippet || n.memoMention?.memoSnippet || n.spaceInvitation?.space?.description || "").trim();
}

function done(n: UserNotification) {
  haptics.selection();
  markDone(n).catch((e) => toastError("Couldn’t mark it done.", describe(e)));
}

function remove(n: UserNotification) {
  haptics.notify("warning");
  deleteNotification(n).catch((e) => toastError("Couldn’t delete the notification.", describe(e)));
}

function answer(n: UserNotification, accept: boolean) {
  answerInvitation(n, accept).then(
    () => {
      haptics.notify("success");
      toast({ title: accept ? `You joined ${spaceLabel(n.spaceInvitation?.space)}` : "Invitation declined" });
    },
    (e) => toastError(accept ? "Couldn’t join the Space." : "Couldn’t decline the invitation.", describe(e)),
  );
}

function open(n: UserNotification) {
  const memo = notificationMemo(n);
  if (!memo) return;
  haptics.selection();
  if (n.status !== "ARCHIVED") void markDone(n).catch(() => undefined);
  openMemo(memo);
}

function Row(props: { notification: UserNotification }) {
  const n = () => props.notification;
  const unread = () => n().status !== "ARCHIVED";
  const pending = () => n().type === "SPACE_INVITATION" && (n().spaceInvitation?.state ?? "PENDING") === "PENDING" && unread();
  return (
    <ContextMenu
      items={[
        ...(unread() ? [{ id: "done", label: "Mark as done", icon: "checkmark.circle" }] : []),
        { id: "delete", label: "Delete", icon: "trash", destructive: true },
      ]}
      onSelect={(id) => (id === "done" ? done(n()) : remove(n()))}
      trigger={
        <View
          class={`flex-row gap-3 ${pointer ? "py-2.5" : "py-3"}`}
          accessibilityLabel={`${headline(n())}${unread() ? ", unread" : ""}`}
          testID={`notification-${n().name}`}
        >
          <View class="pt-0.5">
            <Avatar name={senderName(n())} size="md" />
          </View>
          <View class="flex-1 gap-1">
            <View class="flex-row items-start gap-2">
              <Text class={`flex-1 ${pointer ? "text-[13px]" : "text-[15px]"} ${unread() ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
                {headline(n())}
              </Text>
              <Text class="pt-0.5 text-xs text-muted-foreground tabular-nums">{relativeTime(n().createTime, now())}</Text>
              <If when={unread()}>
                {/* Unread: Memos Blue's dot, as Mail marks a new message. */}
                <View accessibilityElementsHidden class="mt-1.5 size-2 rounded-full bg-primary" />
              </If>
            </View>
            <If when={snippet(n())}>
              <Text class={`${pointer ? "text-[13px]" : "text-[15px]"} line-clamp-2 text-muted-foreground`}>
                {snippet(n())}
              </Text>
            </If>
            <If when={pending()}>
              <View class="flex-row gap-2 pt-1.5">
                <Button label="Join" variant="primary" size="sm" onPress={() => answer(n(), true)} testID="invitation-join" />
                <Button label="Decline" variant="secondary" size="sm" onPress={() => answer(n(), false)} testID="invitation-decline" />
              </View>
            </If>
            <If when={notificationMemo(n())}>
              {/* Ghost buttons pulled left by their own padding, so their glyphs line up with the words above. */}
              <View class={`flex-row gap-1 pt-0.5 ${pointer ? "-ml-2" : "-ml-3"}`}>
                <Button label="Open memo" variant="ghost" size="sm" icon="arrow-up-right" onPress={() => open(n())} testID="notification-open" />
                <If when={unread()}>
                  <Button label="Done" variant="ghost" size="sm" icon="check" onPress={() => done(n())} testID="notification-done" />
                </If>
              </View>
            </If>
          </View>
        </View>
      }
    >
      <If when={unread()}>
        <MenuItem label="Mark as done" icon="check" onSelect={() => done(n())} />
        <MenuSeparator />
      </If>
      <MenuItem label="Delete" icon="trash-2" destructive onSelect={() => remove(n())} />
    </ContextMenu>
  );
}

/** The Inbox's rows on a card, newest first; the loading, empty and failed states. */
export function InboxContent() {
  if (untracked(inboxStatus) !== "loading") void refreshInbox();
  const rise = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: duration.base, easing: "easeOut", delay: waveDelay(1) } });
  return (
    <View class="gap-4">
      <If when={inboxError() && notifications().length > 0}>
        <Banner
          title="Couldn’t refresh the Inbox"
          description={inboxError()!}
          action={<Button label="Retry" size="sm" variant="ghost" onPress={() => void refreshInbox()} />}
        />
      </If>
      <If when={inboxStatus() === "loading" && notifications().length === 0}>
        <Card class="gap-3 px-4 py-4" grouped={!pointer}>
          <Skeleton class="h-4 w-2/3" />
          <Skeleton class="h-3 w-1/2" />
          <Skeleton class="h-4 w-3/5" />
        </Card>
      </If>
      <If when={inboxStatus() === "error"}>
        <Empty
          icon="circle-alert"
          title="Couldn’t load the Inbox"
          description={inboxError() ?? undefined}
          action={<Button label="Try again" variant="secondary" onPress={() => void refreshInbox()} />}
        />
      </If>
      <If when={inboxStatus() === "ready" && notifications().length === 0}>
        <Empty icon="inbox" title="You’re all caught up" description="Comments on your memos, mentions and invitations to Spaces arrive here." />
      </If>
      <If when={notifications().length > 0}>
        <View style={rise.style}>
          <Card class="px-4 py-1" grouped={!pointer}>
            <Each of={notifications()} key={(n) => n.name}>
              {(n, index) => (
                <>
                  <If when={index() > 0}>
                    <Separator quiet class={pointer ? "" : "ml-11 -mr-4"} />
                  </If>
                  <Row notification={n()} />
                </>
              )}
            </Each>
          </Card>
        </View>
      </If>
    </View>
  );
}
