// The memos the app has seen, and the timelines that show them.
//
// Every memo lives once, in `byName`; a `Feed` keeps the names of one query's memos and the paging state. A change to
// a memo (pinned, edited, archived) is written to `byName` and every feed showing it follows, re-filtered and
// re-sorted, so the timeline, the open memo and the tag pages can never disagree. Edits are optimistic: the change
// shows at once and is rolled back if the backend refuses it.

import { batch, computed, signal, Storage, untracked } from "nsh";
import { ApiError, type Attachment, type Memo, type MemoLocation, type MemoPatch, type MemoQuery, type Reaction, type Visibility } from "../api/types";
import { extractTags, setTask } from "../lib/markdown";
import { same } from "../lib/same";
import { type Backend, compareMemos, matchesQuery } from "./backend";
import {
  isUnreachable,
  localCopy,
  newMemoId,
  overlay,
  pendingCreates,
  queueCreate,
  queueDelete,
  queueUpdate,
  resetOutbox,
  setOutboxHost,
  shouldQueue,
} from "./outbox";
import { account, backend, currentUser } from "./session";
import { everyoneShown } from "./scope";
import { selectedSpace } from "./spaces";

const byName = signal<Record<string, Memo>>({});

/** A memo by name, or undefined (tracked where it is read). */
export const memoByName = (name: string): Memo | undefined => byName()[name];

/** Keeps `memos`. One that says what the kept one does stays the kept one, so a refresh that brings nothing new
 * changes nothing on screen. */
function put(memos: Memo[]) {
  byName.update((all) => {
    const changed = memos.filter((memo) => !same(all[memo.name], memo));
    if (changed.length === 0) return all;
    const next = { ...all };
    for (const memo of changed) next[memo.name] = memo;
    return next;
  });
}

function drop(name: string) {
  byName.update((all) => {
    const { [name]: _, ...rest } = all;
    return rest;
  });
}

/** `memos` in the timelines' order. They mostly are already (the server sorts them), which one pass sees. */
function inOrder(memos: Memo[]): Memo[] {
  for (let i = 1; i < memos.length; i += 1) if (compareMemos(memos[i - 1], memos[i]) > 0) return memos.sort(compareMemos);
  return memos;
}

/** Where a feed is in its loading. */
export type FeedStatus = "idle" | "loading" | "ready" | "refreshing" | "loadingMore" | "error";

