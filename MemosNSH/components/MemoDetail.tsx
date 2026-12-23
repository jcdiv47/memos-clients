// One memo, whole: its text (selectable), when and who can see it, its files, its tags, and its comments, on a page:
// over the timeline on the desktop, pushed on phones.

import { batch, createMotion, effect, type JSX, keymap, reduceMotion, resource, signal, Text, untracked, View } from "nsh";
import type { Memo } from "../api/types";
import { extractTags, taskProgress } from "../lib/markdown";
import { clockTime, dayTitle, fullTime, relativeTime, shortDayTime } from "../lib/time";
import { now } from "../store/clock";
import { editingMemo, openTag, stopEditing } from "../nav";
import { describe, memoByName, reloadMemo } from "../store/memos";
import { account, backend } from "../store/session";
import { spaceByName, spaceLabel } from "../store/spaces";
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Chip,
  duration,
  Empty,
  haptics,
  Hint,
  Icon,
  IconButton,
  Menu,
  PlaceLabel,
  pointer,
  SectionHeader,
  Separator,
  Skeleton,
  TextArea,
  toastError,
  waveDelay,
} from "../ui";
import { Composer } from "./Composer";
import { visibilityIcon, visibilityLabel } from "./visibility";
import { FadeIn, SyncNotice } from "./SyncStatus";
import { LinkPreview } from "./LinkPreview";
import { isWaiting } from "../store/outbox";
import { isOwn, MemoContent } from "./MemoContent";
import { type MemoCommand, memoCommands, MemoMenuItems } from "./memoCommands";
import { Attachments } from "./Attachments";
import { ReactionSummary } from "./Reactions";
import { MemoLinkList } from "./MemoLinks";

/** A memo's comments and the one being written: shared by the list and the box, which a phone docks at the page's
 * foot. */
export function createCommentThread(memoName: string) {
  const comments = resource(
    () => memoName,
    async (name) => (await backend()?.listComments(name)) ?? [],
  );
  const added = signal<Memo[]>([]);
  const draft = signal("");
  const sending = signal(false);
  // Sent here, until the server's list holds them (a refetch would show them twice).
  const all = () => {
    const listed = comments() ?? [];
    const names = new Set(listed.map((c) => c.name));
    return [...listed, ...added().filter((c) => !names.has(c.name))];
  };
  const send = async () => {
    const text = draft().trim();
    const source = backend();
    if (!text || sending() || !source) return;
    sending.set(true);
    try {
      // Whoever can see the memo can see its comments.
      const memo = memoByName(memoName);
      const comment = await source.createComment(memo ?? { name: memoName, visibility: "PRIVATE" }, text);
      batch(() => {
        added.update((list) => [...list, comment]);
        draft.set("");
      });
      haptics.notify("success");
    } catch (error) {
      toastError("Couldn’t send the comment.", describe(error));
    } finally {
      sending.set(false);
    }
  };
  return { comments, all, draft, sending, send };
}
export type CommentThread = ReturnType<typeof createCommentThread>;

/** The comments, as a conversation. */
function CommentList(props: { thread: CommentThread }) {
  const t = props.thread;
  return (
    <>
      <If when={t.comments.state() === "errored"}>
        <Banner
          title="Couldn’t load comments"
          description={describe(t.comments.error())}
          action={<Button label="Retry" size="sm" variant="ghost" onPress={() => void t.comments.refetch()} />}
        />
      </If>
      <If when={t.comments.state() === "pending"}>
        <View class="gap-2">
          <Skeleton class="h-3 w-2/3" />
          <Skeleton class="h-3 w-1/2" />
        </View>
      </If>
      <Each of={t.all()} key={(c) => c.name}>
        {(comment, index) => {
          // The first comments cascade in; one sent later (past the wave) rises at once.
          const rise = createMotion({
            enter: { keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: duration.base, easing: "easeOut", delay: waveDelay(untracked(index)) },
          });
          return (
            // A conversation, not a stack of boxes: who, when, then what they said, beside their avatar.
            <View class="flex-row gap-3" style={rise.style}>
              <View class="pt-0.5">
                <Avatar name={(comment().creator ?? "").replace("users/", "")} size="md" />
              </View>
              <View class="flex-1 gap-0.5">
                <View class="flex-row items-baseline gap-2">
                  <Text class={`font-semibold text-foreground ${pointer ? "text-sm" : "text-[15px]"}`}>{(comment().creator ?? "").replace("users/", "")}</Text>
                  <Text
                    class="text-xs text-muted-foreground tabular-nums"
                    tooltip={pointer ? <Hint text={fullTime(comment().createTime)} /> : undefined}
                  >
                    {relativeTime(comment().createTime, now())}
                  </Text>
                </View>
                <MemoContent memo={comment().name} content={comment().content} selectable readOnly comment />
              </View>
            </View>
          );
        }}
      </Each>
    </>
  );
}

