// One memo, whole: its text (selectable), when and who can see it, its files, its tags, and its comments. The desktop
// shows it opened in place in the timeline; phones on its own page.

import { batch, createAnimatedValue, createMotion, effect, type JSX, keymap, reduceMotion, resource, Scroll, signal, Text, untracked, View, windowSize } from "nsh";
import type { Memo } from "../api/types";
import { extractTags } from "../lib/markdown";
import { fullTime } from "../lib/time";
import { editingMemo, openTag, stopEditing } from "../nav";
import { describe, memoByName, reloadMemo } from "../store/memos";
import { account, backend } from "../store/session";
import { spaceByName, spaceLabel } from "../store/spaces";
import {
  Badge,
  Banner,
  Button,
  Card,
  Chip,
  duration,
  Empty,
  haptics,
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

  return (
    <View class="gap-3">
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
            <View class="gap-1 rounded-(--radius-inner) bg-well px-3 py-2" style={rise.style}>
              <Text class="text-xs text-muted-foreground">
                {(comment().creator ?? "").replace("users/", "")} · {fullTime(comment().createTime)}
              </Text>
              <MemoContent memo={comment().name} content={comment().content} selectable readOnly />
            </View>
          );
        }}
      </Each>
      <If when={comments.state() === "ready" && all().length === 0}>
        <Text class="text-sm text-muted-foreground">No comments yet.</Text>
      </If>
      <View class="flex-row items-end gap-2">
        <TextArea
          variant="field"
          value={draft()}
          onChange={(value) => draft.set(value)}
          placeholder="Write a comment…"
          label="Comment"
          submitBehavior={pointer ? "submit" : "newline"}
          onSubmit={() => void send()}
          testID="comment-input"
          class="flex-1 max-h-40"
        />
        <Button label="Send" variant={draft().trim() ? "primary" : "secondary"} icon="arrow-up" loading={sending()} disabled={!draft().trim()} onPress={() => void send()} />
      </View>
    </View>
  );
}

/** The commands of an open memo on the desktop: pin and edit at hand, the rest in its menu, and a way to close it.
 * Their shortcuts are bound while it shows. */
export function MemoActions(props: { memo: Memo; onClose: () => void; /** The fold chevron (in place in the timeline). */ collapsible?: boolean }) {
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
          size="sm"
          onPress={() => run("pin")}
          testID="open-memo-pin"
        />
      </View>
      <IconButton
        icon="pencil"
        label="Edit"
        shortcut={keymap.label("mod+e")}
        disabled={!has("edit")}
        size="sm"
        onPress={() => run("edit")}
        testID="open-memo-edit"
      />
      <Menu trigger={<IconButton icon="ellipsis" label="More actions" size="sm" hasPopup tooltip={false} testID="open-memo-more" />}>
        <MemoMenuItems memo={props.memo} shortcuts />
      </Menu>
      <If when={props.collapsible !== false}>
        <IconButton icon="chevron-up" label="Collapse" shortcut="Esc" size="sm" onPress={props.onClose} testID="open-memo-close" />
      </If>
    </View>
  );
}

/** How tall an open memo's text grows in the timeline before it scrolls inside its card: most of the window, so the
 * card's header, its comments and the memos around it stay in reach. */
