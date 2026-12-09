// One memo, whole: its text (selectable), when and who can see it, its files, its tags, and its comments, on a page:
// over the timeline on the desktop, pushed on phones.

import { batch, createMotion, effect, type JSX, keymap, reduceMotion, resource, signal, Text, untracked, View } from "nsh";
import type { Memo } from "../api/types";
import { extractTags, taskProgress } from "../lib/markdown";
import { clockTime, dayTitle, fullTime, relativeTime } from "../lib/time";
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
  Card,
  Chip,
  duration,
  Empty,
  haptics,
  hint,
  Icon,
  IconButton,
  Menu,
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
import { isOwn, MemoContent } from "./MemoContent";
import { type MemoCommand, memoCommands, MemoMenuItems } from "./memoCommands";
import { Attachments } from "./Attachments";

function Comments(props: { memo: string }) {
  const parent = () => memoByName(props.memo);
  const comments = resource(
    () => props.memo,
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
      const memo = parent();
      const comment = await source.createComment(memo ?? { name: props.memo, visibility: "PRIVATE" }, text);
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

  const commentFocused = signal(false);
  return (
    <View class={all().length > 0 ? "gap-4" : "gap-2.5"}>
      {/* With none yet, the header says so and the field below invites the first: no separate line. */}
      <SectionHeader title={all().length > 0 ? `Comments · ${all().length}` : "Comments"} />
      <If when={comments.state() === "errored"}>
        <Banner
          title="Couldn’t load comments"
          description={describe(comments.error())}
          action={<Button label="Retry" size="sm" variant="ghost" onPress={() => void comments.refetch()} />}
        />
      </If>
      <If when={comments.state() === "pending"}>
        <View class="gap-2">
          <Skeleton class="h-3 w-2/3" />
          <Skeleton class="h-3 w-1/2" />
        </View>
      </If>
      <Each of={all()} key={(c) => c.name}>
        {(comment, index) => {
          // The first comments cascade in; one sent later (past the wave) rises at once.
          const rise = createMotion({
            enter: { keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: duration.base, easing: "easeOut", delay: waveDelay(untracked(index)) },
          });
          return (
            // A conversation, not a stack of boxes: who, when, then what they said, beside their avatar.
            <View class="flex-row gap-3" style={rise.style}>
              <Avatar name={(comment().creator ?? "").replace("users/", "")} size="md" />
              <View class="flex-1 gap-0.5">
                <View class="flex-row items-baseline gap-2">
                  <Text class="text-sm font-semibold text-foreground">{(comment().creator ?? "").replace("users/", "")}</Text>
                  <Text
                    class="text-xs text-muted-foreground tabular-nums"
                    tooltip={pointer ? hint(fullTime(comment().createTime)) : undefined}
                  >
                    {relativeTime(comment().createTime, now())}
                  </Text>
                </View>
                <MemoContent memo={comment().name} content={comment().content} selectable readOnly />
              </View>
            </View>
          );
        }}
      </Each>
      {/* One field with its send button inside, at the end of its last line, as a message box. */}
      <View
        style={{ borderCurve: "continuous" }}
        class={`flex-row ${draft().includes("\n") ? "items-end" : "items-center"} gap-2 min-h-9 rounded-(--radius-card) border bg-field py-1.5 pr-1.5 pl-3.5 transition-colors duration-120 ease-out motion-reduce:transition-none ${commentFocused() ? "border-ring/75 outline-3 outline-ring/15" : "border-input"}`}
      >
        <TextArea
          value={draft()}
          onChange={(value) => draft.set(value)}
          onFocus={() => commentFocused.set(true)}
          onBlur={() => commentFocused.set(false)}
          // With none yet, the field itself invites the first.
          placeholder={comments.state() === "ready" && all().length === 0 ? "No comments yet. Write the first…" : "Write a comment…"}
          label="Comment"
          submitBehavior={pointer ? "submit" : "newline"}
          onSubmit={() => void send()}
          testID="comment-input"
          class="flex-1 max-h-40 py-0.5"
        />
        <IconButton
          icon="arrow-up"
          label="Send"
          variant={draft().trim() ? "primary" : "secondary"}
          size="sm"
          loading={sending()}
          disabled={!draft().trim()}
          tooltip={false}
          onPress={() => void send()}
          // Round in the field's rounded end, so the two curves run together at one line's height.
          shape="round"
          testID="comment-send"
        />
      </View>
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
    <Text accessibilityElementsHidden class="text-xs text-faint/70">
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
    return Number.isNaN(time) ? "" : `${dayTitle(iso)} at ${clockTime(new Date(time))}`;
  };
  // The same line as a card in the timeline: items set apart by space, not separators.
  return (
    <View class="flex-row flex-wrap items-center gap-x-1.5 gap-y-1">
      <If when={!isOwn(props.memo)}>
        <View class="flex-row items-center gap-1.5">
          <Avatar name={props.memo.creator.replace(/^users\//, "")} size="sm" />
          <Text class="text-xs font-medium text-foreground">{props.memo.creator.replace(/^users\//, "")}</Text>
        </View>
        <Dot />
      </If>
      <Text class="text-xs text-muted-foreground tabular-nums" tooltip={pointer ? hint(fullTime(props.memo.displayTime ?? props.memo.createTime)) : undefined}>
        {when()}
      </Text>
      <If when={account()?.kind === "server"}>
        <Dot />
        <View class="flex-row items-center gap-1">
          <Icon name={visibilityIcon[props.memo.visibility] ?? "lock"} size={12} tone="muted" />
          <Text class="text-xs text-muted-foreground">{visibilityLabel[props.memo.visibility]}</Text>
        </View>
      </If>
      <If when={taskProgress(props.memo.content).total > 0}>
        <Dot />
        <View class="flex-row items-center gap-1">
          <Icon name="circle-check" size={12} tone={allDone() ? "primary" : "muted"} />
          <Text class={`text-xs tabular-nums ${allDone() ? "text-primary" : "text-muted-foreground"}`}>
            {`${taskProgress(props.memo.content).done}/${taskProgress(props.memo.content).total}`}
          </Text>
        </View>
      </If>
      <If when={space()}>
        <Dot />
        <View class="flex-row items-center gap-1">
          <If when={space()!.icon?.emoji} else={<Icon name="users-round" size={12} tone="muted" />}>
            <Text accessibilityElementsHidden class="text-[11px] leading-none">{space()!.icon!.emoji}</Text>
          </If>
          <Text class="text-xs text-muted-foreground">{space()!.title}</Text>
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
export function MemoDetail(props: { name: string }) {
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
                {/* Desktop: the memo read as a page (Bear, Notes), straight on the paper, no card around it: its head (when,
                    who can see it, where), then its words at a reading size. Phones keep it on a card. */}
                <If
                  when={pointer}
                  else={
                    <Card class="gap-4 px-5 pt-4 pb-5">
                      <Meta memo={m()} />
                      <MemoContent memo={m().name} content={m().content} selectable readOnly={!isOwn(m())} />
                      <If when={(m().attachments ?? []).length > 0}>
                        <Attachments attachments={m().attachments ?? []} />
                      </If>
                    </Card>
                  }
                >
                  <View class="gap-5 pb-2">
                    <Meta memo={m()} />
                    <MemoContent memo={m().name} content={m().content} selectable readOnly={!isOwn(m())} reading />
                    <If when={(m().attachments ?? []).length > 0}>
                      <Attachments attachments={m().attachments ?? []} />
                    </If>
                  </View>
                </If>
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
          <If when={server() && !m().parent}>
            <Separator />
            <Comments memo={m().name} />
          </If>
        </View>
      )}
    </If>
  );
}