/** One field with its send button inside, at the end of its last line, as a message box. `bare` in a glass bar (a
 * phone's page foot): no box of its own. */
export function CommentBox(props: { thread: CommentThread; bare?: boolean }) {
  const t = props.thread;
  const focused = signal(false);
  return (
    <View
      style={{ borderCurve: "continuous" }}
      class={`flex-row ${t.draft().includes("\n") ? "items-end" : "items-center"} gap-2 ${
        props.bare
          ? "flex-1 min-h-11 pl-3"
          : `min-h-9 rounded-[18px] border bg-card py-1.5 pr-1.5 pl-3.5 transition-colors duration-120 ease-out motion-reduce:transition-none ${focused() ? "border-ring/75 outline-3 outline-ring/15" : "border-card-border"}`
      }`}
    >
      <TextArea
        value={t.draft()}
        onChange={(value) => t.draft.set(value)}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        // With none yet, the field itself invites the first.
        placeholder={!props.bare && t.comments.state() === "ready" && t.all().length === 0 ? "No comments yet. Write the first…" : "Write a comment…"}
        label="Comment"
        submitBehavior={pointer ? "submit" : "newline"}
        onSubmit={() => void t.send()}
        testID="comment-input"
        class="flex-1 max-h-40 py-0.5"
      />
      <IconButton
        icon="arrow-up"
        label="Send"
        variant="primary"
        // In the phone's glass bar, as large as the capture bar's +, concentric with the bar's ends.
        size={props.bare ? "md" : "sm"}
        loading={t.sending()}
        disabled={!t.draft().trim()}
        tooltip={false}
        onPress={() => void t.send()}
        // Round, concentric with the field's 18pt corner at its 6pt inset.
        shape="round"
        // In glass, nothing to send is a faint glyph on a whisper of a disc, concentric with the bar as the + is.
        class={props.bare && !t.draft().trim() && !t.sending() ? "bg-foreground/10 disabled:bg-foreground/10" : undefined}
        testID="comment-send"
      />
    </View>
  );
}

/** The comments under an open memo; given a `thread`, its box lives at the page's foot (a phone) and only the list
 * is here. */
function Comments(props: { memo: string; thread?: CommentThread }) {
  const thread = props.thread ?? createCommentThread(props.memo);
  return (
    <View class={thread.all().length > 0 ? "gap-4" : "gap-2.5"}>
      {/* With none yet, the header says so and the field below invites the first: no separate line. */}
      <SectionHeader title={thread.all().length > 0 ? `Comments · ${thread.all().length}` : "Comments"} />
      <CommentList thread={thread} />
      <If when={!props.thread}>
        <CommentBox thread={thread} />
      </If>
    </View>
  );
}

/** The commands of an open memo on the desktop: pin and edit at hand, the rest in its menu, and a way to close it.
 * Their shortcuts are bound while it shows. */
export function MemoActions(props: { memo: Memo }) {
  const commands = () => memoCommands(props.memo);
  const run = (id: MemoCommand["id"]) => commands().find((c) => c.id === id)?.run();
  // Not while typing (a comment, the composer): those keys belong to the text there.
  keymap.bind("mod+e", () => run("edit"), { when: "notEditing" });
  keymap.bind("mod+shift+p", () => run("pin"), { when: "notEditing" });
  keymap.bind("mod+shift+c", () => run("copy"), { when: "notEditing" });
  keymap.bind("mod+shift+a", () => run("archive"), { when: "notEditing" });
  keymap.bind("mod+backspace", () => run("delete"), { when: "notEditing" });
  const has = (id: MemoCommand["id"]) => commands().some((c) => c.id === id);
  // The pin glyph swapping lands with a crisp pop (`fast`, so a second quick press meets a settled button): on a toggle only, never when the actions first show.
  const pinPop = createMotion();
  let wasPinned: boolean | undefined;
  effect(() => {
    const pinned = props.memo.pinned;
    if (wasPinned !== undefined && pinned !== wasPinned && !untracked(reduceMotion)) {
      void pinPop.play({ keyframes: { scale: [0.78, 1.05, 1] }, duration: duration.fast, easing: "easeOut" });
    }
    wasPinned = pinned;
  });
  return (
    <View class="flex-row items-center gap-0.5">
      <View style={pinPop.style}>
        <IconButton
          icon={props.memo.pinned ? "pin-off" : "pin"}
          label={props.memo.pinned ? "Unpin" : "Pin"}
          shortcut={keymap.label("mod+shift+p")}
          selected={props.memo.pinned}
          disabled={!has("pin")}
          onPress={() => run("pin")}
          testID="open-memo-pin"
        />
      </View>
      <IconButton
        icon="pencil"
        label="Edit"
        shortcut={keymap.label("mod+e")}
        disabled={!has("edit")}
        onPress={() => run("edit")}
        testID="open-memo-edit"
      />
      <Menu trigger={<IconButton icon="ellipsis" label="More actions" hasPopup tooltip={false} testID="open-memo-more" />}>
        <MemoMenuItems memo={props.memo} shortcuts />
      </Menu>
    </View>
  );
}

