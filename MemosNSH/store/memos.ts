// The memos the app has seen, and the timelines that show them.
//
// Every memo lives once, in `byName`; a `Feed` keeps the names of one query's memos and the paging state. A change to
// a memo (pinned, edited, archived) is written to `byName` and every feed showing it follows, re-filtered and
// re-sorted, so the timeline, the open memo and the tag pages can never disagree. Edits are optimistic: the change
// shows at once and is rolled back if the backend refuses it.

import { batch, computed, signal, Storage, untracked } from "nsh";
import { ApiError, type Memo, type MemoPatch, type MemoQuery, type Visibility } from "../api/types";
import { extractTags, setTask } from "../lib/markdown";
import { type Backend, compareMemos, matchesQuery } from "./backend";
import { account, backend } from "./session";
import { selectedSpace } from "./spaces";

const byName = signal<Record<string, Memo>>({});

/** A memo by name, or undefined (tracked where it is read). */
export const memoByName = (name: string): Memo | undefined => byName()[name];

function put(memos: Memo[]) {
  if (memos.length === 0) return;
  byName.update((all) => {
    const next = { ...all };
    for (const memo of memos) next[memo.name] = memo;
    return next;
  });
}

function drop(name: string) {
  byName.update((all) => {
    const { [name]: _, ...rest } = all;
    return rest;
  });
}

/** Where a feed is in its loading. */
export type FeedStatus = "idle" | "loading" | "ready" | "refreshing" | "loadingMore" | "error";

/** One query's memos, a page at a time. */
export class Feed {
  private readonly names = signal<string[]>([]);
  private readonly statusSignal = signal<FeedStatus>("idle");
  private readonly errorSignal = signal<string | null>(null);
  private readonly moreSignal = signal(false);
  /** Bumped by every new load, so a superseded response changes nothing. */
  private generation = 0;
  private pageToken = "";
  private controller: AbortController | null = null;
  /** Whether a first page ever arrived (the timeline's entrance plays once). */
  private loadedOnce = signal(false);

  /** Names created here that the server's pages may not hold yet. */
  private readonly localOnly = new Set<string>();

  /** The last result of `memos`, kept while neither the names nor the memos changed. Not a `computed`: a feed
   * outlives the component that first reads it, and a computed would go with that component. */
  private cached: { names: string[]; all: Record<string, Memo>; memos: Memo[] } | null = null;

  constructor(
    readonly key: string,
    readonly query: MemoQuery,
  ) {}

  /** The feed's memos, pinned first, newest first (tracked). */
  memos = (): Memo[] => {
    const all = byName();
    const names = this.names();
    if (this.cached && this.cached.names === names && this.cached.all === all) return this.cached.memos;
    const memos = names
      .map((name) => all[name])
      .filter((memo): memo is Memo => !!memo && matchesQuery(memo, this.query))
      .sort(compareMemos);
    this.cached = { names, all, memos };
    return memos;
  };

  /** `idle`, `loading` (nothing shown yet), `ready`, `refreshing`, `loadingMore` or `error` (tracked). */
  status = () => this.statusSignal();
  /** The last load's failure, as the user should read it (tracked). */
  error = () => this.errorSignal();
  /** More pages are on the server (tracked). */
  hasMore = () => this.moreSignal();
  /** A first page has arrived (tracked). */
  loaded = () => this.loadedOnce();

  /** Starts showing `memos` before the first load ends (a cache from the last run). */
  prefill(memos: Memo[]) {
    if (untracked(() => this.names()).length > 0) return;
    put(memos);
    this.names.set(memos.map((m) => m.name));
  }

  /** Loads the first page again, keeping what shows until it arrives. */
  async refresh(): Promise<void> {
    const source = untracked(backend);
    if (!source) return;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const generation = ++this.generation;
    const hasData = untracked(() => this.names()).length > 0;
    this.statusSignal.set(hasData ? "refreshing" : "loading");
    this.errorSignal.set(null);
    try {
      const page = await source.listMemos(this.query, "", controller.signal);
      if (generation !== this.generation) return;
      batch(() => {
        put(page.memos);
        // Memos created while the page was on its way stay in the feed.
        const fresh = new Set(page.memos.map((m) => m.name));
        const pending = untracked(() => this.names()).filter((n) => !fresh.has(n) && this.localOnly.has(n));
        this.names.set([...pending, ...page.memos.map((m) => m.name)]);
        this.pageToken = page.nextPageToken;
        this.moreSignal.set(!!page.nextPageToken);
        this.statusSignal.set("ready");
        this.loadedOnce.set(true);
      });
      if (this.key === HOME_KEY) void saveCache(page.memos);
    } catch (error) {
      if (generation !== this.generation || controller.signal.aborted) return;
      batch(() => {
        this.errorSignal.set(describe(error));
        this.statusSignal.set("error");
      });
    }
  }