const MAX_TEXT_SHARE = 0.6;
const MAX_TEXT_HEIGHT = 560;
/** An open memo's text in the timeline: as tall as it is, up to the limit, then scrolling inside the card. */
function BoundedText(props: { children: JSX.Element }) {
  const limit = () => Math.min(MAX_TEXT_HEIGHT, Math.round(windowSize().height * MAX_TEXT_SHARE));
  const contentHeight = signal(0);
  // How far the text scrolls: what is past the limit.
  const overflow = () => contentHeight() - limit();
  // The scroll offset, on the UI thread: the fade follows it with no JavaScript per frame.
  const offset = createAnimatedValue(0);
  return (
    <View>
      <Scroll scrollValue={offset} style={{ maxHeight: limit(), flexGrow: 0 }} contentClass="pr-1" testID="open-memo-text">
        <View onLayout={({ bounds }) => contentHeight.set(bounds.size.height)}>{props.children}</View>
      </Scroll>
      <If when={overflow() > 0}>
        {/* Scrolled down: the text dissolves under the card's header over the first 24 points instead of clipping. */}
        <View
          accessibilityElementsHidden
          class="absolute top-0 right-0 left-0 h-6 bg-linear-to-b from-card to-card/0"
          style={{
            pointerEvents: "none",
            opacity: offset.interpolate({ inputRange: [0, 24], outputRange: [0, 1], extrapolate: "clamp" }),
          }}
        />
        {/* More below: the text fades into the card at the box's foot, and the fade clears over the last 48 points. */}
        <View
          accessibilityElementsHidden
          testID="open-memo-fade"
          class="absolute right-0 bottom-0 left-0 h-12 bg-linear-to-t from-card to-card/0"
          style={{
            pointerEvents: "none",
            opacity: offset.interpolate({ inputRange: [Math.max(0, overflow() - 48), overflow()], outputRange: [1, 0] }),
          }}
        />
      </If>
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

/**
 * One memo, whole. `page` (phones) shows its time and audience above its text on a card; `inline` is the body of a
 * card opened in place in the desktop timeline, whose own header carries those, its text bounded in height.
 */
export function MemoDetail(props: { name: string; variant: "page" | "inline" }) {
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
  const inline = props.variant === "inline";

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
        <View class={inline ? "gap-4" : "gap-5"} style={fade.style}>
          <If when={!inline}>
            <View class="flex-row flex-wrap items-center gap-x-3 gap-y-1 px-2">
              <If when={!isOwn(m())}>
                <View class="flex-row items-center gap-1">
                  <Icon name="user-round" size={12} tone="muted" />
                  <Text class="text-sm font-medium text-foreground">{m().creator.replace(/^users\//, "")}</Text>
                </View>
              </If>
              <Text class="text-sm text-muted-foreground tabular-nums">{fullTime(m().displayTime ?? m().createTime)}</Text>
              <If when={server()}>
                <View class="flex-row items-center gap-1">
                  <Icon name={visibilityIcon[m().visibility] ?? "lock"} size={12} tone="muted" />
                  <Text class="text-sm text-muted-foreground">{visibilityLabel[m().visibility]}</Text>
                </View>
              </If>
              <If when={m().pinned}>
                <Badge icon="pin" label="Pinned" tone="primary" />
              </If>
              <If when={spaceByName(m().space)}>
                <Badge label={spaceLabel(spaceByName(m().space))} />
              </If>
              <If when={m().state === "ARCHIVED"}>
                <Badge icon="archive" label="Archived" />
              </If>
            </View>
          </If>
          <If
            when={editing()}
            else={
              <ModeFade>
                {inline ? (
                  <BoundedText>
                    <MemoContent memo={m().name} content={m().content} selectable readOnly={!isOwn(m())} />
                  </BoundedText>
                ) : (
                  <Card class="px-5 py-4">
                    <MemoContent memo={m().name} content={m().content} selectable readOnly={!isOwn(m())} />
                  </Card>
                )}
              </ModeFade>
            }
          >
            <ModeFade class={inline ? "" : "rounded-(--radius-card) border border-border bg-card p-3"}>
              <Composer
                memo={m()}
                variant="page"
                autoFocus
                maxHeight={inline ? Math.min(MAX_TEXT_HEIGHT, Math.round(windowSize().height * MAX_TEXT_SHARE)) : undefined}
                onDone={() => stopEditing()}
              />
            </ModeFade>
          </If>
          <If when={(m().attachments ?? []).length > 0}>
            <Attachments attachments={m().attachments ?? []} />
          </If>
          <If when={!inline && extraTags(m()).length > 0}>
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
