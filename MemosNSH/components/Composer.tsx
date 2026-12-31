// Writing a memo: a growing Markdown editor, who can see it, and Save (⌘↩ / Ctrl+Enter). Inline on top of the desktop
// timeline, on its own page on phones, and where a memo is open on the desktop when editing.

import { batch, cleanup, effect, keyboardFrame, keymap, Scroll, signal, Storage, Text, untracked, View } from "nsh";
import type { Memo, MemoLocation, Visibility } from "../api/types";
import { CaptureError, currentPlace } from "../lib/capture";
import { areTagsLoaded, createMemo, describe, refreshTags, setAttachments, tags, updateMemo } from "../store/memos";
import { AttachButton, createUploads, fromFile, UploadTray } from "./Uploads";
import { account, accountKey } from "../store/session";
import { defaultVisibility } from "../store/settings";
import { takeComposeText } from "../nav";
import { Badge, Button, Chip, GlassBar, glideNextLayout, haptics, Icon, IconButton, PlaceChip, pointer, Select, type SelectOption, TextArea, type TextareaRef, toastError } from "../ui";
import { selectedSpace, spaceByName, spaceLabel, spaces } from "../store/spaces";
import { datePhraseBefore, formatFullDate, writeOutDate } from "../lib/datePhrases";
import { listEditAfterReturn } from "../lib/lists";
import { now } from "../store/clock";

/** The Space picker's value for a memo in none. */
const NO_SPACE = "none";
import { initialVisibility, visibilityIcon, visibilityLabel, visibilitySymbol } from "./visibility";

/** A new memo's draft, kept per account: one account's half-written thought never shows in another's composer. */
const draftKey = () => `draft.${untracked(accountKey) ?? "none"}`;

const visibilityDescriptions: Record<Visibility, string> = {
  PRIVATE: "Only you",
  SPACE: "The Space’s members",
  PROTECTED: "Everyone signed in here",
  PUBLIC: "Anyone with the link",
};

/** The audiences a memo can have: "Space members" only for a memo in a Space. */
function visibilityOptions(inSpace: boolean): SelectOption<Visibility>[] {
  const order: Visibility[] = inSpace ? ["PRIVATE", "SPACE", "PROTECTED", "PUBLIC"] : ["PRIVATE", "PROTECTED", "PUBLIC"];
  return order.map((v) => ({ value: v, label: visibilityLabel[v], icon: visibilityIcon[v], symbol: visibilitySymbol[v], description: visibilityDescriptions[v] }));
}

export interface ComposerProps {
  /** The memo being edited; a new memo without it. Read once: the composer edits a copy. */
  memo?: Memo;
  /** `inline`: a card on the timeline (desktop); `page`: fills its page (phones, and editing an open memo). */
  variant: "inline" | "page";
  autoFocus?: boolean;
  /** A number that changes each time the user asks to write (⌘N): the editor takes the focus. */
  focusRequest?: () => number;
  /** The editor grows with its text up to this height, then scrolls (an open memo in the desktop timeline). */
  maxHeight?: number;
  /** Saved or cancelled. */
  onDone?: (saved: Memo | null) => void;
  /** Phones: the sheet's title over the editor ("New memo"), with Cancel and Save beside it. */
  title?: string;
  /** A new memo's first text (a tag's page starts it with the tag), in place of the kept draft. */
  initialText?: string;
}