  /** Loads the next page, if there is one and nothing else is loading. */
  async loadMore(): Promise<void> {
    const source = untracked(backend);
    const status = untracked(this.status);
    if (!source || !this.pageToken || status === "loading" || status === "loadingMore" || status === "refreshing") return;
    const generation = this.generation;
    this.statusSignal.set("loadingMore");
    try {
      const page = await source.listMemos(this.query, this.pageToken);
      if (generation !== this.generation) return;
      batch(() => {
        put(page.memos);
        const have = new Set(untracked(() => this.names()));
        this.names.update((names) => [...names, ...page.memos.map((m) => m.name).filter((n) => !have.has(n))]);
        this.pageToken = page.nextPageToken;
        this.moreSignal.set(!!page.nextPageToken);
        this.statusSignal.set("ready");
      });
    } catch (error) {
      if (generation !== this.generation) return;
      batch(() => {
        this.errorSignal.set(describe(error));
        this.statusSignal.set("error");
      });
    }
  }

  /** Loads the first page unless it already did. */
  ensureLoaded() {
    if (untracked(this.status) === "idle") void this.refresh();
  }

  /** Shows a memo the user just created or changed into this feed's query. */
  include(memo: Memo) {
    if (!matchesQuery(memo, this.query)) return;
    if (untracked(() => this.names()).includes(memo.name)) return;
    this.localOnly.add(memo.name);
    this.names.update((names) => [memo.name, ...names]);
  }

  /** Forgets everything (signing out). */
  reset() {
    this.controller?.abort();
    this.generation += 1;
    this.pageToken = "";
    this.localOnly.clear();
    batch(() => {
      this.names.set([]);
      this.statusSignal.set("idle");
      this.errorSignal.set(null);
      this.moreSignal.set(false);
      this.loadedOnce.set(false);
    });
  }
}

const HOME_KEY = "home";
const feeds = new Map<string, Feed>();

function keyOf(query: MemoQuery): string {
  return JSON.stringify([query.state, query.space ?? "", query.tag ?? "", query.text?.trim() ?? ""]);
}

/** The feed of `query`, made once and kept (its memos and its place survive leaving the page). */
export function feedFor(query: MemoQuery): Feed {
  const isHome = query.state === "NORMAL" && !query.space && !query.tag && !query.text?.trim();
  const key = isHome ? HOME_KEY : keyOf(query);
  let feed = feeds.get(key);
  if (!feed) {
    feed = new Feed(key, query);
    feeds.set(key, feed);
  }
  return feed;
}

/** `query` in the selected Space (tracked): every timeline shows the Space chosen in the sidebar or the title menu. */
export function scoped(query: MemoQuery): MemoQuery {
  const space = selectedSpace();
  return space ? { ...query, space } : query;
}

/** The timeline of the memos in use, in the selected Space (tracked). */
export const homeFeed = () => feedFor(scoped({ state: "NORMAL" }));
/** Archived memos, in the selected Space (tracked). */
export const archiveFeed = () => feedFor(scoped({ state: "ARCHIVED" }));

/** A failure as the user should read it. */
export function describe(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Try again.";
}

function requireBackend(): Backend {
  const source = untracked(backend);
  if (!source) throw new ApiError("unauthenticated", "Sign in first.");
  return source;
}

/** Shows `memo` in every feed whose query it now answers. */
function includeEverywhere(memo: Memo) {
  for (const feed of feeds.values()) feed.include(memo);
}

/** Creates a memo (in `space` when given); resolves with it once the backend has it. */
export async function createMemo(content: string, visibility: Visibility, space?: string): Promise<Memo> {
  const trimmed = content.trim();
  if (!trimmed) throw new ApiError("invalid_argument", "Write something first.");
  const memo = await requireBackend().createMemo({ content: trimmed, visibility, space });
  const withTags = memo.tags ? memo : { ...memo, tags: extractTags(memo.content) };
  batch(() => {
    put([withTags]);
    includeEverywhere(withTags);
  });
  void refreshTags();
  return withTags;
}

