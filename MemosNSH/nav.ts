// Where the user is, and the app's ways to go somewhere. Pages call these intents (`openMemo`, `openTag`, ...) and
// never branch on the platform themselves: on phones they push pages onto the stack, on the desktops they change the
// sidebar's destination and the memo open in place in the timeline.

import { batch, signal, untracked } from "nsh";
import { createNavStack } from "nsh/base";
import { glideNextLayout, pointer } from "./ui";

/** A timeline the user can be looking at, or the settings. */
export type Destination =
  | { kind: "home" }
  | { kind: "archive" }
  | { kind: "tag"; tag: string }
  | { kind: "search" }
  | { kind: "settings" }
  | { kind: "gallery" };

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
  | { name: "gallery" };

/** The phone's navigation stack. */
export const nav = createNavStack<Route>([{ name: "home" }]);

const destinationSignal = signal<Destination>({ kind: "home" });
const opened = signal<string | null>(null);
const editing = signal<string | null>(null);
const composeRequests = signal(0);
const searchRequests = signal(0);
const searchText = signal("");

/** The desktop sidebar's current destination (tracked). */
export const destination = () => destinationSignal();
/** The memo open in place on the desktop, or null (tracked). */
export const openedMemo = () => opened();
/** The open memo being edited on the desktop, or null (tracked). */
export const editingMemo = () => editing();
/** Leaves edit mode of the open memo. */
export const stopEditing = () => editing.set(null);
/** Bumped each time the user asks to write a new memo on the desktop (⌘N): the inline composer focuses (tracked). */
export const composeRequest = () => composeRequests();
/** Bumped each time the user asks to search on the desktop (⌘F) (tracked). */
export const searchRequest = () => searchRequests();
/** The desktop search's text (tracked). */
export const searchQuery = () => searchText();
export const setSearchQuery = (text: string) => searchText.set(text);

function sameDestination(a: Destination, b: Destination): boolean {
  return a.kind === b.kind && (a.kind !== "tag" || a.tag === (b as { tag: string }).tag);
}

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
      nav.push({ name: to.kind });
      return;
    case "search":
      nav.push({ name: "search" });
      return;
    default:
      return;
  }
}

/** Opens a memo: in place in the timeline (desktop) or on its page (phone). */
export function openMemo(name: string) {
  if (pointer) {
    // Expanding in place changes the timeline's layout: the cards around glide to make room.
    glideNextLayout();
    batch(() => {
      if (untracked(editingMemo) !== name) editing.set(null);
      opened.set(name);
    });
  } else nav.push({ name: "memo", memo: name });
}

/** Closes the open memo (desktop). */
export function closeMemo() {
  if (pointer && untracked(opened)) glideNextLayout();
  batch(() => {
    opened.set(null);
    editing.set(null);
  });
}

/** Shows the memos of a tag. */
export const openTag = (tag: string) => go({ kind: "tag", tag });

/** Starts a new memo: the inline composer (desktop) or the compose page (phone). */
export function compose() {
  if (pointer) {
    batch(() => {
      if (untracked(destination).kind !== "home") destinationSignal.set({ kind: "home" });
      composeRequests.update((n) => n + 1);
    });
  } else {
    nav.push({ name: "compose" });
  }
}

/** Edits a memo: where it is open (desktop) or on the compose page (phone). */
export function editMemo(name: string) {
  if (pointer) {
    batch(() => {
      opened.set(name);
      editing.set(name);
    });
  } else nav.push({ name: "compose", edit: name });
}

/** Focuses search: the timeline's search field (desktop) or the search page (phone). */
export function search(query?: string) {
  if (pointer) {
    batch(() => {
      destinationSignal.set({ kind: "search" });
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
  });
  nav.setRoutes([{ name: "home" }]);
}
