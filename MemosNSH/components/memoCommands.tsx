// The commands of a memo, defined once: the card's menu, its context menu, the open memo's actions and its keyboard
// shortcuts all run these, with the same labels, icons and shortcuts.

import { Clipboard, keymap, type ViewRef } from "nsh";
import { Share } from "nsh-extra";
import type { MenuButtonItem } from "nsh/base";
import type { MenuItem as DesktopMenuItem } from "nsh/desktop";
import type { Memo } from "../api/types";
import { closeMemo, editMemo, nav } from "../nav";
import { archiveMemo, deleteMemo, describe, moveMemo, restoreMemo, togglePinned, updateMemo } from "../store/memos";
import { account, backend } from "../store/session";
import { spaceLabel, spaces } from "../store/spaces";
import { pickLinkFor } from "./MemoLinks";
import { confirm, glideNextLayout, haptics, type IconName, MenuItem, MenuLabel, MenuSeparator, pointer, toast, toastError } from "../ui";
import { memoTitle } from "../lib/markdown";
import { isOwn } from "./MemoContent";

export interface MemoCommand {
  id: "pin" | "edit" | "copy" | "archive" | "restore" | "delete" | "move" | "share" | "shareLink" | "copyLink" | "link";
  label: string;
  icon: IconName;
  /** The SF Symbol of the iOS system menus (a memo's ⋯ and its held-finger menu, the page's header menu). */
  symbol: string;
  /** The keystroke, as `keymap.bind` takes it (while the memo is open on the desktop). */
  keystroke?: string;
  destructive?: boolean;
  /** A choice among these, in a submenu (Move to: the Spaces). */
  choices?: { id: string; label: string; checked: boolean; run: () => void }[];
  run: () => void;
}

/** Leaves the memo's own page, or close it on the desktop, after it went away. */
function leave(memo: Memo) {
  if (pointer) closeMemo();
  else if (nav.routes().some((r) => r.name === "memo" && r.memo === memo.name)) nav.pop();
}

/** The memo's address on the web, for a server's memo. */
function webLink(memo: Memo): string | null {
  const a = account();
  return a?.kind === "server" ? `${a.session.server}/${memo.name}` : null;
}

/** Hands the memo to the system's share sheet (Messages, Mail, AirDrop, …): its web address with its title and a
 * preview on a server, its text on the device, which has no address (as the SwiftUI app's Share button). Where there
 * is no share sheet, the same thing goes to the clipboard instead. `anchor` is the button the sheet points at where it
 * is a popover (iPad, Mac). */
export async function shareMemo(memo: Memo, anchor?: ViewRef): Promise<void> {
  haptics.impact("light");
  const url = webLink(memo);
  const title = memoTitle(memo.content, 80) || undefined;
  const preview = memoTitle(memo.content, 140);
  const content = url ? { title, text: preview || undefined, url, anchor } : { title, text: memo.content, anchor };
  try {
    await Share.show(content);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" && code !== "ERR_ACCESS_DENIED") {
      toastError("Couldn’t share the memo.", describe(error));
      return;
    }
    await Clipboard.writeText(url ?? memo.content);
    toast({ title: url ? "Link copied" : "Copied", description: "Sharing isn’t available here." });
  }
}

/** Share…: the system's share sheet, for a memo with something to share. */
function shareCommand(memo: Memo): MemoCommand[] {
  if (!webLink(memo) && !memo.content.trim()) return [];
  return [{ id: "share", label: "Share…", icon: "share", symbol: "square.and.arrow.up", run: () => void shareMemo(memo) }];
}

/** Copy link (the memo on the web) and Create share link (anyone with it can read the memo), for a server's memo. */
function linkCommands(memo: Memo, own: boolean): MemoCommand[] {
  const url = webLink(memo);
  if (!url) return [];
  const commands: MemoCommand[] = [
    {
      id: "copyLink",
      label: "Copy link",
      icon: "link",
      symbol: "link",
      run: () => {
        haptics.impact("light");
        void Clipboard.writeText(url).then(() => toast({ title: "Link copied" }));
      },
    },
  ];
  if (own) {
    commands.push({
      id: "shareLink",
      label: "Create share link",
      icon: "globe",
      symbol: "globe",
      run: () => {
        void (async () => {
          try {
            const link = await backend()!.createShareLink(memo.name);
            await Clipboard.writeText(link);
            haptics.notify("success");
            toast({ title: "Share link copied", description: "Anyone with the link can read this memo." });
          } catch (e) {
            toastError("Couldn’t create a share link.", describe(e));
          }
        })();
      },
    });
  }
  return commands;
}

