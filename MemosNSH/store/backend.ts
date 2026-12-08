// Where memos live: a Memos server, or this device. The memo store talks to one `Backend` and never to the API or
// to Storage directly, so both libraries behave the same in every screen.

import { Storage } from "nsh";
import type { MemosClient } from "../api/client";
import { Buffer } from "buffer";
import {
  ApiError,
  type Attachment,
  type Memo,
  type MemoPage,
  type MemoPatch,
  type MemoQuery,
  type NewMemo,
  memoTime,
  type Space,
  type Upload,
} from "../api/types";
import { extractTags, matchesTag } from "../lib/markdown";

export interface Backend {
  /** `"server"`: memos sync with an instance; `"local"`: they stay on this device. */
  readonly kind: "server" | "local";
  /** The memos matching `query`, pinned first, then newest first, a page at a time. */
  listMemos(query: MemoQuery, pageToken: string, signal?: AbortSignal): Promise<MemoPage>;
  getMemo(name: string): Promise<Memo>;
  createMemo(memo: NewMemo): Promise<Memo>;
  updateMemo(name: string, patch: MemoPatch): Promise<Memo>;
  deleteMemo(name: string): Promise<void>;
  /** A memo's comments, oldest first. Empty on the device, which has no comments. */
  listComments(name: string): Promise<Memo[]>;
  /** Comments on `parent`, seen by whoever sees it: its visibility, and its Space (a Space's audience needs one). */
  createComment(parent: Pick<Memo, "name" | "visibility" | "space">, content: string): Promise<Memo>;
  /** How many of the user's memos carry each tag (in `space` when given). */
  tagCounts(space?: string): Promise<Record<string, number>>;
  /** The Spaces the user belongs to. None on the device. */
  listSpaces(): Promise<Space[]>;
  /** Stores a file on its own, to attach to a memo (`NewMemo.attachments`, `setAttachments`). */
  uploadAttachment(upload: Upload): Promise<Attachment>;
  /** Forgets a file uploaded but never attached. */
  deleteAttachment(name: string): Promise<void>;
  /** Sets a memo's files to exactly `attachments`. */
  setAttachments(memo: string, attachments: Attachment[]): Promise<void>;
}

export const PAGE_SIZE = 30;

/** A string as a CEL string literal. */
export function celString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** The CEL filter of a query, for the user `creator`: everyone's memos in a Space, else the user's own. */
export function celFilter(query: MemoQuery, creator: string): string {
  const parts = [query.space ? `space == ${celString(query.space)}` : `creator == ${celString(creator)}`];
  if (query.tag) parts.push(`tag in [${celString(query.tag)}]`);
  const text = query.text?.trim();
  if (text) parts.push(`content.contains(${celString(text)})`);
  return parts.join(" && ");
}

/** A memo as the app keeps it. Connect's JSON leaves out fields at their default (empty text, `false`, empty lists),
 * so a memo of only files arrives without `content`. */
export function normalizeMemo(raw: Memo): Memo {
  return {
    ...raw,
    content: raw.content ?? "",
    visibility: raw.visibility ?? "PRIVATE",
    state: raw.state ?? "NORMAL",
    pinned: raw.pinned ?? false,
    tags: raw.tags ?? [],
    attachments: raw.attachments ?? [],
  };
}

/** The memos of a Memos instance. */
export class ServerBackend implements Backend {
  readonly kind = "server";

  constructor(private readonly client: MemosClient) {}

  async listMemos(query: MemoQuery, pageToken: string, signal?: AbortSignal): Promise<MemoPage> {
    const response = await this.client.call<{ memos?: Memo[]; nextPageToken?: string }>(
      "MemoService/ListMemos",
      {
        pageSize: PAGE_SIZE,
        pageToken,
        state: query.state,
        orderBy: "pinned desc, create_time desc",
        filter: celFilter(query, this.client.user.name),
      },
      signal,
    );
    return { memos: (response.memos ?? []).map(normalizeMemo), nextPageToken: response.nextPageToken ?? "" };
  }

