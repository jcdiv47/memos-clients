// The user's saved views: named filters kept on the server, shared with the web. Read once per sign-in; each change
// shows at once and is rolled back if the server refuses it.

import { batch, signal, untracked } from "nsh";
import type { MemoView } from "../api/types";
import { same } from "../lib/same";
import { leadingEmoji } from "../lib/viewFilter";
import { account, backend } from "./session";

const list = signal<MemoView[]>([], { equals: same });
const loaded = signal(false);

/** The saved views, in the server's order (tracked). */
export const views = () => list();
/** Whether the views have been read (tracked). */
export const areViewsLoaded = () => loaded();
/** Whether the account's server keeps saved views (Memos 26 and later; not 0.31 or the device) (tracked). */
export const viewsSupported = () => {
  const a = account();
  return a?.kind === "server" && a.session.dialect === "current";
};
/** A view by name (tracked). */
export const viewByName = (name: string): MemoView | undefined => list().find((v) => v.name === name);

/** The emoji a view shows: its icon, else one leading its title (the web's way), else the bookmark every view starts
 * with. */
export const viewEmoji = (view: MemoView | undefined) => view?.icon?.emoji || (view ? leadingEmoji(view.title)?.emoji : undefined) || "🔖";

/** A view's name as rows show it: without the emoji leading it when that emoji is its mark (no icon of its own). */
export const viewTitle = (view: MemoView | undefined) => {
  if (!view) return "";
  const lead = view.icon?.emoji ? null : leadingEmoji(view.title);
  return (lead?.rest ?? view.title) || "Untitled view";
};

let generation = 0;

/** Reads the views again. A failure keeps the ones shown. */
export async function loadViews(): Promise<void> {
  const source = untracked(backend);
  const mine = ++generation;
  if (!source) return;
  try {
    const fetched = await source.listViews();
    if (mine !== generation) return;
    batch(() => {
      list.set(fetched);
      loaded.set(true);
    });
  } catch {
    if (mine === generation) loaded.set(true);
  }
}

function requireBackend() {
  const source = untracked(backend);
  if (!source) throw new Error("Sign in first.");
  return source;
}

/** Saves a filter as a view; resolves with it once the server has it. */
export async function createView(title: string, filter: string, emoji?: string): Promise<MemoView> {
  const view = await requireBackend().createView({ title: title.trim(), filter, ...(emoji ? { icon: { emoji } } : {}) });
  list.update((all) => [...all, view]);
  return view;
}

/** Renames a view (and changes its emoji), at once and then on the server. */
export async function renameView(name: string, title: string, emoji?: string): Promise<void> {
  const before = untracked(list);
  const current = before.find((v) => v.name === name);
  if (!current) return;
  const { icon: _, ...rest } = current;
  const next: MemoView = { ...rest, title: title.trim(), ...(emoji ? { icon: { emoji } } : {}) };
  list.set(before.map((v) => (v.name === name ? next : v)));
  try {
    const saved = await requireBackend().updateView(next);
    list.update((all) => all.map((v) => (v.name === name ? saved : v)));
  } catch (error) {
    list.update((all) => all.map((v) => (v.name === name ? current : v)));
    throw error;
  }
}

/** Deletes a view, at once and then on the server; puts it back if the server refuses. */
export async function deleteView(name: string): Promise<void> {
  const before = untracked(list);
  const index = before.findIndex((v) => v.name === name);
  if (index < 0) return;
  list.set(before.filter((v) => v.name !== name));
  try {
    await requireBackend().deleteView(name);
  } catch (error) {
    list.update((all) => {
      const next = [...all];
      next.splice(Math.min(index, next.length), 0, before[index]);
      return next;
    });
    throw error;
  }
}

/** Forgets the views (signing out). */
export function resetViews() {
  generation += 1;
  batch(() => {
    list.set([]);
    loaded.set(false);
  });
}
