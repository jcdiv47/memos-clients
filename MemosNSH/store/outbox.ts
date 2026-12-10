// Changes to the user's memos that haven't reached the server yet, and the engine that sends them.
//
// A write made with no connection, or when the server doesn't answer, is kept here instead of rolled back: the memo
// shows the change at once, a copy of it as the device has it waits with the change, and both are saved per account so
// they outlive the app. Changes go up in the order they were made, the memo's latest state being what is sent; a new
// memo carries the id the app chose for it, so sending it twice finds the first. They go up on reconnecting, on coming
// back to the foreground, on refresh and on a backing-off timer; a change the server refuses for good stays, with its
// reason, until the user discards it, and the memo's later changes wait behind it. As the SwiftUI app's `SyncEngine`:
// when the text changed elsewhere meanwhile, the device's version is saved as a memo of its own, linked to the original.

import { batch, effect, lifecycle, network, signal, Storage, untracked } from "nsh";
import { ApiError, type Memo, type MemoPatch, type NewMemo } from "../api/types";
import type { Backend } from "./backend";
import { type Change, type ChangeOp, enqueue, type PatchField } from "../lib/outboxQueue";

export type { Change, ChangeOp, PatchField };
import { account, backend } from "./session";

interface OutboxState {
  changes: Change[];
  /** The memos with changes waiting, as the device has them: what is sent, and what a refresh shows. */
  memos: Record<string, Memo>;
  /** A copy saved apart because its memo was edited elsewhere meanwhile, by the copy's name: the original's name. */
  conflicts: Record<string, string>;
}

const EMPTY: OutboxState = { changes: [], memos: {}, conflicts: {} };

/** What the outbox needs of the memo store, given by it (the store imports the outbox, not the other way round). */
export interface OutboxHost {
  memo(name: string): Memo | undefined;
  put(memos: Memo[]): void;
  drop(name: string): void;
  /** Shows a memo in every timeline whose query it answers. */
  include(memo: Memo): void;
  refreshTags(): void;
}

let host: OutboxHost | null = null;
export function setOutboxHost(next: OutboxHost) {
  host = next;
}

const state = signal<OutboxState>(EMPTY);
const syncingSignal = signal(false);
const lastErrorSignal = signal<string | null>(null);

/** Whether `name` has changes waiting (tracked). */
export const isWaiting = (name: string): boolean => state().changes.some((c) => c.memo === name);
/** Why the server refused a change of `name`, while it waits refused (tracked). */
export const failureOf = (name: string): string | undefined => state().changes.find((c) => c.memo === name && c.failure)?.failure;
/** The memo `name` is a copy of, saved apart because the original was edited elsewhere (tracked). */
export const conflictOf = (name: string): string | undefined => state().conflicts[name];
/** How many changes wait (tracked). */
export const pendingCount = (): number => state().changes.length;
/** The changes the server refused, with the memo as the device has it (tracked). */
export const refusedChanges = (): { change: Change; memo?: Memo }[] =>
  state()
    .changes.filter((c) => c.failure)
    .map((change) => ({ change, memo: state().memos[change.memo] }));
/** Changes are being sent (tracked). */
export const isSyncing = () => syncingSignal();
/** Why the last send failed, when it may pass (tracked). */
export const lastSyncError = () => lastErrorSignal();

/** The memos written on this device that the server doesn't have yet. */
export function pendingCreates(): Memo[] {
  const s = untracked(state);
  return s.changes.filter((c) => c.op === "create").flatMap((c) => (s.memos[c.memo] ? [s.memos[c.memo]] : []));
}

/** `memos` from the server as the device has them: a memo with changes waiting is its local copy, one waiting to be
 * deleted is left out. */
export function overlay(memos: Memo[]): Memo[] {
  const s = untracked(state);
  if (s.changes.length === 0) return memos;
  const deleting = new Set(s.changes.filter((c) => c.op === "delete").map((c) => c.memo));
  return memos.filter((m) => !deleting.has(m.name)).map((m) => s.memos[m.name] ?? m);
}

/** The device's copy of a memo with changes waiting (one not deleted). */
export function localCopy(name: string): Memo | undefined {
  const s = untracked(state);
  if (s.changes.some((c) => c.memo === name && c.op === "delete")) return undefined;
  return s.changes.some((c) => c.memo === name) ? s.memos[name] : undefined;
}

/** A write is a server's that can wait: signed in to a server. */
const serverSource = (): Backend | null => {
  const source = untracked(backend);
  return source?.kind === "server" ? source : null;
};

