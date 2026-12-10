// The commands of a memo, defined once: the card's menu, its context menu, the open memo's actions and its keyboard
// shortcuts all run these, with the same labels, icons and shortcuts.

import { Clipboard, keymap } from "nsh";
import type { MenuButtonItem } from "nsh/base";
import type { MenuItem as DesktopMenuItem } from "nsh/desktop";
import type { Memo } from "../api/types";
import { closeMemo, editMemo, nav } from "../nav";
import { archiveMemo, deleteMemo, describe, restoreMemo, togglePinned, updateMemo } from "../store/memos";
import { confirm, glideNextLayout, haptics, type IconName, MenuItem, MenuSeparator, pointer, toast, toastError } from "../ui";
import { memoTitle } from "../lib/markdown";
import { isOwn } from "./MemoContent";

export interface MemoCommand {
  id: "pin" | "edit" | "copy" | "archive" | "restore" | "delete";
  label: string;
  icon: IconName;
  /** The SF Symbol of the iOS system menus (a memo's ⋯ and its held-finger menu, the page's header menu). */
  symbol: string;
  /** The keystroke, as `keymap.bind` takes it (while the memo is open on the desktop). */
  keystroke?: string;
  destructive?: boolean;
  run: () => void;
}

/** Leaves the memo's own page, or close it on the desktop, after it went away. */
function leave(memo: Memo) {
  if (pointer) closeMemo();
  else if (nav.routes().some((r) => r.name === "memo" && r.memo === memo.name)) nav.pop();
}

/** The commands that apply to `memo` now. */
export function memoCommands(memo: Memo): MemoCommand[] {
  const archived = memo.state === "ARCHIVED";
  const commands: MemoCommand[] = [];
  // Someone else's memo (a Space member's): reading it, not changing it.
  if (!isOwn(memo)) {
    return [
      {
        id: "copy",
        label: "Copy text",
        icon: "copy",
        symbol: "doc.on.doc",
        keystroke: "mod+shift+c",
        run: () => {
          haptics.impact("light");
      void Clipboard.writeText(memo.content).then(() => toast({ title: "Copied" }));
        },
      },
    ];
  }
  if (!archived) {
    commands.push({
      id: "pin",
      label: memo.pinned ? "Unpin" : "Pin",
      icon: memo.pinned ? "pin-off" : "pin",
      symbol: memo.pinned ? "pin.slash" : "pin",
      keystroke: "mod+shift+p",
      run: () => {
        haptics.impact("light");
        glideNextLayout();
        togglePinned(memo).catch((e) => toastError(memo.pinned ? "Couldn’t unpin the memo." : "Couldn’t pin the memo.", describe(e)));
      },
    });
    commands.push({ id: "edit", label: "Edit", icon: "pencil", symbol: "pencil", keystroke: "mod+e", run: () => editMemo(memo.name) });
  }
  commands.push({
    id: "copy",
    label: "Copy text",
    icon: "copy",
    symbol: "doc.on.doc",
    keystroke: "mod+shift+c",
    run: () => {
      haptics.impact("light");
      void Clipboard.writeText(memo.content).then(() => toast({ title: "Copied" }));
    },
  });
  if (archived) {
    commands.push({
      id: "restore",
      label: "Restore",
      icon: "archive-restore",
      symbol: "tray.and.arrow.up",
      run: () => {
        haptics.notify("success");
        glideNextLayout();
        leave(memo);
        restoreMemo(memo).then(
          () => toast({ title: "Memo restored" }),
          (e) => toastError("Couldn’t restore the memo.", describe(e)),
        );
      },
    });
  } else {
    commands.push({
      id: "archive",
      label: "Archive",
      icon: "archive",
      symbol: "archivebox",
      keystroke: "mod+shift+a",
      run: () => {
        haptics.notify("warning");
        glideNextLayout();
        leave(memo);
        archiveMemo(memo).then(
          () =>
            toast({
              title: "Memo archived",
              action: {
                label: "Undo",
                onPress: () => {
                  haptics.notify("success");
                  glideNextLayout();
                  // Back as it was, pinned too.
                  updateMemo(memo.name, { state: "NORMAL", pinned: memo.pinned }).catch((e) =>
                    toastError("Couldn’t restore the memo.", describe(e)),
                  );
                },
              },
            }),
          (e) => toastError("Couldn’t archive the memo.", describe(e)),
        );
      },
    });
  }
  commands.push({
    id: "delete",
    label: "Delete…",
    icon: "trash-2",
    symbol: "trash",
    keystroke: "mod+backspace",
    destructive: true,
    run: () => {
      void (async () => {
        const title = memoTitle(memo.content, 40);
        const ok = await confirm({
          title: title ? `Delete “${title}”?` : "Delete this memo?",
          description: "It is deleted everywhere, with its comments. This can’t be undone.",
          action: "Delete",
          destructive: true,
        });
        if (!ok) return;
        haptics.notify("warning");
        glideNextLayout();
        leave(memo);
        try {
          await deleteMemo(memo);
        } catch (e) {
          toastError("Couldn’t delete the memo.", describe(e));
        }
      })();
    },
  });
  return commands;
}

