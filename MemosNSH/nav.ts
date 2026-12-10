// Where the user is, and the app's ways to go somewhere. Pages call these intents (`openMemo`, `openTag`, ...) and
// never branch on the platform themselves: on phones they push pages onto the stack, on the desktops they change the
// sidebar's destination, and a memo opens on a page sliding in over the timeline.

import { batch, signal, untracked, windowSize } from "nsh";
import { createNavStack } from "nsh/base";
import { glideNextLayout, pointer } from "./ui";

/** A timeline the user can be looking at, or the settings. */
export type Destination =
  | { kind: "home" }
  | { kind: "archive" }
  | { kind: "tag"; tag: string }
  | { kind: "search" }
  | { kind: "settings" }
  | { kind: "gallery" }
  | { kind: "inbox" }
  | { kind: "library" }
  | { kind: "attachments" }
  /** The memos written on a local day (`YYYY-MM-DD`), from the Library's heatmap. */
  | { kind: "day"; day: string }
  /** One memo on a page of its own (a `memos://memo/…` link, which may name a memo no timeline shows). */
  | { kind: "memo"; memo: string }
  /** A saved view's memos (`users/{user}/views/{view}`). */
  | { kind: "view"; view: string };

/** A page of the phone's stack. */
export type Route =
  | { name: "home" }
  | { name: "archive" }
  | { name: "tag"; tag: string }
  | { name: "tags" }
  | { name: "search"; query?: string }
  | { name: "memo"; memo: string }
  | { name: "compose"; edit?: string }
  | { name: "settings" }
  | { name: "gallery" }
  | { name: "inbox" }
  | { name: "library" }
  | { name: "attachments" }
  | { name: "day"; day: string }
  | { name: "view"; view: string }
  | { name: "tokens" };

/** The phone's navigation stack. */
export const nav = createNavStack<Route>([{ name: "home" }]);

const destinationSignal = signal<Destination>({ kind: "home" });
const opened = signal<string | null>(null);
const editing = signal<string | null>(null);
const composeRequests = signal(0);
/** The phone's compose sheet: a new memo (`{}`), a memo being edited (`{ edit }`), or closed (`null`). */
const composing = signal<{ edit?: string; text?: string } | null>(null);
const searchRequests = signal(0);
const searchText = signal("");

/** The desktop sidebar's current destination (tracked). */
export const destination = () => destinationSignal();
/** The memo open in place on the desktop, or null (tracked). */
export const openedMemo = () => opened();
/** The open memo being edited on the desktop, or null (tracked). */
export const editingMemo = () => editing();
/** Leaves edit mode of the open memo. */
export function stopEditing() {
  if (pointer && untracked(editing)) glideNextLayout();
  editing.set(null);
}
/** What the phone's compose sheet holds, or null while it is closed (tracked). */
export const composeSheet = () => composing();
/** Closes the phone's compose sheet. */
export const closeComposeSheet = () => composing.set(null);
/** Bumped each time the user asks to write a new memo on the desktop (⌘N): the inline composer focuses (tracked). */
export const composeRequest = () => composeRequests();
/** Bumped each time the user asks to search on the desktop (⌘F) (tracked). */
export const searchRequest = () => searchRequests();
/** The desktop search's text (tracked). */
export const searchQuery = () => searchText();
export const setSearchQuery = (text: string) => searchText.set(text);

function sameDestination(a: Destination, b: Destination): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "tag") return a.tag === (b as { tag: string }).tag;
  if (a.kind === "memo") return a.memo === (b as { memo: string }).memo;
  if (a.kind === "day") return a.day === (b as { day: string }).day;
  if (a.kind === "view") return a.view === (b as { view: string }).view;
  return true;
}

/** Where the desktop's memo page goes back to. */
let beforeMemoPage: Destination = { kind: "home" };

/** Shows a destination of the sidebar (desktop) or pushes its page (phone). */
export function go(to: Destination) {
  if (pointer) {
    if (sameDestination(untracked(destination), to)) return;
    batch(() => {
      destinationSignal.set(to);
      opened.set(null);
      editing.set(null);
    });
    return;
  }
  switch (to.kind) {
    case "home":
      nav.popToRoot();
      return;
    case "tag":
      nav.push({ name: "tag", tag: to.tag });
      return;
    case "archive":
    case "settings":
    case "gallery":
    case "inbox":
    case "library":
    case "attachments":
      nav.push({ name: to.kind });
      return;
    case "day":
      nav.push({ name: "day", day: to.day });
      return;
    case "view":
      nav.push({ name: "view", view: to.view });
      return;
    case "search":
      nav.push({ name: "search" });
      return;
    case "memo":
      nav.push({ name: "memo", memo: to.memo });
      return;
    default:
      return;
  }
}