/** Whether a write to `name` (or a new memo) goes into the outbox without trying the server: the device is offline,
 * or the memo has changes waiting, which it must follow. */
export function shouldQueue(name?: string): boolean {
  if (!serverSource()) return false;
  if (!untracked(network).online) return true;
  return !!name && untracked(state).changes.some((c) => c.memo === name);
}

/** Whether `error` says the server couldn't be reached (rather than that it answered no). */
export const isUnreachable = (error: unknown): boolean => error instanceof ApiError && error.code === "network";

// Saving, per account

let storageKey: string | null = null;
/** Bumped by every load and reset: a send that began before it changes nothing after. */
let generation = 0;

function keyOfAccount(): string | null {
  const a = untracked(account);
  return a?.kind === "server" ? `outbox.${a.session.server}|${a.session.user.name}` : null;
}

function commit(next: OutboxState) {
  state.set(next);
  const key = storageKey;
  if (!key) return;
  const saved = next.changes.length === 0 && Object.keys(next.conflicts).length === 0 ? null : JSON.stringify(next);
  void (saved === null ? Storage.removeItem(key) : Storage.setItem(key, saved)).catch(() => {
    // A full storage keeps the outbox for this run only.
  });
}

/** Reads the signed-in account's outbox, shows its memos, and sends what waits. */
export async function loadOutbox(): Promise<void> {
  const key = keyOfAccount();
  const loading = ++generation;
  storageKey = key;
  if (!key) return;
  let saved: OutboxState = EMPTY;
  try {
    const text = await Storage.getItem(key);
    if (text) saved = { ...EMPTY, ...(JSON.parse(text) as OutboxState) };
  } catch {
    // A damaged outbox is dropped.
  }
  if (loading !== generation) return;
  state.set(saved);
  batch(() => {
    const deleting = new Set(saved.changes.filter((c) => c.op === "delete").map((c) => c.memo));
    for (const change of saved.changes) {
      const memo = saved.memos[change.memo];
      if (!memo || deleting.has(memo.name)) continue;
      host?.put([memo]);
      if (change.op === "create") host?.include(memo);
    }
    for (const name of deleting) host?.drop(name);
  });
  flushSoon(0);
}

/** Forgets the outbox in memory (another account, or none). What is saved stays for the account's next session. */
export function resetOutbox() {
  generation += 1;
  storageKey = null;
  clearTimeout(timer);
  clearTimeout(retryTimer);
  retryTimer = undefined;
  retryDelay = FIRST_RETRY_MS;
  batch(() => {
    state.set(EMPTY);
    lastErrorSignal.set(null);
  });
}

/** Forgets the outbox, saved copy included (signing out: its changes are lost). */
export async function clearOutbox(): Promise<void> {
  const key = storageKey ?? keyOfAccount();
  resetOutbox();
  if (key) await Storage.removeItem(key).catch(() => undefined);
}

// Queuing

let changeCounter = 0;
const newChangeId = () => `${Date.now().toString(36)}-${(changeCounter += 1)}`;

function add(op: ChangeOp, memo: Memo, keepCopy = true) {
  const current = untracked(state);
  const change = { ...op, id: newChangeId(), memo: memo.name, createdAt: new Date().toISOString(), attempts: 0 } as Change;
  const changes = enqueue(current.changes, change, inFlight);
  const memos = { ...current.memos };
  if (keepCopy && changes.some((c) => c.memo === memo.name)) memos[memo.name] = memo;
  else delete memos[memo.name];
  const conflicts = { ...current.conflicts };
  if (op.op === "delete") delete conflicts[memo.name];
  commit({ changes, memos, conflicts });
  flushSoon();
}

/** Keeps a memo written on this device for the server. */
export function queueCreate(memo: Memo) {
  add({ op: "create" }, memo);
}

/** Keeps an edit of `fields` for the server; `memo` is the memo with it. `base` is the server's text the edit began
 * from, when it changes the text. */
export function queueUpdate(memo: Memo, fields: PatchField[], base: string) {
  add({ op: "update", fields, base: fields.includes("content") ? base : undefined }, memo);
}

/** Keeps a delete for the server; `memo` is the memo as it was, to bring back if the user discards the delete. */
export function queueDelete(memo: Memo) {
  add({ op: "delete" }, memo);
}

/** Drops a refused change: a memo never sent goes, an edit gives way to the server's memo, a delete brings the memo
 * back. */