  async getMemo(name: string): Promise<Memo> {
    return normalizeMemo(await this.client.call<Memo>("MemoService/GetMemo", { name }));
  }

  async createMemo(memo: NewMemo): Promise<Memo> {
    return normalizeMemo(
      await this.client.call<Memo>("MemoService/CreateMemo", {
        memo: {
          content: memo.content,
          visibility: memo.visibility,
          state: "NORMAL",
          ...(memo.space ? { space: memo.space } : {}),
          ...(memo.attachments?.length ? { attachments: memo.attachments.map((a) => ({ name: a.name })) } : {}),
        },
      }),
    );
  }

  async updateMemo(name: string, patch: MemoPatch): Promise<Memo> {
    const mask = Object.keys(patch).join(",");
    return normalizeMemo(await this.client.call<Memo>("MemoService/UpdateMemo", { memo: { name, ...patch }, updateMask: mask }));
  }

  async deleteMemo(name: string): Promise<void> {
    await this.client.call("MemoService/DeleteMemo", { name });
  }

  async listComments(name: string): Promise<Memo[]> {
    const response = await this.client.call<{ comments?: Memo[] }>("MemoService/ListMemoComments", {
      parent: name,
      pageSize: 200,
      orderBy: "create_time asc",
    });
    return (response.comments ?? []).map(normalizeMemo).sort((a, b) => memoTime(a).localeCompare(memoTime(b)));
  }

  async createComment(parent: Pick<Memo, "name" | "visibility" | "space">, content: string): Promise<Memo> {
    return normalizeMemo(
      await this.client.call<Memo>("MemoService/CreateMemoComment", {
        parent: parent.name,
        comment: { content, visibility: parent.visibility, state: "NORMAL", ...(parent.space ? { space: parent.space } : {}) },
      }),
    );
  }

  async tagCounts(space?: string): Promise<Record<string, number>> {
    const stats = await this.client.call<{ tagCounts?: Record<string, number> }>("UserService/GetUserStats", {
      name: this.client.user.name,
      ...(space ? { filter: `space == ${celString(space)}` } : {}),
    });
    return stats.tagCounts ?? {};
  }

  async uploadAttachment(upload: Upload): Promise<Attachment> {
    // Connect's JSON carries bytes as base64.
    return this.client.call<Attachment>("AttachmentService/CreateAttachment", {
      attachment: { filename: upload.filename, type: upload.type || "application/octet-stream", content: Buffer.from(upload.bytes).toString("base64") },
    });
  }

  async deleteAttachment(name: string): Promise<void> {
    await this.client.call("AttachmentService/DeleteAttachment", { name });
  }

  async setAttachments(memo: string, attachments: Attachment[]): Promise<void> {
    await this.client.call("MemoService/SetMemoAttachments", { name: memo, attachments: attachments.map((a) => ({ name: a.name })) });
  }

  async listSpaces(): Promise<Space[]> {
    if (this.client.current.dialect !== "current") return [];
    const response = await this.client.call<{ spaces?: Space[] }>("SpaceService/ListSpaces", { pageSize: 100 });
    return response.spaces ?? [];
  }
}

/** The key the on-device library is kept under in Storage. */
export const LOCAL_LIBRARY_KEY = "local.memos";

function newId(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let id = "";
  for (let i = 0; i < 22; i += 1) id += alphabet[Math.floor(Math.random() * alphabet.length)];
  return id;
}

/** Pinned first, then newest first: the order of every timeline. */
export function compareMemos(a: Memo, b: Memo): number {
  if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
  return memoTime(b).localeCompare(memoTime(a));
}

/** Whether a memo answers a query. */
export function matchesQuery(memo: Memo, query: MemoQuery): boolean {
  if (memo.parent) return false;
  if (memo.state !== query.state) return false;
  if (query.space && memo.space !== query.space) return false;
  if (query.tag && !(memo.tags ?? []).some((tag) => matchesTag(tag, query.tag!))) return false;
  const text = query.text?.trim().toLowerCase();
  if (text && !memo.content.toLowerCase().includes(text)) return false;
  return true;
}