/** Shows a memo wherever the user is (a link): on a page of its own on the desktop, pushed on phones. */
export function showMemo(name: string) {
  if (!pointer) {
    nav.push({ name: "memo", memo: name });
    return;
  }
  const here = untracked(destination);
  if (here.kind === "memo" && here.memo === name) return;
  if (here.kind !== "memo") beforeMemoPage = here;
  go({ kind: "memo", memo: name });
}

/** Leaves the desktop's memo page for where the user was. */
export function leaveMemoPage() {
  if (untracked(destination).kind === "memo") go(beforeMemoPage);
}

/** A box in the window's coordinates. */
export type Frame = { x: number; y: number; width: number; height: number };

/** Plays the open memo's page leaving, then calls `finishClosingMemo`; set while the page shows. */
let dismissOpenMemo: (() => void) | null = null;
/** How the open memo's page leaves (Esc, Back): through `dismiss`. Returns the unregistration. */
export function setMemoDismiss(dismiss: () => void): () => void {
  dismissOpenMemo = dismiss;
  return () => {
    if (dismissOpenMemo === dismiss) dismissOpenMemo = null;
  };
}

/** Opens a memo: on a page sliding in over the timeline (desktop), or on its page (phone). */
export function openMemo(name: string) {
  if (pointer) {
    batch(() => {
      if (untracked(editingMemo) !== name) editing.set(null);
      opened.set(name);
    });
  } else nav.push({ name: "memo", memo: name });
}

/** Closes the open memo (desktop): its page closes over the timeline, or the memo page goes back. */
export function closeMemo() {
  if (pointer && untracked(destination).kind === "memo") {
    leaveMemoPage();
    return;
  }
  if (pointer && untracked(opened) && dismissOpenMemo) {
    dismissOpenMemo();
    return;
  }
  finishClosingMemo();
}

/** Drops the open memo at once: its page has left. */
export function finishClosingMemo() {
  batch(() => {
    opened.set(null);
    editing.set(null);
  });
}

/** Shows the memos of a tag. */
export const openTag = (tag: string) => go({ kind: "tag", tag });

/** Text a link asked the desktop's inline composer to start with (`memos://new?text=`), taken by the composer. */
const composeText = signal<string | null>(null);
/** Takes the text a link asked a new memo to start with, once. */
export function takeComposeText(): string | null {
  const text = untracked(composeText);
  if (text !== null) composeText.set(null);
  return text;
}

/** Starts a new memo: the inline composer (desktop) or the compose sheet (phone), with `text` to start from (a tag's
 * page starts it with the tag; a `memos://new?text=` link with its text). */
export function compose(text?: string) {
  if (pointer) {
    batch(() => {
      if (untracked(destination).kind !== "home") destinationSignal.set({ kind: "home" });
      if (text) composeText.set(text);
      composeRequests.update((n) => n + 1);
    });
  } else {
    // Phones: a sheet over the page, as Notes and Mail write, dismissed with Cancel or a swipe down.
    composing.set(text ? { text } : {});
  }
}

/** Edits a memo: where it is open (desktop) or on the compose page (phone). */
export function editMemo(name: string) {
  if (pointer) {
    if (untracked(opened) === name) glideNextLayout();
    batch(() => {
      opened.set(name);
      editing.set(name);
    });
  } else composing.set({ edit: name });
}

/** Focuses search: the timeline's search field (desktop) or the search page (phone). */
export function search(query?: string) {
  if (pointer) {
    batch(() => {
      destinationSignal.set({ kind: "search" });
      opened.set(null);
      editing.set(null);
      if (query !== undefined) searchText.set(query);
      searchRequests.update((n) => n + 1);
    });
  } else {
    nav.push({ name: "search", query });
  }
}

/** Back to the start, after signing in or out. */
export function resetNavigation() {
  batch(() => {
    destinationSignal.set({ kind: "home" });
    opened.set(null);
    editing.set(null);
    searchText.set("");
    composing.set(null);
  });
  nav.setRoutes([{ name: "home" }]);
}

// The desktop sidebar: shown while the window is wide enough, unless the user said otherwise.

/** Below this width the sidebar steps aside, leaving the timeline the window. */
const NARROW = 820;
/** The user's last choice and the window's width when they made it. */
const sidebarChoice = signal<{ visible: boolean; width: number } | null>(null);

/** Whether the desktop sidebar shows (tracked). */
export function sidebarVisible(): boolean {
  const wide = windowSize().width >= NARROW;
  const choice = sidebarChoice();
  // A choice holds until the window crosses the narrow width the other way.
  if (choice === null || choice.width >= NARROW !== wide) return wide;
  return choice.visible;
}

/** Shows or hides the desktop sidebar (⌃⌘S, the View menu, its toggle button). */
export function toggleSidebar() {
  const visible = !untracked(sidebarVisible);
  glideNextLayout();
  sidebarChoice.set({ visible, width: untracked(windowSize).width });
}
