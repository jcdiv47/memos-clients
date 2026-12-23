// Where memos live: a Memos server, or this device. The memo store talks to one `Backend` and never to the API or
// to Storage directly, so both libraries behave the same in every screen.

import { Storage } from "nsh";
import type { MemosClient, ServerFeatures } from "../api/client";
import { Buffer } from "buffer";
import {
  ApiError,
  type Attachment,
  type Memo,
  type MemoPage,
  type MemoPatch,
  type MemoQuery,
  type MemoView,
  type AccessToken,
  type LinkMetadata,
  type NewMemo,
  type Reaction,
  type Visibility,
  memoTime,
  type Space,
  type Upload,
  type UserNotification,
} from "../api/types";
import { extractTags, matchesTag } from "../lib/markdown";
import { filterClauses, matchesFilters } from "../lib/filters";

/** The emoji offered for reactions when the instance names none (the iOS app's). */
export const DEFAULT_REACTIONS = ["👍", "❤️", "💡", "🎉", "👀", "😂", "🙏", "🌱"];

/** What the Library draws: when each memo was written, and how many there are. */
export interface Activity {
  /** Each memo's creation time, in epoch ms. */
  created: number[];
  total: number;
}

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
  /** Adds the user's reaction to a memo. */
  react(memo: string, emoji: string): Promise<Reaction>;
  /** Takes a reaction back (`memos/{uid}/reactions/{id}`). */
  unreact(reaction: string): Promise<void>;
  /** The emoji the instance offers for reactions. */
  reactionChoices(): Promise<string[]>;
  /** Sets the memos a memo links to (REFERENCE relations), exactly. */
  setLinks(memo: string, targets: string[]): Promise<void>;
  /** A link anyone can open to read the memo. */
  createShareLink(memo: string): Promise<string>;
  /** The user's notifications, newest first. */
  listNotifications(): Promise<UserNotification[]>;
  /** Marks a notification handled (archived). */
  archiveNotification(name: string): Promise<void>;
  deleteNotification(name: string): Promise<void>;
  /** Joins (or declines) the Space an invitation offers (`spaces/{id}/invitations/{id}`). */
  answerInvitation(invitation: string, accept: boolean): Promise<void>;
  /** When the user's memos were written (the Library's heatmap). */
  activity(): Promise<Activity>;
  /** Every file the user attached to a memo, newest first. */
  listAttachments(): Promise<Attachment[]>;
  /** The tags whose memos are hidden until revealed (the web's tag settings, "blur content"): exact names or patterns. */
  sensitiveTags(): Promise<string[]>;
  /** The visibility new memos start with, kept on the server; null where there is none. */
  defaultVisibility(): Promise<Visibility | null>;
  setDefaultVisibility(visibility: Visibility): Promise<void>;
  /** Whether anyone else's memos are readable here: the Everyone timeline is offered only then. */
  othersReadable(): Promise<boolean>;
  /** The user's saved views, in the server's order. Empty where the server has none (0.31, the device). */
  listViews(): Promise<MemoView[]>;
  createView(view: Omit<MemoView, "name">): Promise<MemoView>;
  /** Renames a view, or changes its emoji. */
  updateView(view: MemoView): Promise<MemoView>;
  deleteView(name: string): Promise<void>;
  /** What the server reads from a web page for its preview; null where nothing reads pages (the device). */
  linkMetadata(url: string): Promise<LinkMetadata | null>;
  /** The user's personal access tokens, newest first. */
  listAccessTokens(): Promise<AccessToken[]>;
  /** Makes a token; the secret comes back this once. `expiresInDays` 0: it never expires. */
  createAccessToken(description: string, expiresInDays: number): Promise<{ token: AccessToken; secret: string }>;
  deleteAccessToken(name: string): Promise<void>;
}

export const PAGE_SIZE = 30;

/** A string as a CEL string literal. */
export function celString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** The CEL filter of a query, for the user `creator`: everyone's memos in a Space or on the Everyone timeline, else
 * the user's own. A saved view's own filter goes last, in parentheses, as the server keeps it. */
