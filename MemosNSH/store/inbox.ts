// The Inbox: comments on the user's memos, mentions, and invitations to Spaces, as the server keeps them. Marking one
// done archives it on the server; the unread count follows.

import { batch, signal, untracked } from "nsh";
import type { UserNotification } from "../api/types";
import { same } from "../lib/same";
import { backend } from "./session";
import { describe } from "./memos";
import { loadSpaces } from "./spaces";

const list = signal<UserNotification[]>([], { equals: same });
const status = signal<"idle" | "loading" | "ready" | "error">("idle");
const failure = signal<string | null>(null);
let generation = 0;

/** The notifications, newest first (tracked). */
export const notifications = () => list();
/** `idle`, `loading`, `ready` or `error` (tracked). */
export const inboxStatus = () => status();
/** Why the last load failed (tracked). */
export const inboxError = () => failure();
/** How many are still unread (tracked). */
export const unreadCount = () => list().filter((n) => n.status !== "ARCHIVED").length;

/** Reads the notifications again; a failure keeps what is shown. */
export async function refreshInbox(): Promise<void> {
  const source = untracked(backend);
  if (!source || source.kind !== "server") return;
  const mine = ++generation;
  if (untracked(status) !== "ready") status.set("loading");
  try {
    const next = await source.listNotifications();
    if (mine !== generation) return;
    batch(() => {
      list.set(next);
      status.set("ready");
      failure.set(null);
    });
  } catch (error) {
    if (mine !== generation) return;
    batch(() => {
      failure.set(describe(error));
      if (untracked(list).length === 0) status.set("error");
    });
  }
}

function replace(name: string, change: (n: UserNotification) => UserNotification | null) {
  list.update((all) =>
    all.flatMap((n) => {
      if (n.name !== name) return [n];
      const next = change(n);
      return next ? [next] : [];
    }),
  );
}

/** Marks a notification done, at once and then on the server; back as it was if the server refuses. */
export async function markDone(notification: UserNotification): Promise<void> {
  if (notification.status === "ARCHIVED") return;
  replace(notification.name, (n) => ({ ...n, status: "ARCHIVED" }));
  try {
    await untracked(backend)?.archiveNotification(notification.name);
  } catch (error) {
    replace(notification.name, (n) => ({ ...n, status: notification.status }));
    throw error;
  }
}

/** Deletes a notification; back in its place if the server refuses. */
export async function deleteNotification(notification: UserNotification): Promise<void> {
  const before = untracked(list);
  replace(notification.name, () => null);
  try {
    await untracked(backend)?.deleteNotification(notification.name);
  } catch (error) {
    list.set(before);
    throw error;
  }
}

/** Joins or declines the Space an invitation offers, then marks it done; joining lists the Space at once. */
export async function answerInvitation(notification: UserNotification, accept: boolean): Promise<void> {
  const invitation = notification.spaceInvitation?.spaceInvitation;
  const source = untracked(backend);
  if (!invitation || !source) return;
  await source.answerInvitation(invitation, accept);
  replace(notification.name, (n) => ({
    ...n,
    status: "ARCHIVED",
    spaceInvitation: { ...n.spaceInvitation, state: accept ? "ACCEPTED" : "DECLINED" },
  }));
  void source.archiveNotification(notification.name).catch(() => undefined);
  if (accept) void loadSpaces();
}

/** The memo a notification is about, to open: the one commented on, or the memo with the mention. */
export function notificationMemo(n: UserNotification): string | undefined {
  if (n.memoComment) return n.memoComment.relatedMemo || n.memoComment.memo;
  if (n.memoMention) return n.memoMention.relatedMemo || n.memoMention.memo;
  return undefined;
}

/** Forgets the Inbox (signing out). */
export function resetInbox() {
  generation += 1;
  batch(() => {
    list.set([]);
    status.set("idle");
    failure.set(null);
  });
}