export async function discardChange(id: string): Promise<void> {
  const current = untracked(state);
  const change = current.changes.find((c) => c.id === id);
  if (!change) return;
  const changes = current.changes.filter((c) => c.id !== id);
  const memos = { ...current.memos };
  const copy = memos[change.memo];
  const others = changes.some((c) => c.memo === change.memo);
  if (!others) delete memos[change.memo];
  commit({ ...current, changes, memos });
  if (change.op === "create") {
    if (!others) host?.drop(change.memo);
  } else if (change.op === "delete") {
    if (copy) {
      host?.put([copy]);
      host?.include(copy);
    }
  } else if (!others) {
    const source = serverSource();
    if (source) {
      try {
        host?.put([await source.getMemo(change.memo)]);
      } catch {
        // Shown as the device had it until the next refresh.
      }
    }
  }
}

// Sending

const FIRST_RETRY_MS = 15_000;
const LAST_RETRY_MS = 300_000;
/** Codes a second try won't change. */
const PERMANENT = new Set(["invalid_argument", "permission_denied", "failed_precondition", "resource_exhausted", "out_of_range"]);
const MAX_ATTEMPTS = 5;

let timer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = FIRST_RETRY_MS;
let running: Promise<void> | null = null;
let again = false;
let inFlight: string | null = null;

/** Sends what waits after `ms`, folding quick successive changes into one send. */
export function flushSoon(ms = 400) {
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), ms);
}

/** Sends what waits now; resolves when nothing more can go (all sent, offline, or refused). */
export function flush(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  if (untracked(state).changes.length === 0) return Promise.resolve();
  const started = generation;
  running = (async () => {
    syncingSignal.set(true);
    try {
      do {
        again = false;
        await sendQueue(started);
      } while (again && started === generation);
    } finally {
      syncingSignal.set(false);
      running = null;
    }
  })();
  return running;
}

function scheduleRetry() {
  if (retryTimer !== undefined) return;
  const delay = retryDelay;
  retryDelay = Math.min(retryDelay * 2, LAST_RETRY_MS);
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void flush();
  }, delay);
}

/** The next change to send: the first not refused and not behind a refused change of its memo. A delete never waits:
 * it makes what came before it moot. */
function nextChange(): Change | undefined {
  const blocked = new Set<string>();
  for (const change of untracked(state).changes) {
    if (change.op === "delete" && !change.failure) return change;
    if (change.failure || blocked.has(change.memo)) {
      blocked.add(change.memo);
      continue;
    }
    return change;
  }
  return undefined;
}

async function sendQueue(started: number) {
  for (;;) {
    const source = serverSource();
    if (!source || started !== generation || !untracked(network).online) return;
    const change = nextChange();
    if (!change) return;
    inFlight = change.id;
    try {
      await send(change, source, started);
      inFlight = null;
      retryDelay = FIRST_RETRY_MS;
      lastErrorSignal.set(null);
    } catch (error) {
      inFlight = null;
      if (started !== generation) return;
      if (isUnreachable(error)) {
        scheduleRetry();
        return;
      }
      const code = error instanceof ApiError ? error.code : "unknown";
      // A refused session ends it: the user signs in again, and the outbox waits for them.
      if (code === "unauthenticated") return;
      const attempts = change.attempts + 1;
      const message = error instanceof Error && error.message ? error.message : "The server refused it.";
      if (PERMANENT.has(code) || attempts >= MAX_ATTEMPTS) {
        record(change.id, { attempts, failure: message });
      } else {
        record(change.id, { attempts });
        lastErrorSignal.set(message);
        scheduleRetry();
        return;
      }
    }
  }
}

function record(id: string, fields: Partial<Change>) {
  const current = untracked(state);
  commit({ ...current, changes: current.changes.map((c) => (c.id === id ? ({ ...c, ...fields } as Change) : c)) });
}

/** Takes a sent change off the queue; `server` is the memo the server now has, shown when nothing else waits for it. */
function complete(change: Change, server: Memo | null) {
  const current = untracked(state);
  const changes = current.changes.filter((c) => c.id !== change.id);
  const memos = { ...current.memos };
  const others = changes.some((c) => c.memo === change.memo);
  if (!others) delete memos[change.memo];
  commit({ ...current, changes, memos });
  if (server && !others) host?.put([server]);
}

/** The memo is gone from the server: nothing waiting for it can go. */
function forget(name: string) {
  const current = untracked(state);
  const memos = { ...current.memos };
  delete memos[name];
  commit({ ...current, changes: current.changes.filter((c) => c.memo !== name), memos });
  host?.drop(name);
}