/** One side of the read/edit switch, fading in as it takes the other's place. */
function ModeFade(props: { children: JSX.Element; class?: string }) {
  const fade = createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: duration.fast, easing: "easeOut" } });
  return (
    <View class={props.class} style={fade.style}>
      {props.children}
    </View>
  );
}

/** A quiet separator between a meta line's clusters. */
function Dot() {
  return (
    <Text accessibilityElementsHidden class="text-xs text-faint">
      ·
    </Text>
  );
}

/** The head of an open memo, on its paper: when it was written, who can see it, its Space, and who wrote it (when
 * not the user) and its states. Quiet, so the memo's own words lead. */
function Meta(props: { memo: Memo }) {
  const space = () => spaceByName(props.memo.space);
  // Every task done: the count in Memos Blue, as on the memo's card.
  const allDone = () => {
    const p = taskProgress(props.memo.content);
    return p.total > 0 && p.done === p.total;
  };
  const when = () => {
    const iso = props.memo.displayTime ?? props.memo.createTime;
    const time = Date.parse(iso ?? "");
    if (Number.isNaN(time)) return "";
    return pointer ? `${dayTitle(iso)} at ${clockTime(time)}` : shortDayTime(iso);
  };
  // The same line as a card in the timeline: clusters set apart by quiet middots, each middot kept with the cluster
  // after it, so a line that wraps never ends on one. Text a step larger on phones, where it heads a page.
  const meta = pointer ? "text-xs" : "text-sm";
  const iconSize = pointer ? 12 : 14;
  return (
    // Phones: no middots; the clusters (each led by its icon) stand apart by space, so a wrapped line reads cleanly.
    <View class={`flex-row flex-wrap items-center gap-y-1 ${pointer ? "gap-x-1.5" : "gap-x-3"}`}>
      <If when={!isOwn(props.memo)}>
        <View class="flex-row items-center gap-1.5">
          <Avatar name={props.memo.creator.replace(/^users\//, "")} size="sm" />
          <Text class={`${meta} font-medium text-foreground`}>{props.memo.creator.replace(/^users\//, "")}</Text>
        </View>
      </If>
      <View class="flex-row items-center gap-1.5">
        <If when={!isOwn(props.memo)}>
          <If when={pointer}>
            <Dot />
          </If>
        </If>
        <Text class={`${meta} text-muted-foreground tabular-nums`} tooltip={pointer ? <Hint text={fullTime(props.memo.displayTime ?? props.memo.createTime)} /> : undefined}>
          {when()}
        </Text>
      </View>
      <If when={account()?.kind === "server"}>
        <View class="flex-row items-center gap-1.5">
          <If when={pointer}>
            <Dot />
          </If>
          <View class="flex-row items-center gap-1">
            <Icon name={visibilityIcon[props.memo.visibility] ?? "lock"} size={iconSize} tone="muted" />
            <Text class={`${meta} text-muted-foreground`}>{visibilityLabel[props.memo.visibility]}</Text>
          </View>
        </View>
      </If>
      <If when={isWaiting(props.memo.name)}>
        {/* Its changes wait for the server: said in words here, where the line has room. */}
        <View class="flex-row items-center gap-1.5">
          <If when={pointer}>
            <Dot />
          </If>
          <FadeIn ms={duration.instant} class="flex-row items-center gap-1">
            <Icon name="clock" size={iconSize} tone="muted" />
            <Text class={`${meta} text-muted-foreground`} testID="memo-waiting-detail">Waiting to sync</Text>
          </FadeIn>
        </View>
      </If>
      <If when={taskProgress(props.memo.content).total > 0}>
        <View class="flex-row items-center gap-1.5">
          <If when={pointer}>
            <Dot />
          </If>
          <View class="flex-row items-center gap-1">
            <Icon name="circle-check" size={iconSize} tone={allDone() ? "primary" : "muted"} />
            <Text class={`${meta} tabular-nums ${allDone() ? "text-primary" : "text-muted-foreground"}`}>
              {`${taskProgress(props.memo.content).done}/${taskProgress(props.memo.content).total}`}
            </Text>
          </View>
        </View>
      </If>
      <If when={space()}>
        <View class="flex-row items-center gap-1.5">
          <If when={pointer}>
            <Dot />
          </If>
          <View class="flex-row items-center gap-1">
            <If when={space()!.icon?.emoji} else={<Icon name="users-round" size={iconSize} tone="muted" />}>
              <Text accessibilityElementsHidden class={`${pointer ? "text-[11px]" : "text-xs"} leading-none`}>{space()!.icon!.emoji}</Text>
            </If>
            <Text class={`${meta} text-muted-foreground`}>{space()!.title}</Text>
          </View>
        </View>
      </If>
      <If when={props.memo.pinned}>
        <View class="w-1" />
        <Badge icon="pin" label="Pinned" tone="primary" />
      </If>
      <If when={props.memo.state === "ARCHIVED"}>
        <Badge icon="archive" label="Archived" />
      </If>
    </View>
  );
}



/** One memo, whole: its time and audience above its text on a card, its files, tags and comments. */
export function MemoDetail(props: { name: string; /** A phone's page docks the comment box at its foot. */ comments?: CommentThread }) {
  const memo = () => memoByName(props.name);
  const missing = signal<string | null>(null);
  // Opened from a link before any timeline loaded it.
  const load = () => {
    missing.set(null);
    reloadMemo(props.name).catch((error) => missing.set(describe(error)));
  };
  if (!memo()) load();
  const fade = createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: duration.base, easing: "easeOut" } });
  const editing = () => pointer && editingMemo() === props.name;
  // The tags the text does not already show as chips (MemoContent renders each inline `#tag`).
  const extraTags = (memo: Memo) => {
    const inline = new Set(extractTags(memo.content).map((t) => t.toLowerCase()));
    return (memo.tags ?? []).filter((t) => !inline.has(t.toLowerCase()));
  };
  const server = () => account()?.kind === "server";

  return (
    <If
      when={memo()}
      else={
        <If when={missing()} else={<View class="gap-3 p-6"><Skeleton class="h-4 w-1/3" /><Skeleton class="h-4 w-full" /></View>}>
          <Empty
            icon="sticky-note"
            title="This memo isn’t available"
            description={missing() ?? undefined}
            action={<Button label="Try again" variant="secondary" onPress={load} />}
          />
        </If>
      }
    >
      {(m) => (
        <View class="gap-6" style={fade.style}>
          <If
            when={editing()}
            else={
              <ModeFade>
                {/* The memo read as a page (Bear, Notes), straight on the paper, no card around it: its head (when, who can
                    see it, where), then its words (at a reading size on the desktop). */}
                <View class={pointer ? "gap-5 pb-2" : "gap-4 pb-1"}>
                    <Meta memo={m()} />
                    <SyncNotice memo={m()} />
                    <MemoContent memo={m().name} content={m().content} selectable readOnly={!isOwn(m())} reading />
                    <If when={(m().attachments ?? []).length > 0}>
                      <Attachments attachments={m().attachments ?? []} />
                    </If>
                    <If when={m().location}>
                      {(where) => <PlaceLabel name={where().placeholder || "Location"} testID="memo-place" />}
                    </If>
                    {/* The first web link's page, as the server reads it (the SwiftUI app's preview card). */}
                    <LinkPreview content={m().content} />
                </View>
              </ModeFade>
            }
          >
            <ModeFade class="rounded-(--radius-card) border border-border bg-card p-3">
              <Composer memo={m()} variant="page" autoFocus onDone={() => stopEditing()} />
            </ModeFade>
          </If>
          <If when={editing() && (m().attachments ?? []).length > 0}>
            <Attachments attachments={m().attachments ?? []} />
          </If>
          <If when={extraTags(m()).length > 0}>
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={extraTags(m())}>{(tag) => <Chip label={`#${tag()}`} onPress={() => openTag(tag())} />}</Each>
            </View>
          </If>
          {/* Reactions on a server's memo: each toggles the user's own; the smile adds another. */}
          <If when={server() && !m().parent}>
            <ReactionSummary memo={m()} interactive />
          </If>
          <MemoLinkList memo={m()} />
          {/* Docked on a phone with none yet, the box at the foot invites the first: no empty section above it. */}
          <If when={server() && !m().parent && (!props.comments || props.comments.comments.state() !== "ready" || props.comments.all().length > 0)}>
            <Separator />
            <Comments memo={m().name} thread={props.comments} />
          </If>
        </View>
      )}
    </If>
  );
}