export function Composer(props: ComposerProps) {
  const editing = props.memo;
  const draft = signal(editing?.content ?? props.initialText ?? "");
  // A new memo goes into the Space the timeline shows; an edited one stays where it is.
  // On a phone a new memo's Space can be chosen in the sheet; the default is the one the timeline shows.
  const chosenSpace = signal<string | undefined>(editing ? editing.space : (untracked(selectedSpace) ?? undefined));
  const space = () => chosenSpace();
  const visibility = signal<Visibility>(editing?.visibility ?? initialVisibility(untracked(defaultVisibility), untracked(space)));
  /** Another Space chosen: the audience follows the rule a new memo there starts with (never more open than it). */
  const chooseSpace = (name: string | undefined) => {
    batch(() => {
      chosenSpace.set(name);
      visibility.set(initialVisibility(untracked(defaultVisibility), name));
    });
  };
  const saving = signal(false);
  const focused = signal(false);
  // Files go with memos on a server; the on-device library keeps text only.
  const uploads = createUploads(editing?.attachments ?? []);
  // Where the memo was written, when the user added it ("Current Location"), and whether the device is finding it.
  const place = signal<MemoLocation | undefined>(editing?.location);
  const locating = signal(false);
  const samePlace = (a?: MemoLocation, b?: MemoLocation) =>
    a?.latitude === b?.latitude && a?.longitude === b?.longitude && (a?.placeholder ?? "") === (b?.placeholder ?? "");
  const locate = async () => {
    if (untracked(locating)) return;
    glideNextLayout();
    locating.set(true);
    try {
      const found = await currentPlace();
      glideNextLayout();
      place.set(found);
    } catch (error) {
      if (error instanceof CaptureError) toastError(error.message, error.detail);
      else toastError("Couldn’t find where you are.", describe(error));
    } finally {
      locating.set(false);
    }
  };
  let input: TextareaRef | undefined;

  // Where the user is in the text; null until the editor says, which is the end of it.
  const selection = signal<{ start: number; end: number } | null>(null);
  /** The cursor, or null while text is selected. Within the text: the editor may tell of the cursor before the text. */
  const cursor = () => {
    const at = selection();
    if (!at) return draft().length;
    return at.start === at.end ? Math.min(at.end, draft().length) : null;
  };
  /** Another text in place of the draft, with the cursor at its end. */
  const replaceDraft = (text: string) => {
    batch(() => {
      draft.set(text);
      selection.set(null);
    });
  };
  /** The app's own edit of the text, leaving the cursor at `at` (the end without it). */
  const rewrite = (text: string, at = text.length) => {
    batch(() => {
      draft.set(text);
      selection.set({ start: at, end: at });
    });
    keepDraft(text);
    input?.setSelection(at, at);
  };

  // A new memo's text survives quitting the app.
  const draftStorage = draftKey();
  if (!editing && !props.initialText) {
    void Storage.getItem(draftStorage).then((saved) => {
      if (saved && !untracked(draft)) replaceDraft(saved);
    });
  }
  let draftTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingDraft: string | undefined;
  const writeDraft = (text: string) => {
    pendingDraft = undefined;
    if (text) void Storage.setItem(draftStorage, text);
    else void Storage.removeItem(draftStorage);
  };
  const keepDraft = (text: string) => {
    if (editing) return;
    clearTimeout(draftTimer);
    pendingDraft = text;
    draftTimer = setTimeout(() => writeDraft(text), 400);
  };
  // Closed before the write came due (Cancel right after typing): the text is kept all the same.
  cleanup(() => {
    clearTimeout(draftTimer);
    if (pendingDraft !== undefined) writeDraft(pendingDraft);
  });

  if (props.focusRequest) {
    let first = true;
    effect(() => {
      props.focusRequest?.();
      // A link's text (`memos://new?text=`) starts the memo, in place of what was there.
      const text = takeComposeText();
      if (text) untracked(() => replaceDraft(text));
      if (first) {
        first = false;
        return;
      }
      input?.focus();
    });
  }

  // The tag being typed at the end of the text (`#wo`): the user's tags it could become, most used first.
  const tagQuery = () => (cursor() === draft().length ? /(?:^|\s)#([\p{L}\p{N}_/-]*)$/u.exec(draft())?.[1] : undefined);
  const tagSuggestions = () => {
    const query = tagQuery();
    if (query === undefined) return [];
    const lower = query.toLowerCase();
    return tags()
      .map((t) => t.tag)
      .filter((tag) => tag.toLowerCase().startsWith(lower) && tag !== query)
      .slice(0, 6);
  };
  /** Completes the tag being typed, with a space after it to go on writing. */
  const completeTag = (tag: string) => {
    haptics.selection();
    input?.focus();
    rewrite(untracked(draft).replace(/#([\p{L}\p{N}_/-]*)$/u, `#${tag} `));
  };
  if (!untracked(areTagsLoaded)) void refreshTags();

  // A date said the way people say it just before the cursor ("tomorrow 8pm"): offered written out in full, so the memo
  // still says which day it meant when read next month. A tag being typed comes first.
  const datePhrase = () => {
    const at = cursor();
    return at === null || tagSuggestions().length > 0 ? null : datePhraseBefore(draft(), at, new Date(now()));
  };
  const writeOut = () => {
    const phrase = untracked(datePhrase);
    if (!phrase) return;
    haptics.selection();
    const written = writeOutDate(untracked(draft), phrase, untracked(cursor) ?? undefined);
    input?.focus();
    rewrite(written.text, written.cursor);
  };

  // Return in a list starts its next item, or ends the list from an empty one. The key comes before its edit, so what
  // follows the cursor then still follows it after, whatever the edit is (a correction can come with the return).
  let afterReturn: number | null = null;
  const keyPressed = (key: string) => {
    const at = untracked(selection);
    const length = untracked(draft).length;
    afterReturn = key === "Enter" ? length - Math.min(at?.end ?? length, length) : null;
  };
  const edited = (text: string) => {
    draft.set(text);
    keepDraft(text);
    if (afterReturn === null) return;
    const edit = listEditAfterReturn(text, text.length - afterReturn);
    afterReturn = null;
    // The marker goes in as typed, so it can be undone.
    if (edit?.kind === "continue") input?.insertText(edit.marker);
    else if (edit) rewrite(edit.text, edit.cursor);
  };

  // A memo of only files is a memo too.
  const empty = () => !draft().trim() && uploads.attachments().length === 0;
  const changed = () =>
    !editing ||
    draft().trim() !== editing.content.trim() ||
    visibility() !== editing.visibility ||
    uploads.changed() ||
    !samePlace(place(), editing.location);

  const save = async () => {
    if (saving() || empty() || !changed() || uploads.busy() || locating()) return;
    saving.set(true);
    try {
      let saved: Memo;
      if (editing) {
        // One write for what changed: the text, who can see it, or both.
        const patch: { content?: string; visibility?: Visibility; location?: MemoLocation } = {};
        if (draft().trim() !== editing.content.trim()) patch.content = draft().trim();
        if (visibility() !== editing.visibility) patch.visibility = visibility();
        // Removed, it goes from the memo: the field is sent with no place.
        if (!samePlace(place(), editing.location)) patch.location = place();
        saved = Object.keys(patch).length > 0 ? await updateMemo(editing.name, patch) : editing;
        if (uploads.changed()) {
          await setAttachments(editing.name, uploads.attachments());
          saved = { ...saved, attachments: uploads.attachments() };
          uploads.keep();
        }
      } else {
        // A draft write still waiting would bring the saved text back as a draft.
        clearTimeout(draftTimer);
        pendingDraft = undefined;
        saved = await createMemo(draft(), visibility(), { space: space(), attachments: uploads.attachments(), location: place(), beforeInsert: glideNextLayout });
        uploads.keep();
        clearTimeout(draftTimer);
        pendingDraft = undefined;
        replaceDraft("");
        place.set(undefined);
        void Storage.removeItem(draftStorage);
      }
      haptics.notify("success");
      props.onDone?.(saved);
    } catch (error) {
      toastError(editing ? "Couldn’t save your changes." : "Couldn’t save the memo.", describe(error));
    } finally {
      saving.set(false);
    }
  };

  // ⌘↩ saves and Escape cancels an edit, bound only while the editor has the focus, so another composer, a dialog
  // or an open memo keeps those keys the rest of the time.
  let unbindKeys: (() => void) | null = null;
  const takeKeys = () => {
    unbindKeys?.();
    unbindKeys = keymap.bind(
      {
        "mod+enter": () => void save(),
        ...(editing ? { escape: () => props.onDone?.(null) } : {}),
      },
      { when: "always" },
    );
  };
  const releaseKeys = () => {
    unbindKeys?.();
    unbindKeys = null;
  };
  cleanup(releaseKeys);

  const server = () => account()?.kind === "server";
  const inline = props.variant === "inline";
  const floatingBar = !pointer && props.variant === "page";
  /** In the floating bar the buttons are pills, concentric with the bar's own curve. */
  const pill = floatingBar ? "rounded-full" : undefined;
  /** A line starting with Markdown's `prefix` (a heading, a quote, a checklist item): on the next line, unless the
   * memo is still empty or already on a new line. */
  const startLine = (prefix: string) => {
    haptics.selection();
    input?.focus();
    input?.insertText(draft() && !draft().endsWith("\n") ? `\n${prefix}` : prefix);
  };
  const addTask = () => startLine("- [ ] ");
  const words = () => {
    const text = draft().trim();
    return text ? text.split(/\s+/).length : 0;
  };
  /** Who can see it, where it goes, and Save. */
  const controls = () => (
    <>
      <If when={floatingBar && !server()}>
        {/* The quiet leading line on device (a server's composer has its attach and audience there): where it is
            kept, or how much is written; `flex-1` after it absorbs the width, so nothing jumps. */}
        <If
          when={words() > 0}
          else={
            <View class="flex-row items-center gap-1.5 pl-3">
              <Icon name="smartphone" size={13} tone="faint" />
              <Text class="text-xs font-medium text-muted-foreground">On this device</Text>
            </View>
          }
        >
          <Text class="pl-3 text-xs font-medium text-muted-foreground tabular-nums">{`${words()} ${words() === 1 ? "word" : "words"}`}</Text>
        </If>
      </If>
      <If when={server()}>
        <AttachButton uploads={uploads} onLocate={() => void locate()} />
      </If>
      <If when={server() && floatingBar}>
        {/* Attaching apart from the writing aids after it. */}
        <View accessibilityElementsHidden class="mx-1 h-5 w-px bg-foreground/15" />
      </If>
      <If when={server() && !floatingBar}>
        <Select
          label="Who can see it"
          variant="ghost"
          value={visibility()}
          options={visibilityOptions(!!space())}
          onChange={(v) => visibility.set(v)}
          placement={floatingBar ? "top" : "bottom"}
          testID="composer-visibility"
        />
      </If>
      <If when={space() && !floatingBar}>
        {/* Where the memo goes: the Space the timeline shows. */}
        {/* Where it goes, said quietly (not a pill beside the audience menu, which would read as a second control),
            set apart from that menu by a hairline. */}
        <View accessibilityElementsHidden class={`h-3.5 w-px bg-border/70 ${pointer ? "ml-0.5 mr-2" : ""}`} />
        {/* Its emoji a step smaller, level with the words (as on cards). */}
        <View accessibilityLabel={`In ${spaceLabel(spaceByName(space()))}`} class="shrink flex-row items-center gap-1">
          <Text class={`text-muted-foreground ${pointer ? "text-[13px]" : "text-xs"}`}>in</Text>
          <If when={spaceByName(space())?.icon?.emoji}>
            <Text accessibilityElementsHidden class={`leading-none ${pointer ? "text-[12px]" : "text-[11px]"}`}>{spaceByName(space())!.icon!.emoji}</Text>
          </If>
          <Text class={`shrink truncate text-muted-foreground ${pointer ? "text-[13px]" : "text-xs"}`}>{spaceByName(space())?.title ?? ""}</Text>
        </View>
      </If>
      <If when={floatingBar}>
        {/* Writing aids a phone's keyboard lacks: a checklist item on a line of its own, and a tag's hash. */}
        <IconButton icon="list-todo" label="Add a checklist item" tone="default" onPress={addTask} testID="composer-task" />
        <IconButton icon="heading" label="Add a heading" tone="default" onPress={() => startLine("## ")} testID="composer-heading" />
        <IconButton icon="list" label="Add a list item" tone="default" onPress={() => startLine("- ")} testID="composer-list" />
        <IconButton icon="hash" label="Add a tag" tone="default" onPress={() => input?.insertText("#")} testID="composer-tag" />
      </If>
      <If when={!floatingBar}>
        <View class="flex-1" />
      </If>
      {/* The shortcut shows once there is something to save, beside Save, rather than at rest. */}
      <If when={pointer}>
        {/* The shortcut for Save, quietly, as a menu writes it. */}
        <View class={`pr-1 transition-opacity duration-180 ease-out motion-reduce:transition-none ${!empty() && changed() ? "opacity-100" : "opacity-0"}`}>
          <Text class="text-xs text-faint">{keymap.label("mod+enter")}</Text>
        </View>
      </If>
      {/* On phones the sheet's header holds Cancel. */}
      <If when={editing && !floatingBar}>
        <Button label="Cancel" variant="ghost" size={pointer ? "md" : "sm"} class={pill} onPress={() => props.onDone?.(null)} />
      </If>
      <If when={!floatingBar}>
      <Button
        label="Save"
        variant="primary"
        size={pointer ? "md" : "sm"}
        icon={editing ? "check" : pointer ? undefined : "arrow-up"}
        loading={saving()}
        disabled={empty() || !changed() || uploads.busy()}
        class={pill}
        onPress={() => void save()}
        testID="composer-save"
      />
      </If>
    </>
  );

  /** Phones: the sheet's head, as iOS 26 sheets: a glass ✕ at the leading edge, the title (and where the memo goes)
   * in the middle, and Save as a prominent ✓ at the trailing edge. */
  const sheetHeader = () => (
    <View class="gap-2">
      {/* One 44-point row: ✕, the title, ✓, on one center line. */}
      <View class="min-h-11 flex-row items-center gap-2">
        <View class="w-12 items-start">
          <IconButton icon="x" label="Cancel" variant="glass" shape="round" onPress={() => props.onDone?.(null)} testID="sheet-cancel" />
        </View>
        <Text role="header" class="flex-1 text-center text-[17px] font-semibold text-foreground">{props.title ?? ""}</Text>
        <View class="w-12 items-end">
          <IconButton
            icon="check"
            label="Save"
            variant="glassProminent"
            shape="round"
            loading={saving()}
            disabled={empty() || !changed() || uploads.busy()}
            onPress={() => void save()}
            testID="composer-save"
          />
        </View>
      </View>
      {/* Who can see it and where it goes, as pull-downs under the head: their menus drop from there, clear of the
          tools above the keyboard. */}
      <If when={server()}>
        {/* On the writing's left edge, so the sheet keeps one strong margin. */}
        <View class={`flex-row items-center pb-1.5 ${editing ? "gap-3" : "gap-2"}`}>
          <Select
            label="Who can see it"
            variant="ghost"
            size="sm"
            value={visibility()}
            options={visibilityOptions(!!space())}
            onChange={(v) => visibility.set(v)}
            testID="composer-visibility"
          />
          <If when={!editing && spaces().length > 0}>
            <Select
              label="Space"
              variant="ghost"
              size="sm"
              value={space() ?? NO_SPACE}
              options={[
                // Labels only: a Space's emoji is its mark, and a symbol beside it would be a second one.
                { value: NO_SPACE, label: "No Space", icon: "layers" },
                ...spaces().map((sp) => ({ value: sp.name, label: spaceLabel(sp) })),
              ]}
              onChange={(v) => chooseSpace(v === NO_SPACE ? undefined : v)}
              testID="composer-space"
            />
          </If>
          {/* An edited memo stays in its Space: said plainly beside its audience, not as a control. */}
          <If when={editing && space()}>
            <View class="flex-row items-center gap-1">
              <Text class="text-sm text-muted-foreground">in</Text>
              <If when={spaceByName(space())?.icon?.emoji}>
                <Text accessibilityElementsHidden class="text-xs leading-none">{spaceByName(space())!.icon!.emoji}</Text>
              </If>
              <Text class="text-sm text-muted-foreground">{spaceByName(space())?.title ?? ""}</Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );

  // Files dragged over the composer: its edge says it takes them.
  const dragging = signal(false);
  const drop = (e: { files: { file: File | null; name: string; status: string }[] }) => {
    dragging.set(false);
    const read = e.files.flatMap((f) => (f.file ? [fromFile(f.file)] : []));
    const unread = e.files.filter((f) => !f.file || f.status === "tooLarge");
    if (unread.length > 0) toastError(`${unread.map((f) => f.name).join(", ")} ${unread.length === 1 ? "is" : "are"} too large to attach.`);
    if (read.length > 0) uploads.add(read);
  };

  return (
    <View
      onFileDragEnter={server() ? () => dragging.set(true) : undefined}
      onFileDragLeave={() => dragging.set(false)}
      onFileDrop={server() ? drop : undefined}
      class={`gap-2 ${inline ? `rounded-(--radius-card) border px-4 pt-3 pb-2.5 transition duration-120 ease-out motion-reduce:transition-none ${dragging() ? "border-primary bg-primary-wash" : focused() ? "border-ring/75 bg-card shadow-xs shadow-shadow/40 outline-3 outline-ring/15" : !empty() ? "border-ring/50 bg-card shadow-xs shadow-shadow/40" : "border-card-border bg-card shadow-xs shadow-shadow/40"}` : "flex-1"}`}
      style={inline ? { borderCurve: "continuous" } : undefined}
    >
      <If when={floatingBar}>
        <View class="pb-1">{sheetHeader()}</View>
      </If>
      <TextArea
        ref={(node) => (input = node)}
        value={draft()}
        onChange={edited}
        onKeyPress={keyPressed}
        onSelectionChange={(at) => selection.set(at)}
        onFocus={() => {
          focused.set(true);
          takeKeys();
        }}
        onBlur={() => {
          focused.set(false);
          releaseKeys();
        }}
        autoFocus={props.autoFocus}
        placeholder={editing ? "" : "Any thoughts…"}
        label={editing ? "Memo text" : "New memo"}
        testID="composer-input"
        textSize={floatingBar ? "reading" : undefined}
        maxHeight={props.maxHeight}
        // A pasted picture (a screenshot) becomes a file of the memo; pasted text goes in as text.
        onPaste={(e) => {
          if (server() && e.files.length > 0) uploads.add(e.files.map((f) => fromFile(new File([f.data as BlobPart], f.name, { type: f.type }))));
        }}
        // Inline at rest it is a line or two; it opens up once focused or holding a draft.
        // The card's 16-point inset holds the text itself: the editor's own 4 points are pulled back out.
        class={inline ? `-mx-1 ${focused() || !empty() ? "min-h-9" : "min-h-7"} max-h-80` : props.maxHeight ? "min-h-24" : `flex-1 min-h-40 ${floatingBar ? "-mx-1" : ""}`}
      />
      <If when={place() || locating()}>
        <View class="flex-row pt-1.5">
          <PlaceChip
            name={locating() ? "Finding where you are…" : (place()?.placeholder ?? "")}
            busy={locating()}
            onRemove={
              locating()
                ? undefined
                : () => {
                    glideNextLayout();
                    place.set(undefined);
                  }
            }
            testID="composer-place"
          />
        </View>
      </If>
      <UploadTray uploads={uploads} />
      <If when={tagSuggestions().length > 0}>
        {/* The tags the one being typed could be, a tap from completing it. */}
        <Scroll horizontal scrollbar={false} class="grow-0" contentClass="flex-row items-center gap-1.5 py-1" keyboardShouldPersistTaps="always">
          <Each of={tagSuggestions()} key={(t) => t}>
            {(tag) => <Chip label={`#${tag()}`} size={floatingBar ? "md" : "sm"} onPress={() => completeTag(tag())} testID={`tag-suggestion-${tag()}`} />}
          </Each>
        </Scroll>
      </If>
      <If when={datePhrase()}>
        {(phrase) => {
          const written = () => formatFullDate(phrase().date, phrase().includesTime);
          return (
            <View class="flex-row items-center py-0.5">
              <Button
                label={written()}
                icon="calendar"
                variant="tinted"
                size="sm"
                accessibilityLabel={`Write out as ${written()}`}
                onPress={writeOut}
                testID="date-suggestion"
              />
            </View>
          );
        }}
      </If>
      {/* Phones: the composer's controls float over the page in Liquid Glass, above the keyboard. */}
      {floatingBar ? (
        // The tools hug each other in one capsule; putting the keyboard away is a button of its own at the far edge.
        <View class="mb-2 flex-row items-center gap-2">
          <GlassBar shape="capsule">{controls()}</GlassBar>
          <View class="flex-1" />
          <If when={keyboardFrame().height > 0}>
            <IconButton icon="keyboard-down" label="Hide keyboard" variant="glass" shape="round" tone="default" onPress={() => input?.blur()} testID="composer-hide-keyboard" />
          </If>
        </View>
      ) : (
        // The paperclip's glyph lines up with the text above it, not its button's edge.
        // An input above, its controls below a hairline: the capture box reads as a form, not as another memo.
        <View class={pointer ? "border-t border-card-border pt-2" : ""}>
          {/* The hairline spans the card's text width; the controls under it pull the paperclip's glyph onto the text's edge. */}
          <View class={`flex-row items-center ${pointer ? "-ml-2 gap-1" : "gap-2"}`}>{controls()}</View>
        </View>
      )}
    </View>
  );
}