/** The server named a memo other than the app asked (a server that ignores the app's id): its changes follow. */
function rename(from: string, created: Memo) {
  const current = untracked(state);
  const memos = { ...current.memos };
  if (memos[from]) memos[created.name] = { ...memos[from], name: created.name };
  delete memos[from];
  commit({ ...current, changes: current.changes.map((c) => (c.memo === from ? { ...c, memo: created.name } : c)), memos });
  host?.drop(from);
  host?.include(created);
}

const pick = (memo: Memo, fields: PatchField[]): MemoPatch =>
  Object.fromEntries(fields.map((f) => [f, memo[f]])) as MemoPatch;

/** The id part of `memos/{id}`. */
const idOf = (name: string) => name.replace(/^memos\//, "");

function newMemoId(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let id = "";
  for (let i = 0; i < 22; i += 1) id += alphabet[Math.floor(Math.random() * alphabet.length)];
  return id;
}
export { newMemoId };

async function send(change: Change, source: Backend, started: number) {
  const local = untracked(state).memos[change.memo];
  switch (change.op) {
    case "create": {
      if (!local) return complete(change, null);
      const input: NewMemo = {
        content: local.content,
        visibility: local.visibility,
        space: local.space,
        attachments: local.attachments,
        location: local.location,
        id: idOf(local.name),
        createTime: local.createTime,
      };
      let created: Memo;
      try {
        created = await source.createMemo(input);
      } catch (error) {
        // An earlier send went through and its answer was lost.
        if (!(error instanceof ApiError) || error.code !== "already_exists") throw error;
        created = await source.getMemo(local.name);
      }
      if (started !== generation) return;
      if (created.name !== local.name) rename(local.name, created);
      // Pinning and archiving aren't part of a create.
      const follow: PatchField[] = [];
      if (!!local.pinned !== !!created.pinned) follow.push("pinned");
      if (local.state !== created.state) follow.push("state");
      if (follow.length > 0) created = await source.updateMemo(created.name, pick(local, follow));
      complete({ ...change, memo: created.name }, created);
      host?.refreshTags();
      return;
    }
    case "update": {
      if (!local) return complete(change, null);
      let fields = change.fields;
      if (fields.includes("content") && change.base !== undefined) {
        let remote: Memo;
        try {
          remote = await source.getMemo(change.memo);
        } catch (error) {
          if (error instanceof ApiError && error.code === "not_found") return forget(change.memo);
          throw error;
        }
        // Someone changed the text elsewhere since this edit began, to something else: both are kept.
        if (remote.content !== change.base && remote.content !== local.content) {
          await saveApart(local, remote, source);
          if (started !== generation) return;
          fields = fields.filter((f) => f !== "content");
          if (fields.length === 0) return complete(change, remote);
          const current = untracked(state);
          commit({ ...current, memos: { ...current.memos, [change.memo]: { ...local, content: remote.content, tags: remote.tags } } });
          return complete(change, await source.updateMemo(change.memo, pick(local, fields)));
        }
      }
      try {
        const updated = await source.updateMemo(change.memo, pick(local, fields));
        if (started !== generation) return;
        complete(change, updated);
        if (fields.includes("content") || fields.includes("state")) host?.refreshTags();
      } catch (error) {
        if (error instanceof ApiError && error.code === "not_found") return forget(change.memo);
        throw error;
      }
      return;
    }
    case "delete": {
      try {
        await source.deleteMemo(change.memo);
      } catch (error) {
        // Already gone.
        if (!(error instanceof ApiError) || error.code !== "not_found") throw error;
      }
      if (started !== generation) return;
      complete(change, null);
      host?.refreshTags();
      return;
    }
  }
}

/** Saves the device's version of `local` as a memo of its own, linked to the original, which takes the server's
 * text. */
async function saveApart(local: Memo, remote: Memo, source: Backend) {
  const copy = await source.createMemo({
    content: local.content,
    visibility: local.visibility,
    space: local.space,
    location: local.location,
    id: newMemoId(),
  });
  try {
    await source.setLinks(copy.name, [remote.name]);
  } catch {
    // The copy stands without its link.
  }
  const current = untracked(state);
  commit({ ...current, conflicts: { ...current.conflicts, [copy.name]: remote.name } });
  host?.put([copy]);
  host?.include(copy);
}

// Sends what waits on reconnecting and on coming back to the foreground.
effect(() => {
  const online = network().online;
  const active = lifecycle() === "active";
  if (online && active && untracked(state).changes.length > 0) {
    retryDelay = FIRST_RETRY_MS;
    flushSoon(0);
  }
});