/** Move to: no Space, or one of the user's Spaces, the memo's own checked. */
function moveCommand(memo: Memo): MemoCommand | null {
  if (spaces().length === 0) return null;
  const move = (space: string | null) => {
    if ((memo.space ?? null) === space) return;
    haptics.impact("light");
    glideNextLayout();
    moveMemo(memo, space).then(
      (moved) => toast({ title: space ? `Moved to ${spaceLabel(spaces().find((s) => s.name === space))}` : "Moved out of its Space", description: moved.visibility === "SPACE" ? "Its members can read it." : undefined }),
      (e) => toastError("Couldn’t move the memo.", describe(e)),
    );
  };
  return {
    id: "move",
    label: "Move to",
    icon: "layers",
    symbol: "square.stack",
    choices: [
      { id: "move:none", label: "No Space", checked: !memo.space, run: () => move(null) },
      ...spaces().map((space) => ({ id: `move:${space.name}`, label: spaceLabel(space), checked: memo.space === space.name, run: () => move(space.name) })),
    ],
    run: () => undefined,
  };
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
      ...shareCommand(memo),
      ...linkCommands(memo, false),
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
  const server = account()?.kind === "server";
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
  commands.push(...shareCommand(memo));
  if (server) {
    commands.push(...linkCommands(memo, true));
    if (!archived && !memo.parent) {
      commands.push({ id: "link", label: "Link a memo…", icon: "link", symbol: "link.badge.plus", run: () => pickLinkFor(memo.name) });
      const move = moveCommand(memo);
      if (move) commands.push(move);
    }
  }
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
      {safe.map((c, i) =>
        c.choices ? (
          <>
            <MenuSeparator />
            <MenuLabel label={c.label} />
            {c.choices.map((choice) => (
              <MenuItem label={choice.label} checked={choice.checked} onSelect={choice.run} testID={`memo-${choice.id}`} />
            ))}
            {i < safe.length - 1 ? <MenuSeparator /> : null}
          </>
        ) : (
        <MenuItem
          label={c.label}
          icon={c.icon}
          shortcut={props.shortcuts && c.keystroke ? keymap.label(c.keystroke) : undefined}
          onSelect={c.run}
          testID={`memo-${c.id}`}
        />
        ),
      )}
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
  const item = (c: MemoCommand): MenuButtonItem =>
    c.choices
      ? { id: c.id, label: c.label, icon: c.symbol, singleSelection: true, items: c.choices.map((ch) => ({ id: ch.id, label: ch.label, checked: ch.checked })) }
      : { id: c.id, label: c.label, icon: c.symbol, destructive: c.destructive };
  const destructive = commands.filter((c) => c.destructive);
  return [
    ...commands.filter((c) => !c.destructive).map(item),
    ...(destructive.length > 0 ? [{ id: "destructive", label: "", inline: true, items: destructive.map(item) }] : []),
  ];
}

/** Runs the command a system menu chose (`systemMenuItems`'s ids). */
export function runCommand(memo: Memo, id: string) {
  for (const c of memoCommands(memo)) {
    if (c.id === id) return c.run();
    const choice = c.choices?.find((ch) => ch.id === id);
    if (choice) return choice.run();
  }
}

/** The memo's commands as the iOS header's menu (`HeaderItem.menu`). */
export function headerMenuItems(memo: Memo): DesktopMenuItem[] {
  const commands = memoCommands(memo);
  const item = (c: MemoCommand): DesktopMenuItem =>
    c.choices
      ? { label: c.label, symbol: c.symbol, submenu: c.choices.map((ch) => ({ label: ch.label, checked: ch.checked, onSelect: ch.run })) }
      : { label: c.label, symbol: c.symbol, destructive: c.destructive, onSelect: c.run };
  const destructive = commands.filter((c) => c.destructive);
  return [
    ...commands.filter((c) => !c.destructive).map(item),
    ...(destructive.length > 0 ? [{ label: "", inline: true, submenu: destructive.map(item) }] : []),
  ];
}
