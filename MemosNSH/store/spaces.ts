// The user's Spaces and the one the timelines show. The choice is kept per account, as a Space on one server means
// nothing on another; one that no longer exists falls back to All Spaces.

import { batch, signal, Storage, untracked } from "nsh";
import type { Space } from "../api/types";
import { same } from "../lib/same";
import { account, backend } from "./session";

const list = signal<Space[]>([], { equals: same });
const loaded = signal(false);
const selected = signal<string | null>(null);
/** Bumped by every choice the user (or a link) makes, so a load that ends later does not undo it. */
let choices = 0;
/** The latest of those choices, kept apart from `selected`, which a list without it (the last run's) clears. */
let chosen: string | null = null;

/** The user's Spaces, as the server lists them (tracked). Empty on the device and on servers without Spaces. */
export const spaces = () => list();
/** Whether the Spaces have been read (tracked). */
export const areSpacesLoaded = () => loaded();
/** The Space the timelines show (`spaces/{id}`), or null for All Spaces (tracked). */
export const selectedSpace = () => selected();

/** A Space by name, among the user's (tracked). */
export const spaceByName = (name: string | undefined | null): Space | undefined =>
  name ? list().find((s) => s.name === name) : undefined;

/** What a Space is called where the app names it: its emoji and title. */
export function spaceLabel(space: Space | undefined): string {
  if (!space) return "All Spaces";
  return space.icon?.emoji ? `${space.icon.emoji} ${space.title}` : space.title;
}

function key(): string | null {
  const a = untracked(account);
  return a?.kind === "server" ? `space.${a.session.server}.${a.session.user.name}` : null;
}

/** Where the last list of Spaces is kept for an account's next launch (`key` keeps the choice). */
const listKey = (storageKey: string) => `spaces.${storageKey.slice("space.".length)}`;

function parseList(saved: string | null): Space[] | null {
  if (!saved) return null;
  try {
    const parsed: unknown = JSON.parse(saved);
    return Array.isArray(parsed) ? (parsed as Space[]) : null;
  } catch {
    return null; // A damaged cache is ignored.
  }
}

/** Reads the user's Spaces and the saved choice (after signing in). The last run's list shows at once, so the sidebar
 * and the chosen Space's timeline are right from the first frame; the server's list replaces it. A failure keeps
 * what is shown (All Spaces when nothing was kept). */
export async function loadSpaces(): Promise<void> {
  const source = untracked(backend);
  const storageKey = key();
  if (!source || !storageKey) {
    batch(() => {
      list.set([]);
      selected.set(null);
      loaded.set(true);
    });
    return;
  }
  const choicesBefore = choices;
  const [saved, cachedText] = await Promise.all([Storage.getItem(storageKey), Storage.getItem(listKey(storageKey))]);
  if (storageKey !== key()) return;
  // A Space chosen while the list loaded (a `memos://space/…` link) wins over the saved one.
  const wanted = () => (choices !== choicesBefore ? chosen : saved);
  const show = (spaces: Space[]) =>
    batch(() => {
      list.set(spaces);
      const name = wanted();
      selected.set(name && spaces.some((s) => s.name === name) ? name : null);
      loaded.set(true);
    });
  const cached = parseList(cachedText);
  if (cached) show(cached);
  let fetched: Space[];
  try {
    fetched = await source.listSpaces();
  } catch {
    // Without the list, the timelines show what was kept, or All Spaces.
    if (storageKey === key() && !untracked(loaded)) show([]);
    return;
  }
  if (storageKey !== key()) return;
  show(fetched);
  void Storage.setItem(listKey(storageKey), JSON.stringify(fetched));
}

/** Shows `name`'s memos in the timelines, or every Space's with null. */
export function selectSpace(name: string | null) {
  choices += 1;
  chosen = name;
  if (untracked(selectedSpace) === name) return;
  selected.set(name);
  const storageKey = key();
  if (!storageKey) return;
  if (name) void Storage.setItem(storageKey, name);
  else void Storage.removeItem(storageKey);
}

/** Forgets the Spaces (signing out). */
export function resetSpaces() {
  batch(() => {
    list.set([]);
    selected.set(null);
    loaded.set(false);
  });
}