/** Changes a memo at once, then on the backend; rolls back and rejects if the backend refuses. */
export async function updateMemo(name: string, patch: MemoPatch): Promise<Memo> {
  const before = untracked(() => byName()[name]);
  if (!before) throw new ApiError("not_found", "This memo no longer exists.");
  const optimistic: Memo = {
    ...before,
    ...patch,
    tags: patch.content === undefined ? before.tags : extractTags(patch.content),
  };
  batch(() => {
    put([optimistic]);
    includeEverywhere(optimistic);
  });
  try {
    const saved = await requireBackend().updateMemo(name, patch);
    // A later edit of the same memo may have landed meanwhile: keep the newest content the user typed.
    const latest = untracked(() => byName()[name]);
    const merged = latest && latest !== optimistic ? { ...saved, ...pick(latest, Object.keys(patch) as (keyof MemoPatch)[]) } : saved;
    put([merged]);
    if (patch.content !== undefined || patch.state !== undefined) void refreshTags();
    return merged;
  } catch (error) {
    // Roll back only this change's fields, leaving later edits of other fields in place.
    const latest = untracked(() => byName()[name]);
    if (latest) put([{ ...latest, ...pick(before, Object.keys(patch) as (keyof MemoPatch)[]) }]);
    throw error;
  }
}

function pick(memo: Memo, keys: (keyof MemoPatch)[]): MemoPatch {
  const out: Record<string, unknown> = {};
  for (const key of keys) out[key] = memo[key];
  return out as MemoPatch;
}

export const togglePinned = (memo: Memo) => updateMemo(memo.name, { pinned: !memo.pinned });
export const archiveMemo = (memo: Memo) => updateMemo(memo.name, { state: "ARCHIVED", pinned: false });
export const restoreMemo = (memo: Memo) => updateMemo(memo.name, { state: "NORMAL" });
export const setVisibility = (memo: Memo, visibility: Visibility) => updateMemo(memo.name, { visibility });
export const editContent = (memo: Memo, content: string) => updateMemo(memo.name, { content: content.trim() });

/** Checks or unchecks the `index`th task of a memo. */
export function checkTask(name: string, index: number, checked: boolean): Promise<Memo> {
  const memo = untracked(() => byName()[name]);
  if (!memo) return Promise.reject(new ApiError("not_found", "This memo no longer exists."));
  return updateMemo(name, { content: setTask(memo.content, index, checked) });
}

/** Deletes a memo for good; puts it back and rejects if the backend refuses. */
export async function deleteMemo(memo: Memo): Promise<void> {
  drop(memo.name);
  try {
    await requireBackend().deleteMemo(memo.name);
    void refreshTags();
  } catch (error) {
    put([memo]);
    throw error;
  }
}

/** Fetches one memo again (opening a link to it, or after an edit elsewhere). */
export async function reloadMemo(name: string): Promise<Memo> {
  const memo = await requireBackend().getMemo(name);
  put([memo]);
  return memo;
}

// Tags

const tagCounts = signal<Record<string, number>>({});
const tagsLoaded = signal(false);

/** The user's tags by how many memos carry them, most first (tracked). */
export const tags = computed(() =>
  Object.entries(tagCounts())
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({ tag, count })),
);
export const areTagsLoaded = () => tagsLoaded();

/** Reads the tag counts again, in the selected Space. Failures keep the counts shown. */
export async function refreshTags(): Promise<void> {
  const source = untracked(backend);
  if (!source) return;
  const space = untracked(selectedSpace) ?? undefined;
  try {
    const counts = await source.tagCounts(space);
    if (space !== (untracked(selectedSpace) ?? undefined)) return;
    batch(() => {
      tagCounts.set(counts);
      tagsLoaded.set(true);
    });
  } catch {
    tagsLoaded.set(true);
  }
}

// The home timeline's first page, kept for the next launch.

function cacheKey(): string | null {
  const a = untracked(account);
  if (a?.kind !== "server") return null;
  return `cache.home.${a.session.server}.${a.session.user.name}`;
}

async function saveCache(memos: Memo[]) {
  const key = cacheKey();
  if (!key) return;
  try {
    await Storage.setItem(key, JSON.stringify(memos.slice(0, 30)));
  } catch {
    // A full storage only loses the cache.
  }
}

/** Shows the last run's home timeline while the first load runs. */
export async function prefillFromCache(): Promise<void> {
  const key = cacheKey();
  if (!key) return;
  const saved = await Storage.getItem(key);
  if (!saved) return;
  try {
    homeFeed().prefill(JSON.parse(saved) as Memo[]);
  } catch {
    // A damaged cache is ignored.
  }
}

/** Forgets every memo and feed (signing out or switching libraries). */
export function resetMemos() {
  batch(() => {
    for (const feed of feeds.values()) feed.reset();
    feeds.clear();
    byName.set({});
    tagCounts.set({});
    tagsLoaded.set(false);
  });
}
