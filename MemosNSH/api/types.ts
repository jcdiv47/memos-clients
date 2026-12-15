// The Memos API's messages, as Connect's JSON encoding spells them (camelCase fields, enums as names,
// timestamps as RFC 3339 strings). Only the fields the app reads or writes are typed.

/** Who can read a memo: only its author, everyone signed in, anyone, or the members of its Space. */
export type Visibility = "PRIVATE" | "PROTECTED" | "PUBLIC" | "SPACE";

/** A memo's lifecycle: in the timeline, or archived. */
export type MemoState = "NORMAL" | "ARCHIVED";

/** A memo or a comment (a memo with a `parent`). */
export interface Memo {
  /** `memos/{uid}`: the memo's identity everywhere in the app. */
  name: string;
  /** `users/{username}`. */
  creator: string;
  content: string;
  visibility: Visibility;
  state: MemoState;
  pinned?: boolean;
  /** The memo it comments on, for a comment. */
  parent?: string;
  tags?: string[];
  snippet?: string;
  createTime?: string;
  updateTime?: string;
  /** When the memo is shown as written (servers that have it; else `createTime`). */
  displayTime?: string;
  attachments?: Attachment[];
  reactions?: Reaction[];
  relations?: MemoRelation[];
  property?: MemoProperty;
  location?: MemoLocation;
  /** `spaces/{id}` on servers with Spaces. */
  space?: string;
}

export interface MemoProperty {
  title?: string;
  hasLink?: boolean;
  hasCode?: boolean;
  hasTaskList?: boolean;
  hasIncompleteTasks?: boolean;
}

export interface Attachment {
  /** `attachments/{uid}`. */
  name: string;
  /** The memo it belongs to (`memos/{uid}`), when it is attached to one (the Library's list). */
  memo?: string;
  filename: string;
  type: string;
  size?: string | number;
  externalLink?: string;
  createTime?: string;
}

export interface Reaction {
  name?: string;
  creator: string;
  reactionType: string;
}

export interface MemoRelation {
  memo: { name: string; snippet?: string };
  relatedMemo: { name: string; snippet?: string };
  /** Only `REFERENCE` since Memos 26.11.2; earlier servers also listed a comment's `COMMENT` relation. */
  type: "REFERENCE" | string;
}

export interface User {
  /** `users/{username}`. */
  name: string;
  username: string;
  displayName?: string;
  email?: string;
  avatarUrl?: string;
  role?: string;
}

export interface UserStats {
  totalMemoCount?: number;
  tagCounts?: Record<string, number>;
  pinnedMemos?: string[];
}

/** A shared place for memos (Memos 26.x): its members read the memos of `SPACE` visibility in it. */
export interface Space {
  /** `spaces/{id}`. */
  name: string;
  title: string;
  description?: string;
  icon?: { emoji?: string; lucide?: string };
  currentUserRole?: string;
  memberCount?: number;
}

export interface InstanceProfile {
  version?: string;
  owner?: string;
  mode?: string;
  instanceUrl?: string;
}

/** Which API a server speaks: Memos 26.x serves `memos.api`, 0.31 serves `memos.api.v1`. */
export type Dialect = "current" | "v1";

/** A quick filter of search (and the Library's day): what kind of memos to keep. */
export type MemoFilter = "openTasks" | "tasks" | "links" | "code" | "files" | "pinned" | "week";

/** Something that happened to the user (Memos' Inbox). */
export interface UserNotification {
  /** `users/{user}/notifications/{id}`. */
  name: string;
  sender?: string;
  senderUser?: User;
  type: "MEMO_COMMENT" | "MEMO_MENTION" | "SPACE_INVITATION" | string;
  status?: "UNREAD" | "ARCHIVED" | string;
  createTime?: string;
  memoComment?: { memo?: string; relatedMemo?: string; memoSnippet?: string; relatedMemoSnippet?: string };
  memoMention?: { memo?: string; relatedMemo?: string; memoSnippet?: string; relatedMemoSnippet?: string };
  spaceInvitation?: { spaceInvitation?: string; space?: Space; role?: string; state?: "PENDING" | "ACCEPTED" | string };
}

/** The app's question to a timeline: which memos, in which order. */
export interface MemoQuery {
  state: MemoState;
  /** Memos in this Space (`spaces/{id}`), everyone's there; without it, the user's own memos in every Space. */
  space?: string;
  /** Memos with this tag (or one of its sub-tags). */
  tag?: string;
  /** Memos whose content contains this text, ignoring case. */
  text?: string;
  /** Kinds of memos to keep (all of them). */
  filters?: MemoFilter[];
  /** Memos written on this local day (`YYYY-MM-DD`). */
  day?: string;
  /** Outside a Space: everyone's memos the user can read, not only their own (the Everyone timeline). */
  everyone?: boolean;
  /** A saved view's CEL filter, as written on the server (by the web or this app): the server's to evaluate. */
  filter?: string;
}

/** A saved view: a named filter of memos (`users/{user}/views/{view}`), shared with the web. */
export interface MemoView {
  name: string;
  title: string;
  /** A CEL filter, the grammar of ListMemos' `filter`. */
  filter: string;
  icon?: { emoji?: string };
}

/** A personal access token (`users/{user}/personalAccessTokens/{id}`): a long-lived key for scripts and other apps. */
export interface AccessToken {
  name: string;
  description?: string;
  createTime?: string;
  /** Unset: it never expires. */
  expireTime?: string;
  lastUseTime?: string;
}

export interface MemoPage {
  memos: Memo[];
  /** Empty when there are no more pages. */
  nextPageToken: string;
}

/** Where a memo was written: a name for it (or its coordinates) and the coordinates. */
export interface MemoLocation {
  placeholder?: string;
  latitude?: number;
  longitude?: number;
}

/** What an edit of a memo changes. */
export type MemoPatch = Partial<Pick<Memo, "content" | "visibility" | "pinned" | "state" | "space" | "location">>;

/** The fields a new memo starts with. */
export interface NewMemo {
  content: string;
  visibility: Visibility;
  /** The Space it goes into. */
  space?: string;
  /** Files uploaded for it (`Backend.uploadAttachment`). */
  attachments?: Attachment[];
  /** Where it was written. */
  location?: MemoLocation;
  /** The id the app chose (`memos/{id}`), so sending it again finds the memo the first send made. */
  id?: string;
  /** When it was written, for a memo sent after it was written (from the outbox). */
  createTime?: string;
}

/** What the server read from a web page, for its preview (`GetLinkMetadata`). */
export interface LinkMetadata {
  url: string;
  title?: string;
  description?: string;
  /** The page's picture (its `og:image`), an absolute URL. */
  image?: string;
}

/** A file to upload: its name, media type and bytes. */
export interface Upload {
  filename: string;
  type: string;
  bytes: Uint8Array;
}

/** A failure the UI can explain, by `code`. */
export class ApiError extends Error {
  constructor(
    /** Connect's code (`unauthenticated`, `not_found`, `unavailable`, ...), or `network`. */
    readonly code: string,
    message: string,
    /** The HTTP status, when there was a response. */
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The time a memo is shown at. */
export function memoTime(memo: Memo): string {
  return memo.displayTime ?? memo.createTime ?? memo.updateTime ?? "";
}