/** Memos kept on this device only, in Storage (as the iOS app's on-device library). */
export class LocalBackend implements Backend {
  readonly kind = "local";
  private memos: Memo[] | null = null;

  private async all(): Promise<Memo[]> {
    if (this.memos) return this.memos;
    const saved = await Storage.getItem(LOCAL_LIBRARY_KEY);
    let parsed: Memo[] = [];
    try {
      parsed = saved ? (JSON.parse(saved) as Memo[]) : [];
    } catch {
      parsed = [];
    }
    this.memos = parsed;
    return parsed;
  }

  private async save(memos: Memo[]): Promise<void> {
    try {
      await Storage.setItem(LOCAL_LIBRARY_KEY, JSON.stringify(memos));
      // Only what the device kept: a refused write leaves the library as it was.
      this.memos = memos;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "ERR_NSH_QUOTA_EXCEEDED") {
        throw new ApiError("resource_exhausted", "This device’s library is full. Archive or delete some memos.");
      }
      throw error;
    }
  }

  async listMemos(query: MemoQuery, pageToken: string): Promise<MemoPage> {
    const matching = (await this.all()).filter((memo) => matchesQuery(memo, query)).sort(compareMemos);
    const start = Number(pageToken || 0);
    const page = matching.slice(start, start + PAGE_SIZE);
    const next = start + PAGE_SIZE < matching.length ? String(start + PAGE_SIZE) : "";
    return { memos: page, nextPageToken: next };
  }

  async getMemo(name: string): Promise<Memo> {
    const memo = (await this.all()).find((m) => m.name === name);
    if (!memo) throw new ApiError("not_found", "This memo no longer exists.");
    return memo;
  }

  async createMemo(input: NewMemo): Promise<Memo> {
    const now = new Date().toISOString();
    const memo: Memo = {
      name: `memos/${newId()}`,
      creator: "users/local",
      content: input.content,
      visibility: "PRIVATE",
      state: "NORMAL",
      pinned: false,
      tags: extractTags(input.content),
      createTime: now,
      updateTime: now,
    };
    await this.save([memo, ...(await this.all())]);
    return memo;
  }

  async updateMemo(name: string, patch: MemoPatch): Promise<Memo> {
    const memos = await this.all();
    const current = memos.find((m) => m.name === name);
    if (!current) throw new ApiError("not_found", "This memo no longer exists.");
    const next: Memo = {
      ...current,
      ...patch,
      tags: patch.content === undefined ? current.tags : extractTags(patch.content),
      updateTime: new Date().toISOString(),
    };
    await this.save(memos.map((m) => (m.name === name ? next : m)));
    return next;
  }

  async deleteMemo(name: string): Promise<void> {
    await this.save((await this.all()).filter((m) => m.name !== name));
  }

  async listComments(): Promise<Memo[]> {
    return [];
  }

  async createComment(): Promise<Memo> {
    throw new ApiError("unimplemented", "Comments need a server.");
  }

  async listSpaces(): Promise<Space[]> {
    return [];
  }

  async uploadAttachment(): Promise<Attachment> {
    throw new ApiError("unimplemented", "Files need a server: memos on this device keep their text only.");
  }

  async deleteAttachment(): Promise<void> {}

  async setAttachments(): Promise<void> {
    throw new ApiError("unimplemented", "Files need a server: memos on this device keep their text only.");
  }

  async tagCounts(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const memo of await this.all()) {
      if (memo.state !== "NORMAL" || memo.parent) continue;
      for (const tag of memo.tags ?? []) counts[tag] = (counts[tag] ?? 0) + 1;
    }
    return counts;
  }

  /** Erases the on-device library. */
  async erase(): Promise<void> {
    this.memos = [];
    await Storage.removeItem(LOCAL_LIBRARY_KEY);
  }
}
