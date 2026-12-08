// Writing a memo: a growing Markdown editor, who can see it, and Save (⌘↩ / Ctrl+Enter). Inline on top of the desktop
// timeline, on its own page on phones, and where a memo is open on the desktop when editing.

import { cleanup, effect, type InputRef, keymap, signal, Storage, Text, untracked, View } from "nsh";
import type { Memo, Visibility } from "../api/types";
import { createMemo, describe, updateMemo } from "../store/memos";
import { account, accountKey } from "../store/session";
import { defaultVisibility } from "../store/settings";
import { Badge, Button, GlassBar, glideNextLayout, pointer, Select, type SelectOption, TextArea, toastError } from "../ui";
import { selectedSpace, spaceByName, spaceLabel } from "../store/spaces";
import { initialVisibility, visibilityIcon, visibilityLabel } from "./visibility";

/** A new memo's draft, kept per account: one account's half-written thought never shows in another's composer. */
const draftKey = () => `draft.${untracked(accountKey) ?? "none"}`;

const visibilityDescriptions: Record<Visibility, string> = {
  PRIVATE: "Only you",
  SPACE: "The Space’s members",
  PROTECTED: "Everyone signed in to this server",
  PUBLIC: "Anyone with the link",
};

/** The audiences a memo can have: "Space members" only for a memo in a Space. */
function visibilityOptions(inSpace: boolean): SelectOption<Visibility>[] {
  const order: Visibility[] = inSpace ? ["PRIVATE", "SPACE", "PROTECTED", "PUBLIC"] : ["PRIVATE", "PROTECTED", "PUBLIC"];
  return order.map((v) => ({ value: v, label: visibilityLabel[v], icon: visibilityIcon[v], description: visibilityDescriptions[v] }));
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
}

export function Composer(props: ComposerProps) {
  const editing = props.memo;
  const draft = signal(editing?.content ?? "");
  // A new memo goes into the Space the timeline shows; an edited one stays where it is.
  const space = editing ? editing.space : (untracked(selectedSpace) ?? undefined);
  const visibility = signal<Visibility>(editing?.visibility ?? initialVisibility(untracked(defaultVisibility), space));
  const saving = signal(false);
  const focused = signal(false);
  let input: InputRef | undefined;

  // A new memo's text survives quitting the app.
  const draftStorage = draftKey();
  if (!editing) {
    void Storage.getItem(draftStorage).then((saved) => {
      if (saved && !untracked(draft)) draft.set(saved);
    });
  }
  let draftTimer: ReturnType<typeof setTimeout> | undefined;
  const keepDraft = (text: string) => {
    if (editing) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      if (text) void Storage.setItem(draftStorage, text);
      else void Storage.removeItem(draftStorage);
    }, 400);
  };

  if (props.focusRequest) {
    let first = true;
    effect(() => {
      props.focusRequest?.();
      if (first) {
        first = false;
        return;
      }
      input?.focus();
    });
  }

  const empty = () => !draft().trim();
  const changed = () => !editing || draft().trim() !== editing.content.trim() || visibility() !== editing.visibility;

  const save = async () => {
    if (saving() || empty() || !changed()) return;
    saving.set(true);
    try {
      let saved: Memo;
      if (editing) {
        // One write for what changed: the text, who can see it, or both.
        const patch: { content?: string; visibility?: Visibility } = {};
        if (draft().trim() !== editing.content.trim()) patch.content = draft().trim();
        if (visibility() !== editing.visibility) patch.visibility = visibility();
        saved = await updateMemo(editing.name, patch);
      } else {
        // A draft write still waiting would bring the saved text back as a draft.
        clearTimeout(draftTimer);
        saved = await createMemo(draft(), visibility(), space, glideNextLayout);
        clearTimeout(draftTimer);
        draft.set("");
        void Storage.removeItem(draftStorage);
      }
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
  /** Who can see it, where it goes, and Save. */
  const controls = () => (
    <>
      <If when={server()}>
        <Select
          label="Who can see it"
          variant="ghost"
          value={visibility()}
          options={visibilityOptions(!!space)}
          onChange={(v) => visibility.set(v)}
          testID="composer-visibility"
        />
      </If>
      <If when={space}>
        {/* Where the memo goes: the Space the timeline shows. */}
        <View accessibilityLabel={`In ${spaceLabel(spaceByName(space))}`} class="shrink">
          {/* A Space's emoji is its icon; without one, the people glyph. */}
          <Badge icon={spaceByName(space)?.icon?.emoji ? undefined : "users-round"} label={spaceLabel(spaceByName(space))} />
        </View>
      </If>
      <View class="flex-1" />
      <If when={pointer}>
        <Text class="text-xs text-faint">{keymap.label("mod+enter")}</Text>
      </If>
      <If when={editing}>
        <Button label="Cancel" variant="ghost" size={pointer ? "md" : "sm"} onPress={() => props.onDone?.(null)} />
      </If>
      <Button
        label="Save"
        variant="primary"
        size={pointer ? "md" : "sm"}
        icon={editing ? "check" : "arrow-up"}
        loading={saving()}
        disabled={empty() || !changed()}
        onPress={() => void save()}
        testID="composer-save"
      />
    </>
  );

  return (
    <View
      class={`gap-2 ${inline ? `rounded-(--radius-card) border bg-card p-3 transition-colors duration-120 ease-out motion-reduce:transition-none ${focused() ? "border-ring" : "border-border"}` : "flex-1"}`}
    >
      <TextArea
        ref={(node) => (input = node)}
        value={draft()}
        onChange={(value) => {
          draft.set(value);
          keepDraft(value);
        }}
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
        maxHeight={props.maxHeight}
        class={inline ? "min-h-16 max-h-80" : props.maxHeight ? "min-h-24" : "flex-1 min-h-40"}
      />
      {/* Phones: the composer's controls float over the page in Liquid Glass, above the keyboard. */}
      {floatingBar ? <GlassBar class="mb-2 pr-1.5">{controls()}</GlassBar> : <View class="flex-row items-center gap-2">{controls()}</View>}
    </View>
  );
}