/** The memo's commands as menu items: the reversible ones, then the destructive ones after a separator. */
export function MemoMenuItems(props: { memo: Memo; shortcuts?: boolean }) {
  // Built again whenever the memo changes (pinned, archived) or the recycled card shows another memo: a menu built
  // once would offer "Pin" for a pinned memo, or act on the memo the cell showed before.
  return <>{() => menuItems(memoCommands(props.memo), props.shortcuts)}</>;
}

function menuItems(commands: MemoCommand[], shortcuts?: boolean) {
  const safe = commands.filter((c) => !c.destructive);
  const destructive = commands.filter((c) => c.destructive);
  const props = { shortcuts };
  return (
    <>
      {safe.map((c) => (
        <MenuItem
          label={c.label}
          icon={c.icon}
          shortcut={props.shortcuts && c.keystroke ? keymap.label(c.keystroke) : undefined}
          onSelect={c.run}
          testID={`memo-${c.id}`}
        />
      ))}
      {destructive.length > 0 ? <MenuSeparator /> : null}
      {destructive.map((c) => (
        <MenuItem
          label={c.label}
          icon={c.icon}
          destructive
          shortcut={props.shortcuts && c.keystroke ? keymap.label(c.keystroke) : undefined}
          onSelect={c.run}
          testID={`memo-${c.id}`}
        />
      ))}
    </>
  );
}

/** The memo's commands as a system menu's items (iOS's `UIMenu`: a memo's ⋯, its held-finger menu): the reversible
 * ones, then the destructive ones in a section of their own. */
export function systemMenuItems(memo: Memo): MenuButtonItem[] {
  const commands = memoCommands(memo);
  const item = (c: MemoCommand): MenuButtonItem => ({ id: c.id, label: c.label, icon: c.symbol, destructive: c.destructive });
  const destructive = commands.filter((c) => c.destructive);
  return [
    ...commands.filter((c) => !c.destructive).map(item),
    ...(destructive.length > 0 ? [{ id: "destructive", label: "", inline: true, items: destructive.map(item) }] : []),
  ];
}

/** Runs the command a system menu chose (`systemMenuItems`'s ids). */
export function runCommand(memo: Memo, id: string) {
  memoCommands(memo)
    .find((c) => c.id === id)
    ?.run();
}

/** The memo's commands as the iOS header's menu (`HeaderItem.menu`). */
export function headerMenuItems(memo: Memo): DesktopMenuItem[] {
  const commands = memoCommands(memo);
  const item = (c: MemoCommand): DesktopMenuItem => ({ label: c.label, symbol: c.symbol, destructive: c.destructive, onSelect: c.run });
  const destructive = commands.filter((c) => c.destructive);
  return [
    ...commands.filter((c) => !c.destructive).map(item),
    ...(destructive.length > 0 ? [{ label: "", inline: true, submenu: destructive.map(item) }] : []),
  ];
}