export function celFilter(query: MemoQuery, creator: string): string {
  const parts = query.space ? [`space == ${celString(query.space)}`] : query.everyone ? [] : [`creator == ${celString(creator)}`];
  if (query.tag) parts.push(`tag in [${celString(query.tag)}]`);
  const text = query.text?.trim();
  // Each word its own clause, as the iOS app and the web search.
  if (text) for (const word of text.split(/\s+/)) parts.push(`content.contains(${celString(word)})`);
  parts.push(...filterClauses(query.filters, query.day));
  if (query.filter?.trim()) parts.push(`(${query.filter.trim()})`);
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

  /** Sends a request whose filter leaves comments out where the server lists them with memos (Memos 26.11.2): `send`
   * gets the narrowing of a filter. The server's version decides, and is asked for on each launch; rather than wait
   * for it, the request goes out beside the question as the server was last known, and again if it has changed. */
  private async topLevel<T>(send: (narrow: (filter: string) => string) => Promise<T>): Promise<T> {
    const as = ({ commentsAsMemos }: ServerFeatures) =>
      // First, so a saved view's filter stays last, as the server keeps it.
      send((filter) => (!commentsAsMemos ? filter : filter ? `parent == null && ${filter}` : "parent == null"));
    const known = this.client.rememberedFeatures();
    if (!known) return as(await this.client.features());
    const [sent, now] = await Promise.allSettled([as(known), this.client.features()]);
    if (now.status === "fulfilled" && now.value.commentsAsMemos !== known.commentsAsMemos) return as(now.value);
    if (sent.status === "rejected") throw sent.reason;
    return sent.value;
  }

  async listMemos(query: MemoQuery, pageToken: string, signal?: AbortSignal): Promise<MemoPage> {
    const response = await this.topLevel((narrow) =>
      this.client.call<{ memos?: Memo[]; nextPageToken?: string }>(
        "MemoService/ListMemos",
        {
          pageSize: PAGE_SIZE,
          pageToken,
          state: query.state,
          orderBy: "pinned desc, create_time desc",
          filter: narrow(celFilter(query, this.client.user.name)),
        },
        signal,
      ),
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
          ...(memo.createTime ? { createTime: memo.createTime } : {}),
          ...(memo.location ? { location: memo.location } : {}),
        },
        ...(memo.id ? { memoId: memo.id } : {}),
      }),
    );
  }

  async updateMemo(name: string, patch: MemoPatch): Promise<Memo> {
    const mask = Object.keys(patch).join(",");
    // Out of every Space: an empty name (JSON drops `undefined`).
    const fields = "space" in patch ? { ...patch, space: patch.space ?? "" } : patch;
    return normalizeMemo(await this.client.call<Memo>("MemoService/UpdateMemo", { memo: { name, ...fields }, updateMask: mask }));
  }

  async deleteMemo(name: string): Promise<void> {
    await this.client.call("MemoService/DeleteMemo", { name });
  }

  async linkMetadata(url: string): Promise<LinkMetadata | null> {
    return await this.client.call<LinkMetadata>("MemoService/GetLinkMetadata", { url });
  }

  async listComments(name: string): Promise<Memo[]> {
    // Memos 26.11.2 made a comment a memo with a `parent`, listed as memos are; earlier servers list them on their own.
    const asMemos = (await this.client.features()).commentsAsMemos;
    const comments = asMemos
      ? (
          await this.client.call<{ memos?: Memo[] }>("MemoService/ListMemos", {
            pageSize: 200,
            state: "NORMAL",
            filter: `parent == ${celString(name)}`,
          })
        ).memos
      : (
          await this.client.call<{ comments?: Memo[] }>("MemoService/ListMemoComments", {
            parent: name,
            pageSize: 200,
            orderBy: "create_time asc",
          })
        ).comments;
    return (comments ?? []).map(normalizeMemo).sort((a, b) => memoTime(a).localeCompare(memoTime(b)));
  }

  async createComment(parent: Pick<Memo, "name" | "visibility" | "space">, content: string): Promise<Memo> {
    const comment = { content, visibility: parent.visibility, state: "NORMAL", ...(parent.space ? { space: parent.space } : {}) };
    const created = (await this.client.features()).commentsAsMemos
      ? await this.client.call<Memo>("MemoService/CreateMemo", { memo: { ...comment, parent: parent.name } })
      : await this.client.call<Memo>("MemoService/CreateMemoComment", { parent: parent.name, comment });
    return normalizeMemo(created);
  }

  async tagCounts(space?: string): Promise<Record<string, number>> {
    const stats = await this.topLevel((narrow) => {
      const filter = narrow(space ? `space == ${celString(space)}` : "");
      return this.client.call<{ tagCounts?: Record<string, number> }>("UserService/GetUserStats", {
        name: this.client.user.name,
        ...(filter ? { filter } : {}),
      });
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

  async react(memo: string, emoji: string): Promise<Reaction> {
    return this.client.call<Reaction>("MemoService/UpsertMemoReaction", { parent: memo, reaction: { reactionType: emoji } });
  }

  async unreact(reaction: string): Promise<void> {
    await this.client.call("MemoService/DeleteMemoReaction", { name: reaction });
  }

  async reactionChoices(): Promise<string[]> {
    try {
      // Memos 26.11.1 dropped the instance's list for the whole emoji set; the app offers its own few.
      if (!(await this.client.features()).instanceReactions) return DEFAULT_REACTIONS;
      const setting = await this.client.call<{ memoRelatedSetting?: { reactions?: string[] } }>("InstanceService/GetInstanceSetting", {
        name: "instance/settings/MEMO_RELATED",
      });
      const reactions = setting.memoRelatedSetting?.reactions ?? [];
      return reactions.length > 0 ? reactions : DEFAULT_REACTIONS;
    } catch {
      return DEFAULT_REACTIONS;
    }
  }

  async setLinks(memo: string, targets: string[]): Promise<void> {
    await this.client.call("MemoService/SetMemoRelations", {
      name: memo,
      relations: targets.map((target) => ({ memo: { name: memo }, relatedMemo: { name: target }, type: "REFERENCE" })),
    });
  }

  async createShareLink(memo: string): Promise<string> {
    const share = await this.client.call<{ name?: string }>("MemoService/CreateMemoShare", { parent: memo, memoShare: {} });
    const token = (share.name ?? "").split("/").pop();
    if (!token) throw new ApiError("unknown", "The server made no share link.");
    return `${this.client.server}/memos/shares/${token}`;
  }

  async listNotifications(): Promise<UserNotification[]> {
    const response = await this.client.call<{ notifications?: UserNotification[] }>("UserService/ListUserNotifications", {
      parent: this.client.user.name,
      pageSize: 200,
    });
    return (response.notifications ?? []).slice().sort((a, b) => (b.createTime ?? "").localeCompare(a.createTime ?? ""));
  }

  async archiveNotification(name: string): Promise<void> {
    await this.client.call("UserService/UpdateUserNotification", { notification: { name, status: "ARCHIVED" }, updateMask: "status" });
  }

  async deleteNotification(name: string): Promise<void> {
    await this.client.call("UserService/DeleteUserNotification", { name });
  }

  async answerInvitation(invitation: string, accept: boolean): Promise<void> {
    await this.client.call(accept ? "SpaceService/AcceptSpaceInvitation" : "SpaceService/DeclineSpaceInvitation", { name: invitation });
  }

  async activity(): Promise<Activity> {
    const stats = await this.topLevel((narrow) => {
      const filter = narrow("");
      return this.client.call<{
        totalMemoCount?: number;
        memoCreatedTimestamps?: string[];
        memoDisplayTimestamps?: string[];
      }>("UserService/GetUserStats", { name: this.client.user.name, ...(filter ? { filter } : {}) });
    });
    // 0.31 names them for the display time.
    const times = (stats.memoCreatedTimestamps ?? stats.memoDisplayTimestamps ?? []).map((t) => Date.parse(t)).filter((t) => !Number.isNaN(t));
    return { created: times, total: stats.totalMemoCount ?? times.length };
  }

  async listAttachments(): Promise<Attachment[]> {
    const response = await this.client.call<{ attachments?: Attachment[] }>("AttachmentService/ListAttachments", { pageSize: 500 });
    return (response.attachments ?? [])
      .filter((a) => !!a.memo)
      .sort((a, b) => (b.createTime ?? "").localeCompare(a.createTime ?? ""));
  }

  async sensitiveTags(): Promise<string[]> {
    try {
      const setting = await this.client.call<{ tagsSetting?: { tags?: Record<string, { blurContent?: boolean }> } }>("UserService/GetUserSetting", {
        name: `${this.client.user.name}/settings/TAGS`,
      });
      return Object.entries(setting.tagsSetting?.tags ?? {})
        .filter(([, meta]) => meta.blurContent)
        .map(([tag]) => tag);
    } catch {
      return [];
    }
  }

  async defaultVisibility(): Promise<Visibility | null> {
    const setting = await this.client.call<{ generalSetting?: { memoVisibility?: string } }>("UserService/GetUserSetting", {
      name: `${this.client.user.name}/settings/GENERAL`,
    });
    const value = setting.generalSetting?.memoVisibility;
    return value === "PRIVATE" || value === "PROTECTED" || value === "PUBLIC" ? value : null;
  }

  async setDefaultVisibility(visibility: Visibility): Promise<void> {
    const name = `${this.client.user.name}/settings/GENERAL`;
    await this.client.call("UserService/UpdateUserSetting", {
      userSetting: { name, generalSetting: { memoVisibility: visibility } },
      updateMask: "memo_visibility",
    });
  }

  async othersReadable(): Promise<boolean> {
    const response = await this.topLevel((narrow) =>
      this.client.call<{ memos?: Memo[] }>("MemoService/ListMemos", {
        pageSize: 1,
        state: "NORMAL",
        filter: narrow(`creator != ${celString(this.client.user.name)}`),
      }),
    );
    return (response.memos ?? []).length > 0;
  }

  async listViews(): Promise<MemoView[]> {
    // Saved views came with 26.x; 0.31 has none.
    if (this.client.current.dialect !== "current") return [];
    const response = await this.client.call<{ memoViews?: MemoView[] }>("UserService/ListMemoViews", { parent: this.client.user.name });
    return (response.memoViews ?? []).map(normalizeView);
  }

  async createView(view: Omit<MemoView, "name">): Promise<MemoView> {
    if (this.client.current.dialect !== "current") throw new ApiError("unimplemented", "Saved views need Memos 26 or later.");
    return normalizeView(await this.client.call<MemoView>("UserService/CreateMemoView", { parent: this.client.user.name, memoView: view }));
  }

  async updateView(view: MemoView): Promise<MemoView> {
    return normalizeView(
      await this.client.call<MemoView>("UserService/UpdateMemoView", {
        // Without an icon, the `icon` mask resets it to the default.
        memoView: view,
        updateMask: "title,icon",
      }),
    );
  }

  async deleteView(name: string): Promise<void> {
    await this.client.call("UserService/DeleteMemoView", { name });
  }

  async listAccessTokens(): Promise<AccessToken[]> {
    const response = await this.client.call<{ personalAccessTokens?: AccessToken[] }>("UserService/ListPersonalAccessTokens", {
      parent: this.client.user.name,
      pageSize: 100,
    });
    return (response.personalAccessTokens ?? []).slice().sort((a, b) => (b.createTime ?? "").localeCompare(a.createTime ?? ""));
  }

  async createAccessToken(description: string, expiresInDays: number): Promise<{ token: AccessToken; secret: string }> {
    const response = await this.client.call<{ personalAccessToken?: AccessToken; token?: string }>("UserService/CreatePersonalAccessToken", {
      parent: this.client.user.name,
      description,
      ...(expiresInDays > 0 ? { expiresInDays } : {}),
    });
    if (!response.personalAccessToken || !response.token) throw new ApiError("unknown", "The server made no token.");
    return { token: response.personalAccessToken, secret: response.token };
  }

  async deleteAccessToken(name: string): Promise<void> {
    await this.client.call("UserService/DeletePersonalAccessToken", { name });
  }

  async listSpaces(): Promise<Space[]> {
    if (this.client.current.dialect !== "current") return [];
    const response = await this.client.call<{ spaces?: Space[] }>("SpaceService/ListSpaces", { pageSize: 100 });
    return response.spaces ?? [];
  }
}

/** A view as the app keeps it: Connect's JSON leaves out an empty filter. */
function normalizeView(raw: MemoView): MemoView {
  return { ...raw, title: raw.title ?? "", filter: raw.filter ?? "" };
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
  // ISO times order as plain text; `localeCompare` would normalize both for the same answer.
  const x = memoTime(a);
  const y = memoTime(b);
  return x === y ? 0 : x < y ? 1 : -1;
}

/** Whether a memo answers a query. */
export function matchesQuery(memo: Memo, query: MemoQuery): boolean {
  if (memo.parent) return false;
  if (memo.state !== query.state) return false;
  if (query.space && memo.space !== query.space) return false;
  if (query.tag && !(memo.tags ?? []).some((tag) => matchesTag(tag, query.tag!))) return false;
  const text = query.text?.trim().toLowerCase();
  if (text) {
    const content = memo.content.toLowerCase();
    if (!text.split(/\s+/).every((word) => content.includes(word))) return false;
  }
  return matchesFilters(memo, query.filters, query.day);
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
      ...(input.location ? { location: input.location } : {}),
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
  async linkMetadata(): Promise<LinkMetadata | null> {
    // Nothing on the device reads web pages.
    return null;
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

  async react(): Promise<Reaction> {
    throw new ApiError("unimplemented", "Reactions need a server.");
  }

  async unreact(): Promise<void> {
    throw new ApiError("unimplemented", "Reactions need a server.");
  }

  async reactionChoices(): Promise<string[]> {
    return [];
  }

  async setLinks(): Promise<void> {
    throw new ApiError("unimplemented", "Linking memos needs a server.");
  }

  async createShareLink(): Promise<string> {
    throw new ApiError("unimplemented", "Share links need a server.");
  }

  async listNotifications(): Promise<UserNotification[]> {
    return [];
  }

  async archiveNotification(): Promise<void> {}

  async deleteNotification(): Promise<void> {}

  async answerInvitation(): Promise<void> {
    throw new ApiError("unimplemented", "Spaces need a server.");
  }

  async activity(): Promise<Activity> {
    const memos = (await this.all()).filter((m) => m.state === "NORMAL" && !m.parent);
    const created = memos.map((m) => Date.parse(m.createTime ?? "")).filter((t) => !Number.isNaN(t));
    return { created, total: memos.length };
  }

  async listAttachments(): Promise<Attachment[]> {
    return [];
  }

  async sensitiveTags(): Promise<string[]> {
    return [];
  }

  async defaultVisibility(): Promise<Visibility | null> {
    return null;
  }

  async setDefaultVisibility(): Promise<void> {}

  async othersReadable(): Promise<boolean> {
    return false;
  }

  async listViews(): Promise<MemoView[]> {
    return [];
  }

  async createView(): Promise<MemoView> {
    throw new ApiError("unimplemented", "Saved views need a server.");
  }

  async updateView(): Promise<MemoView> {
    throw new ApiError("unimplemented", "Saved views need a server.");
  }

  async deleteView(): Promise<void> {}

  async listAccessTokens(): Promise<AccessToken[]> {
    return [];
  }

  async createAccessToken(): Promise<{ token: AccessToken; secret: string }> {
    throw new ApiError("unimplemented", "Access tokens need a server.");
  }

  async deleteAccessToken(): Promise<void> {}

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