/** One query's memos, a page at a time. */
export class Feed {
  private readonly names = signal<string[]>([], { equals: same });
  private readonly statusSignal = signal<FeedStatus>("idle");
  private readonly errorSignal = signal<string | null>(null);
  private readonly moreSignal = signal(false);
  private readonly moreErrorSignal = signal<string | null>(null);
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
    const memos = inOrder(names.map((name) => all[name]).filter((memo): memo is Memo => !!memo && matchesQuery(memo, this.query)));
    const kept = this.cached?.memos;
    // A change to a memo of another feed leaves this one's list as it is, so its rows aren't matched again.
    const unchanged = kept?.length === memos.length && memos.every((memo, i) => memo === kept[i]);
    this.cached = { names, all, memos: unchanged ? kept : memos };
    return this.cached.memos;
  };

  /** `idle`, `loading` (nothing shown yet), `ready`, `refreshing`, `loadingMore` or `error` (tracked). */
  status = () => this.statusSignal();
  /** The last load's failure, as the user should read it (tracked). */
  error = () => this.errorSignal();
  /** Why the next page did not load, while it did not (tracked): the list keeps what it shows. */
  loadMoreError = () => this.moreErrorSignal();
  /** More pages are on the server (tracked). */
  hasMore = () => this.moreSignal();
  /** A first page has arrived (tracked). */
  loaded = () => this.loadedOnce();

  /** Starts showing `memos` before the first load ends (a cache from the last run). */
  prefill(memos: Memo[]) {
    if (untracked(() => this.names()).length > 0) return;
    const shown = overlay(memos);
    put(shown);
    this.names.set(shown.map((m) => m.name));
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
    batch(() => {
      this.statusSignal.set(hasData ? "refreshing" : "loading");
      this.errorSignal.set(null);
      this.moreErrorSignal.set(null);
    });
    try {
      const listed = await source.listMemos(this.query, "", controller.signal);
      if (generation !== this.generation) return;
      // Memos with changes waiting show as the device has them.
      const page = { ...listed, memos: overlay(listed.memos) };
      batch(() => {
        put(page.memos);
        // Memos created while the page was on its way stay in the feed.
        const fresh = new Set(page.memos.map((m) => m.name));
        // Once the server lists a memo created here, it is the server's to keep or drop (deleted elsewhere).
        for (const n of fresh) this.localOnly.delete(n);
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
    batch(() => {
      this.moreErrorSignal.set(null);
      this.statusSignal.set("loadingMore");
    });
    try {
      const listed = await source.listMemos(this.query, this.pageToken);
      if (generation !== this.generation) return;
      const page = { ...listed, memos: overlay(listed.memos) };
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
      // The first page stays as it was: the failure belongs at the foot of the list, where the user scrolled.
      batch(() => {
        this.moreErrorSignal.set(describe(error));
        this.statusSignal.set("ready");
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
      this.moreErrorSignal.set(null);
      this.loadedOnce.set(false);
    });
  }
}

const HOME_KEY = "home";
const feeds = new Map<string, Feed>();

function keyOf(query: MemoQuery): string {
  return JSON.stringify([
    query.state,
    query.space ?? "",
    query.tag ?? "",
    query.text?.trim() ?? "",
    [...(query.filters ?? [])].sort(),
    query.day ?? "",
    !!query.everyone && !query.space,
    query.filter?.trim() ?? "",
  ]);
}

/** The feed of `query`, made once and kept (its memos and its place survive leaving the page). */
export function feedFor(query: MemoQuery): Feed {
  const isHome =
    query.state === "NORMAL" && !query.space && !query.tag && !query.text?.trim() && !query.filters?.length && !query.day && !query.everyone && !query.filter;
  const key = isHome ? HOME_KEY : keyOf(query);
  let feed = feeds.get(key);
  if (!feed) {
    feed = new Feed(key, query);
    feeds.set(key, feed);
    // Memos written on this device that the server doesn't have yet belong in it too.
    for (const memo of pendingCreates()) feed.include(memo);
  }
  return feed;
}

/** `query` in the selected Space (tracked): every timeline shows the Space chosen in the sidebar or the title menu. */
export function scoped(query: MemoQuery): MemoQuery {
  const space = selectedSpace();
  return space ? { ...query, space } : query;
}

/** `query` on the timeline's scope (tracked): in the selected Space, or outside one everyone's memos when the user
 * chose Everyone. The home timeline and search follow it; tags, days and the archive stay the user's own. */
export function timelineScoped(query: MemoQuery): MemoQuery {
  const q = scoped(query);
  return !q.space && everyoneShown() ? { ...q, everyone: true } : q;
}

/** The timeline of the memos in use, in the selected Space or on the Everyone timeline (tracked). */
export const homeFeed = () => feedFor(timelineScoped({ state: "NORMAL" }));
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

/** Creates a memo (in `space` when given, with uploaded `attachments`); resolves with it once the backend has it. */
export async function createMemo(
  content: string,
  visibility: Visibility,
  options: {
    space?: string;
    attachments?: Attachment[];
    location?: MemoLocation;
    /** Runs right before the memo joins the timelines (to animate its arrival). */
    beforeInsert?: () => void;
  } = {},
): Promise<Memo> {
  const trimmed = content.trim();
  const files = options.attachments ?? [];
  if (!trimmed && files.length === 0) throw new ApiError("invalid_argument", "Write something first.");
  const source = requireBackend();
  const server = source.kind === "server";
  // A server's memo gets its id here, so a send repeated from the outbox finds the first.
  const input = {
    content: trimmed,
    visibility,
    space: options.space,
    attachments: files,
    location: options.location,
    ...(server ? { id: newMemoId(), createTime: new Date().toISOString() } : {}),
  };
  let memo: Memo;
  if (server && shouldQueue()) memo = keepForLater(input);
  else {
    try {
      memo = await source.createMemo(input);
    } catch (error) {
      if (!server || !isUnreachable(error)) throw error;
      memo = keepForLater(input);
    }
  }
  const withTags = memo.tags?.length ? memo : { ...memo, tags: extractTags(memo.content) };
  const complete = withTags.attachments?.length || files.length === 0 ? withTags : { ...withTags, attachments: files };
  options.beforeInsert?.();
  batch(() => {
    put([complete]);
    includeEverywhere(complete);
  });
  void refreshTags();
  return complete;
}

/** A new memo the server can't take now: shown as written, and kept in the outbox for it. */
function keepForLater(input: { content: string; visibility: Visibility; space?: string; attachments: Attachment[]; location?: MemoLocation; id?: string; createTime?: string }): Memo {
  const time = input.createTime ?? new Date().toISOString();
  const memo: Memo = {
    name: `memos/${input.id ?? newMemoId()}`,
    creator: untracked(currentUser).name,
    content: input.content,
    visibility: input.visibility,
    ...(input.space ? { space: input.space } : {}),
    state: "NORMAL",
    pinned: false,
    tags: extractTags(input.content),
    createTime: time,
    updateTime: time,
    displayTime: time,
    attachments: input.attachments,
    ...(input.location ? { location: input.location } : {}),
  };
  queueCreate(memo);
  return memo;
}

/** Sets a memo's files to exactly `attachments`, at once and then on the backend; rolls back if it refuses. */
export async function setAttachments(name: string, attachments: Attachment[]): Promise<void> {
  const before = untracked(() => byName()[name]);
  if (!before) throw new ApiError("not_found", "This memo no longer exists.");
  put([{ ...before, attachments }]);
  try {
    await requireBackend().setAttachments(name, attachments);
  } catch (error) {
    const latest = untracked(() => byName()[name]);
    if (latest) put([{ ...latest, attachments: before.attachments }]);
    throw error;
  }
}

/** For each memo and field, the newest write the user made: an older write's answer never overwrites it. */
const writes = new Map<string, Partial<Record<keyof MemoPatch, number>>>();
/** For each memo and field with writes on their way, its value before the first of them: where a failure returns. */
const bases = new Map<string, Partial<Memo>>();
let writeCounter = 0;

/** Changes a memo at once, then on the backend; rolls back and rejects if the backend refuses. Writes of different
 * fields of one memo run side by side (pin while a task checks off): each answer settles only its own fields, and
 * only while no newer write of them is on its way. */
export async function updateMemo(name: string, patch: MemoPatch): Promise<Memo> {
  const before = untracked(() => byName()[name]);
  if (!before) throw new ApiError("not_found", "This memo no longer exists.");
  const keys = Object.keys(patch) as (keyof MemoPatch)[];
  if (shouldQueue(name)) {
    // Offline, or behind changes of this memo that wait: it waits with them, shown at once.
    const waiting: Memo = { ...before, ...patch, tags: patch.content === undefined ? before.tags : extractTags(patch.content) };
    batch(() => {
      put([waiting]);
      includeEverywhere(waiting);
    });
    queueUpdate(waiting, keys, before.content);
    return waiting;
  }
  const id = ++writeCounter;
  const mine = writes.get(name) ?? {};
  const base = bases.get(name) ?? {};
  for (const key of keys) {
    if (mine[key] === undefined) {
      (base as Record<string, unknown>)[key] = before[key];
      if (key === "content") base.tags = before.tags;
    }
    mine[key] = id;
  }
  writes.set(name, mine);
  bases.set(name, base);
  // The fields this write still speaks for when it settles.
  const current = () => keys.filter((key) => writes.get(name)?.[key] === id);
  const settle = () => {
    const pending = writes.get(name);
    if (!pending) return;
    const base = bases.get(name) ?? {};
    for (const key of keys) {
      if (pending[key] !== id) continue;
      delete pending[key];
      delete base[key];
      if (key === "content") delete base.tags;
    }
    if (Object.keys(pending).length === 0) {
      writes.delete(name);
      bases.delete(name);
    }
  };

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
    const latest = untracked(() => byName()[name]);
    const owned = current();
    settle();
    if (!latest) return saved;
    // The server's word on this write's fields; the user's newer edits of the others stay.
    const merged: Memo = { ...latest, ...pick(saved, owned), updateTime: saved.updateTime ?? latest.updateTime };
    if (owned.includes("content")) merged.tags = saved.tags?.length ? saved.tags : extractTags(saved.content);
    put([merged]);
    if (patch.content !== undefined || patch.state !== undefined) void refreshTags();
    return merged;
  } catch (error) {
    if (isUnreachable(error) && untracked(backend)?.kind === "server") {
      // The server didn't answer: the change stays, and waits in the outbox with the memo as it is now.
      const latest = untracked(() => byName()[name]);
      const base = bases.get(name)?.content ?? before.content;
      settle();
      if (latest) {
        queueUpdate(latest, keys, base);
        return latest;
      }
    }
    // Roll back only the fields no newer write has changed since.
    // Back to the value before the first write of these fields still unsettled, as no write of them landed.
    const latest = untracked(() => byName()[name]);
    const owned = current();
    const base = { ...bases.get(name) };
    settle();
    if (latest && owned.length > 0) {
      const back: Record<string, unknown> = {};
      for (const key of owned) back[key] = key in base ? base[key] : before[key];
      const restored: Memo = { ...latest, ...(back as MemoPatch) };
      if (owned.includes("content")) restored.tags = base.tags ?? before.tags;
      put([restored]);
    }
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

/** Checks or unchecks the `index`th task of a memo. */
export function checkTask(name: string, index: number, checked: boolean): Promise<Memo> {
  const memo = untracked(() => byName()[name]);
  if (!memo) return Promise.reject(new ApiError("not_found", "This memo no longer exists."));
  return updateMemo(name, { content: setTask(memo.content, index, checked) });
}

/** Deletes a memo for good; puts it back and rejects if the backend refuses. */
export async function deleteMemo(memo: Memo): Promise<void> {
  const source = requireBackend();
  drop(memo.name);
  if (shouldQueue(memo.name)) return queueDelete(memo);
  try {
    await source.deleteMemo(memo.name);
    void refreshTags();
  } catch (error) {
    if (source.kind === "server" && isUnreachable(error)) return queueDelete(memo);
    put([memo]);
    throw error;
  }
}

/** Moves a memo into a Space, or out of every Space with null. Its audience follows the Space rule: into a Space,
 * Workspace and Public narrow to the Space's members (Private stays); out of one, the members' memo turns Private. */
export function moveMemo(memo: Memo, space: string | null): Promise<Memo> {
  const visibility: Visibility = space
    ? memo.visibility === "PRIVATE"
      ? "PRIVATE"
      : "SPACE"
    : memo.visibility === "SPACE"
      ? "PRIVATE"
      : memo.visibility;
  // The server takes a Space's audience only with its Space, in one write.
  return updateMemo(memo.name, { space: space ?? undefined, visibility });
}

/** The user's reaction of `emoji` on a memo, if they left one. */
export function myReaction(memo: Memo, emoji: string): Reaction | undefined {
  const me = untracked(currentUser).name;
  return (memo.reactions ?? []).find((r) => r.creator === me && r.reactionType === emoji);
}

/** Adds the user's `emoji` to a memo, or takes it back if it is there: shown at once, then the server's word. */
export async function toggleReaction(name: string, emoji: string): Promise<void> {
  const before = untracked(() => byName()[name]);
  if (!before) throw new ApiError("not_found", "This memo no longer exists.");
  const mine = myReaction(before, emoji);
  const me = untracked(currentUser).name;
  const reactions = mine
    ? (before.reactions ?? []).filter((r) => r !== mine)
    : [...(before.reactions ?? []), { creator: me, reactionType: emoji }];
  put([{ ...before, reactions }]);
  try {
    const source = requireBackend();
    if (mine) {
      if (mine.name) await source.unreact(mine.name);
    } else {
      const added = await source.react(name, emoji);
      const latest = untracked(() => byName()[name]);
      // The pending one gets the server's name, so it can be taken back.
      if (latest)
        put([{ ...latest, reactions: (latest.reactions ?? []).map((r) => (r.creator === me && r.reactionType === emoji && !r.name ? { ...r, ...added } : r)) }]);
    }
  } catch (error) {
    const latest = untracked(() => byName()[name]);
    if (latest) put([{ ...latest, reactions: before.reactions }]);
    throw error;
  }
}

/** The memos a memo links to (its REFERENCE relations from it). */
export function linksOf(memo: Memo): { name: string; snippet?: string }[] {
  return (memo.relations ?? [])
    .filter((r) => r.type === "REFERENCE" && r.memo.name === memo.name)
    .map((r) => r.relatedMemo);
}

/** The memos that link to a memo. */
export function backlinksOf(memo: Memo): { name: string; snippet?: string }[] {
  return (memo.relations ?? [])
    .filter((r) => r.type === "REFERENCE" && r.relatedMemo.name === memo.name)
    .map((r) => r.memo);
}

/** Links a memo to `target` (or unlinks it with `linked` false), then reads both again for their sides. */
export async function setLinked(memo: Memo, target: string, linked: boolean): Promise<void> {
  const current = linksOf(memo).map((m) => m.name);
  if (linked === current.includes(target)) return;
  const next = linked ? [...current, target] : current.filter((n) => n !== target);
  await requireBackend().setLinks(memo.name, next);
  await Promise.all([reloadMemo(memo.name), reloadMemo(target).catch(() => undefined)]);
}

/** Fetches one memo again (opening a link to it, or after an edit elsewhere). */
export async function reloadMemo(name: string): Promise<Memo> {
  // A memo with changes waiting is the device's: the server's is older, or not there yet.
  const waiting = localCopy(name);
  if (waiting) {
    put([waiting]);
    return waiting;
  }
  const memo = await requireBackend().getMemo(name);
  const [shown] = overlay([memo]);
  if (shown) put([shown]);
  return memo;
}

// Tags

const tagCounts = signal<Record<string, number>>({}, { equals: same });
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
let tagsGeneration = 0;
export async function refreshTags(): Promise<void> {
  const source = untracked(backend);
  if (!source) return;
  const space = untracked(selectedSpace) ?? undefined;
  const generation = ++tagsGeneration;
  // A newer read, another Space or another account makes this answer stale.
  const stale = () => generation !== tagsGeneration || source !== untracked(backend) || space !== (untracked(selectedSpace) ?? undefined);
  try {
    const counts = await source.tagCounts(space);
    if (stale()) return;
    batch(() => {
      tagCounts.set(counts);
      tagsLoaded.set(true);
    });
  } catch {
    if (!stale()) tagsLoaded.set(true);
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
  // Signed out or switched accounts while reading.
  if (!saved || key !== cacheKey()) return;
  try {
    // The cache is the All Spaces timeline's, whichever Space is chosen by now.
    feedFor({ state: "NORMAL" }).prefill(JSON.parse(saved) as Memo[]);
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
  tagsGeneration += 1;
  writes.clear();
  bases.clear();
  resetOutbox();
}

setOutboxHost({
  memo: (name) => untracked(() => byName()[name]),
  put,
  drop,
  include: includeEverywhere,
  refreshTags: () => void refreshTags(),
});
