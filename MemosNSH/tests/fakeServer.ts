// A Memos 26.x server for headless tests (26.11.3 unless `version` names an earlier one): Connect JSON routes over an in-memory library, so tests take a user's
// steps against the real client, store and pages without a network.

import type { StubRequest, StubResponse } from "nsh/test";

export const SERVER = "https://memos.test";
const PKG = `${SERVER}/memos.api`;

interface FakeMemo {
  name: string;
  creator: string;
  content: string;
  visibility: string;
  state: string;
  pinned: boolean;
  tags: string[];
  createTime: string;
  updateTime: string;
  parent?: string;
  space?: string;
  attachments?: FakeAttachment[];
  reactions?: { name: string; creator: string; reactionType: string }[];
  relations?: { memo: { name: string }; relatedMemo: { name: string }; type: string }[];
  location?: { placeholder?: string; latitude?: number; longitude?: number };
}

interface FakeNotification {
  name: string;
  sender: string;
  senderUser?: { name: string; username: string; displayName?: string };
  type: string;
  status: string;
  createTime: string;
  memoComment?: { memo: string; relatedMemo: string; memoSnippet?: string };
  spaceInvitation?: { spaceInvitation: string; space: { name: string; title: string }; state: string };
}

interface FakeAttachment {
  name: string;
  filename: string;
  type: string;
  size: string;
}

type Request = StubRequest;
type Route = (req: Request) => StubResponse;

function tagsOf(content: string): string[] {
  return [...new Set([...content.matchAll(/(?<![\p{L}\p{N}_])#([\p{L}\p{N}_/-]+)/gu)].map((m) => m[1]))];
}

export interface FakeServerOptions {
  /** Seed memos, newest first: their content, or the content with fields of their own (`space`, `creator`). */
  memos?: (string | (Partial<FakeMemo> & { content: string }))[];
  /** The Spaces the user belongs to. */
  spaces?: { name: string; title: string; icon?: { emoji?: string } }[];
  /** The password `you` signs in with. */
  password?: string;
  /** Fail ListMemos with this Connect code, until the test clears `control.failList`. */
  failList?: string;
  /** The user's notifications. */
  notifications?: FakeNotification[];
  /** Tags whose memos are hidden until revealed (TAGS setting, blur content). */
  sensitiveTags?: string[];
  /** The account's default visibility on the server (GENERAL setting). */
  defaultVisibility?: string;
  /** The user's saved views. */
  views?: { name: string; title: string; filter: string; icon?: { emoji?: string } }[];
  /** The web pages the server can read for link previews, by address; any other address is refused. */
  pages?: Record<string, { title?: string; description?: string; image?: string }>;
  /** The identity providers the server offers for signing in (OAuth 2); an answer's code `code-ok` signs in as
   * `you`. */
  identityProviders?: { name: string; title: string; authUrl?: string; clientId?: string; scopes?: string[] }[];
  /** The server has passwords turned off (GENERAL setting). */
  disallowPasswordAuth?: boolean;
  /** The version the server reports (`26.11.3`). Before 26.11.2 comments have their own API and are never listed
   * with memos; before 26.11.1 the instance names its reaction emoji. */
  version?: string;
  /** The instance URL the server is configured with; from 26.11.3 SSO then takes only its `/auth/callback`. */
  instanceUrl?: string;
  /** The user's personal access tokens. */
  tokens?: { name: string; description?: string; createTime?: string; expireTime?: string; lastUseTime?: string }[];
}

/** The fake server's routes, and its state for assertions. */
export function fakeServer(options: FakeServerOptions = {}) {
  const password = options.password ?? "memos-dev";
  const version = options.version ?? "26.11.3";
  const [major, minor, patch] = version.split(".").map(Number);
  const atLeast = (p: number) => major > 26 || (major === 26 && (minor > 11 || (minor === 11 && patch >= p)));
  /** Memos 26.11.2: a comment is a memo with a `parent`, listed and counted with memos unless filtered out. */
  const commentsAsMemos = atLeast(2);
  let counter = 0;
  const now = Date.parse("2026-12-07T08:00:00Z");
  const memos: FakeMemo[] = (options.memos ?? []).map((seed, i) => {
    const time = new Date(now - (i + 1) * 3600_000).toISOString();
    const fields = typeof seed === "string" ? { content: seed } : seed;
    return {
      name: `memos/seed${i}`,
      creator: "users/you",
      visibility: "PRIVATE",
      state: "NORMAL",
      pinned: false,
      tags: tagsOf(fields.content),
      createTime: time,
      updateTime: time,
      ...fields,
    };
  });
  const calls: string[] = [];
  /** The last request body of each method, for assertions. */
  const requests: Record<string, any> = {};
  const notifications: FakeNotification[] = [...(options.notifications ?? [])];
  const spaces = [...(options.spaces ?? [])];
  /** The account's default visibility on the server; none until the app sets one. */
  let generalVisibility: string | undefined = options.defaultVisibility;

  /** Switches a test flips while the app runs. */
  const control = { failMore: false, failUpdates: false, /** No request reaches the server: each fails as offline. */ offline: false,
    /** ListMemos fails with this Connect code (`failList` to start with). */ failList: options.failList,
    /** Updates are refused for good (a rule of the server's). */ refuseUpdates: false };
  const views = [...(options.views ?? [])];
  const tokens = [...(options.tokens ?? [])];
  /** Files uploaded, attached or not. */
  const attachments: FakeAttachment[] = [];
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}): StubResponse => ({
    status,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const error = (code: string, message: string, status: number) => json({ code, message }, status);
  /** A method a later Memos removed, as Connect answers for one it doesn't serve. */
  const removed = (method: string) => error("unimplemented", `memos.api.MemoService.${method} is not implemented`, 404);
  const authed = (req: Request) => (req.headers.authorization ?? req.headers.Authorization ?? "") === "Bearer token-1";
  const body = (req: Request) => (req.body ? (JSON.parse(req.body) as Record<string, any>) : {});
  const route = (method: string, handler: Route, auth = true): Record<string, Route> => ({
    [`POST ${PKG}.${method}`]: (req: Request) => {
      if (control.offline) return { error: "The Internet connection appears to be offline." };
      calls.push(method);
      requests[method] = req.body ? JSON.parse(req.body) : {};
      if (auth && !authed(req)) return error("unauthenticated", "not signed in", 401);
      return handler(req);
    },
  });
  /** Whether a list or count whose filter is `filter` takes `m`: before 26.11.2 never a comment; from it, comments
   * unless the filter says `parent == null`, and only one memo's with `parent == "memos/…"`. */
  const parentMatches = (m: FakeMemo, filter: string) => {
    if (!commentsAsMemos) return !m.parent;
    const parent = /parent == "([^"]+)"/.exec(filter)?.[1];
    if (parent) return m.parent === parent;
    return !filter.includes("parent == null") || !m.parent;
  };
  // As Connect's JSON does, leave out fields at their default (a memo of only files has no `content`).
  const wire = (m: FakeMemo) => (m.content ? m : (({ content: _, ...rest }) => rest)(m));
  const ordered = () =>
    memos
      .slice()
      .sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.createTime.localeCompare(a.createTime)));

  const routes = {
    ...route(
      "InstanceService/GetInstanceProfile",
      () => json({ version, ...(options.instanceUrl ? { instanceUrl: options.instanceUrl } : {}) }),
      false,
    ),
    ...route(
      "AuthService/SignIn",
      (req) => {
        const sso = body(req).ssoCredentials;
        if (sso) {
          const known = (options.identityProviders ?? []).some((p) => p.name === sso.identityProvider);
          // Memos 26.11.3 takes only the instance URL's callback when one is configured.
          if (options.instanceUrl && atLeast(3) && sso.redirectUri !== `${options.instanceUrl}/auth/callback`) {
            return error("invalid_argument", `redirect_uri must be ${options.instanceUrl}/auth/callback`, 400);
          }
          if (!known || sso.code !== "code-ok" || !sso.codeVerifier || sso.redirectUri !== "memos://auth/callback") {
            return error("invalid_argument", "failed to exchange token", 400);
          }
        } else if (options.disallowPasswordAuth) {
          return error("permission_denied", "password signin is not allowed", 403);
        }
        const credentials = sso ? { username: "you", password } : (body(req).passwordCredentials ?? {});
        if (credentials.username !== "you" || credentials.password !== password) {
          return error("unauthenticated", "invalid credentials", 401);
        }
        return json(
          {
            user: { name: "users/you", username: "you", displayName: "You" },
            accessToken: "token-1",
            accessTokenExpireTime: new Date(Date.now() + 3600_000).toISOString(),
          },
          200,
          { "set-cookie": "memos_refresh=refresh-1; Path=/; HttpOnly" },
        );
      },
      false,
    ),
    ...route("AuthService/GetCurrentUser", () => json({ user: { name: "users/you", username: "you", displayName: "You" } })),
    ...route("AuthService/SignOut", () => json({})),
    ...route("MemoService/ListMemos", (req) => {
      if (control.failList) return error(control.failList, "the database is unavailable", 503);
      const b = body(req);
      if (b.pageToken && control.failMore) return error("unavailable", "the database is unavailable", 503);
      const filter = String(b.filter ?? "");
      const tag = /tag in \["([^"]+)"\]/.exec(filter)?.[1];
      const creator = /creator == "([^"]+)"/.exec(filter)?.[1];
      const notCreator = /creator != "([^"]+)"/.exec(filter)?.[1];
      const space = /space == "([^"]+)"/.exec(filter)?.[1];
      const words = [...filter.matchAll(/content\.contains\("([^"]*)"\)/g)].map((m) => m[1].toLowerCase());
      const after = Number(/created_ts > (\d+)/.exec(filter)?.[1] ?? 0) * 1000;
      const from = Number(/created_ts >= (\d+)/.exec(filter)?.[1] ?? 0) * 1000;
      const until = Number(/created_ts < (\d+)/.exec(filter)?.[1] ?? 0) * 1000;
      const property = (m: FakeMemo) => {
        const content = m.content ?? "";
        return {
          tasks: /^\s*[-*] \[[ xX]\]/m.test(content),
          openTasks: /^\s*[-*] \[ \]/m.test(content),
          links: /https?:\/\//.test(content),
          code: /`/.test(content),
        };
      };
      const list = ordered().filter(
        (m) =>
          parentMatches(m, filter) &&
          m.state === (b.state ?? "NORMAL") &&
          // Someone else's private memo is never listed to you.
          (m.creator === "users/you" || m.visibility !== "PRIVATE") &&
          (!creator || m.creator === creator) &&
          (!notCreator || m.creator !== notCreator) &&
          (!space || m.space === space) &&
          (!tag || (m.tags ?? []).some((t) => t === tag || t.startsWith(`${tag}/`))) &&
          words.every((w) => (m.content ?? "").toLowerCase().includes(w)) &&
          (!filter.includes("has_incomplete_tasks") || property(m).openTasks) &&
          (!filter.includes("has_task_list") || property(m).tasks) &&
          (!filter.includes("has_link") || property(m).links) &&
          (!filter.includes("has_code") || property(m).code) &&
          (!filter.includes("has_attachments") || (m.attachments ?? []).length > 0) &&
          (!/(^| )pinned( |$)/.test(filter) || m.pinned) &&
          (!after || Date.parse(m.createTime) > after) &&
          (!from || Date.parse(m.createTime) >= from) &&
          (!until || Date.parse(m.createTime) < until),
      );
      const start = Number(b.pageToken || 0);
      const size = Number(b.pageSize || 30);
      const page = list.slice(start, start + size);
      return json({ memos: page.map(wire), nextPageToken: start + size < list.length ? String(start + size) : "" });
    }),
    ...route("MemoService/GetLinkMetadata", (req) => {
      const url = String(body(req).url ?? "");
      const page = options.pages?.[url];
      if (!page) return error("invalid_argument", `failed to fetch link metadata: ${url}`, 400);
      return json({ url, ...page });
    }),
    ...route("MemoService/GetMemo", (req) => {
      const memo = memos.find((m) => m.name === body(req).name);
      return memo ? json(memo) : error("not_found", "memo not found", 404);
    }),
    ...route("MemoService/CreateMemo", (req) => {
      const request = body(req);
      const input = request.memo ?? {};
      const time = input.createTime ?? new Date(now + ++counter * 1000).toISOString();
      const name = request.memoId ? `memos/${request.memoId}` : `memos/new${counter}`;
      if (memos.some((m) => m.name === name)) return error("already_exists", `memo with ID "${request.memoId}" already exists`, 409);
      const memo: FakeMemo = {
        name,
        creator: "users/you",
        content: input.content,
        visibility: input.visibility ?? "PRIVATE",
        space: input.space,
        state: "NORMAL",
        pinned: false,
        tags: tagsOf(input.content ?? ""),
        createTime: time,
        updateTime: time,
        attachments: (input.attachments ?? []).map((a: { name: string }) => attachments.find((f) => f.name === a.name)!).filter(Boolean),
        ...(input.location ? { location: input.location } : {}),
      };
      if (input.parent) {
        if (!commentsAsMemos) return error("invalid_argument", "parent is output only", 400);
        // As Memos 26.x: a Space's audience needs the Space.
        if (memo.visibility === "SPACE" && !memo.space) return error("invalid_argument", "SPACE visibility requires a space", 400);
        memo.parent = input.parent;
      }
      memos.push(memo);
      return json(memo);
    }),
    ...route("AttachmentService/CreateAttachment", (req) => {
      const input = body(req).attachment ?? {};
      if (!input.content) return error("invalid_argument", "content is required", 400);
      const attachment: FakeAttachment = {
        name: `attachments/up${++counter}`,
        filename: input.filename,
        type: input.type,
        size: String(Math.floor((String(input.content).length * 3) / 4)),
      };
      attachments.push(attachment);
      return json(attachment);
    }),
    ...route("AttachmentService/DeleteAttachment", (req) => {
      const at = attachments.findIndex((a) => a.name === body(req).name);
      if (at >= 0) attachments.splice(at, 1);
      return json({});
    }),
    ...route("MemoService/SetMemoAttachments", (req) => {
      const b = body(req);
      const memo = memos.find((m) => m.name === b.name);
      if (!memo) return error("not_found", "memo not found", 404);
      memo.attachments = (b.attachments ?? []).map((a: { name: string }) => attachments.find((f) => f.name === a.name)!).filter(Boolean);
      return json({});
    }),
    ...route("MemoService/UpdateMemo", (req) => {
      // Slow enough that a test's second change goes out before the first is refused, even on a busy CI runner
      // (300 ms was not: the first refusal landed before the second press).
      if (control.failUpdates) return { ...error("unavailable", "the database is unavailable", 503), delay: 2000 };
      if (control.refuseUpdates) return error("permission_denied", "edits are turned off on this server", 403);
      const b = body(req);
      const memo = memos.find((m) => m.name === b.memo?.name);
      if (!memo) return error("not_found", "memo not found", 404);
      for (const field of String(b.updateMask).split(",")) {
        (memo as any)[field] = field === "space" && !b.memo[field] ? undefined : b.memo[field];
      }
      if (memo.visibility === "SPACE" && !memo.space) return error("invalid_argument", "SPACE visibility requires a space", 400);
      memo.tags = tagsOf(memo.content);
      memo.updateTime = new Date().toISOString();
      return json(memo);
    }),
    ...route("MemoService/DeleteMemo", (req) => {
      const at = memos.findIndex((m) => m.name === body(req).name);
      if (at >= 0) memos.splice(at, 1);
      return json({});
    }),
    ...route("MemoService/ListMemoComments", (req) =>
      commentsAsMemos ? removed("ListMemoComments") : json({ comments: memos.filter((m) => m.parent === body(req).parent) }),
    ),
    ...route("MemoService/CreateMemoComment", (req) => {
      if (commentsAsMemos) return removed("CreateMemoComment");
      const b = body(req);
      // As Memos 26.x: a Space's audience needs the Space.
      if (b.comment?.visibility === "SPACE" && !b.comment?.space) return error("invalid_argument", "SPACE visibility requires a space", 400);
      const comment: FakeMemo = {
        name: `memos/comment${++counter}`,
        creator: "users/you",
        content: b.comment?.content ?? "",
        visibility: b.comment?.visibility ?? "PRIVATE",
        space: b.comment?.space,
        state: "NORMAL",
        pinned: false,
        tags: [],
        createTime: new Date(now + counter * 1000).toISOString(),
        updateTime: new Date(now + counter * 1000).toISOString(),
        parent: b.parent,
      };
      memos.push(comment);
      return json(comment);
    }),
    ...route("SpaceService/ListSpaces", () => json({ spaces })),
    ...route("MemoService/UpsertMemoReaction", (req) => {
      const b = body(req);
      const memo = memos.find((m) => m.name === b.parent);
      if (!memo) return error("not_found", "memo not found", 404);
      const reaction = { name: `${memo.name}/reactions/r${++counter}`, creator: "users/you", reactionType: b.reaction?.reactionType };
      memo.reactions = [...(memo.reactions ?? []), reaction];
      return json(reaction);
    }),
    ...route("MemoService/DeleteMemoReaction", (req) => {
      const name = body(req).name;
      for (const m of memos) m.reactions = (m.reactions ?? []).filter((r) => r.name !== name);
      return json({});
    }),
    ...route(
      "InstanceService/GetInstanceSetting",
      (req) =>
        body(req).name === "instance/settings/GENERAL"
          ? json({ name: "instance/settings/GENERAL", generalSetting: { disallowPasswordAuth: !!options.disallowPasswordAuth } })
          : atLeast(1)
            ? error("invalid_argument", "invalid instance setting name", 400)
            : json({ name: "instance/settings/MEMO_RELATED", memoRelatedSetting: { reactions: ["👍", "🎉", "🌱"] } }),
      false,
    ),
    ...route(
      "IdentityProviderService/ListIdentityProviders",
      () =>
        json({
          identityProviders: (options.identityProviders ?? []).map((p) => ({
            name: p.name,
            type: "OAUTH2",
            title: p.title,
            config: { oauth2Config: { clientId: p.clientId ?? "client-1", authUrl: p.authUrl ?? "https://idp.example/authorize", scopes: p.scopes ?? ["openid", "profile"] } },
          })),
        }),
      false,
    ),
    ...route("MemoService/SetMemoRelations", (req) => {
      const b = body(req);
      const memo = memos.find((m) => m.name === b.name);
      if (!memo) return error("not_found", "memo not found", 404);
      const refs = (b.relations ?? []) as { relatedMemo: { name: string } }[];
      // Both sides list the link, as the server's memos do.
      for (const m of memos) m.relations = (m.relations ?? []).filter((r) => r.memo.name !== memo.name);
      for (const ref of refs) {
        const relation = { memo: { name: memo.name }, relatedMemo: { name: ref.relatedMemo.name }, type: "REFERENCE" };
        memo.relations = [...(memo.relations ?? []), relation];
        const target = memos.find((m) => m.name === ref.relatedMemo.name);
        if (target) target.relations = [...(target.relations ?? []), relation];
      }
      return json({});
    }),
    ...route("MemoService/CreateMemoShare", (req) => json({ name: `${body(req).parent}/shares/share-token-1` })),
    ...route("UserService/ListUserNotifications", () => json({ notifications })),
    ...route("UserService/UpdateUserNotification", (req) => {
      const b = body(req);
      const n = notifications.find((x) => x.name === b.notification?.name);
      if (!n) return error("not_found", "notification not found", 404);
      n.status = b.notification.status;
      return json(n);
    }),
    ...route("UserService/DeleteUserNotification", (req) => {
      const at = notifications.findIndex((x) => x.name === body(req).name);
      if (at >= 0) notifications.splice(at, 1);
      return json({});
    }),
    ...route("SpaceService/AcceptSpaceInvitation", (req) => {
      const n = notifications.find((x) => x.spaceInvitation?.spaceInvitation === body(req).name);
      if (n?.spaceInvitation) {
        n.spaceInvitation.state = "ACCEPTED";
        spaces.push(n.spaceInvitation.space);
      }
      return json({});
    }),
    ...route("SpaceService/DeclineSpaceInvitation", () => json({})),
    ...route("AttachmentService/ListAttachments", () => {
      const listed: (FakeAttachment & { memo: string })[] = [];
      for (const m of memos) for (const a of m.attachments ?? []) listed.push({ ...a, memo: m.name });
      return json({ attachments: listed });
    }),
    ...route("UserService/GetUserSetting", (req) => {
      const name = String(body(req).name);
      if (name.endsWith("/TAGS")) {
        const tags: Record<string, { blurContent: boolean }> = {};
        for (const t of options.sensitiveTags ?? []) tags[t] = { blurContent: true };
        return json({ name, tagsSetting: { tags } });
      }
      return json({ name, generalSetting: generalVisibility ? { memoVisibility: generalVisibility } : {} });
    }),
    ...route("UserService/UpdateUserSetting", (req) => {
      const b = body(req);
      generalVisibility = b.userSetting?.generalSetting?.memoVisibility ?? generalVisibility;
      return json(b.userSetting ?? {});
    }),
    ...route("UserService/ListMemoViews", () => json({ memoViews: views })),
    ...route("UserService/CreateMemoView", (req) => {
      const b = body(req);
      const view = { ...b.memoView, name: `${b.parent}/views/view-${++counter}` };
      views.push(view);
      return json(view);
    }),
    ...route("UserService/UpdateMemoView", (req) => {
      const input = body(req).memoView;
      const view = views.find((v) => v.name === input.name);
      if (!view) return error("not_found", "view not found", 404);
      view.title = input.title;
      if (input.icon) view.icon = input.icon;
      else delete view.icon;
      return json(view);
    }),
    ...route("UserService/DeleteMemoView", (req) => {
      const at = views.findIndex((v) => v.name === body(req).name);
      if (at >= 0) views.splice(at, 1);
      return json({});
    }),
    ...route("UserService/ListPersonalAccessTokens", () => json({ personalAccessTokens: tokens })),
    ...route("UserService/CreatePersonalAccessToken", (req) => {
      const b = body(req);
      const created = new Date(now).toISOString();
      const token = {
        name: `${b.parent}/personalAccessTokens/pat-${++counter}`,
        description: b.description,
        createTime: created,
        ...(b.expiresInDays ? { expireTime: new Date(now + b.expiresInDays * 86_400_000).toISOString() } : {}),
      };
      tokens.push(token);
      return json({ personalAccessToken: token, token: `memos_pat_secret${counter}` });
    }),
    ...route("UserService/DeletePersonalAccessToken", (req) => {
      const at = tokens.findIndex((t) => t.name === body(req).name);
      if (at >= 0) tokens.splice(at, 1);
      return json({});
    }),
    ...route("UserService/GetUserStats", (req) => {
      const filter = String(body(req).filter ?? "");
      const space = /space == "([^"]+)"/.exec(filter)?.[1];
      const tagCounts: Record<string, number> = {};
      const mine = memos.filter((m) => m.state === "NORMAL" && parentMatches(m, filter) && m.creator === "users/you");
      for (const m of mine) if (!space || m.space === space) for (const t of m.tags ?? []) tagCounts[t] = (tagCounts[t] ?? 0) + 1;
      return json({ name: "users/you/stats", tagCounts, totalMemoCount: mine.length, memoCreatedTimestamps: mine.map((m) => m.createTime) });
    }),
  };

  return {
    routes,
    memos,
    attachments,
    notifications,
    views,
    tokens,
    requests,
    control,
    /** The methods the app called, in order. */
    calls,
    /** The app's storage after signing in, to open a test already signed in. */
    signedInStorage(): Record<string, string> {
      return {
        mode: "server",
        session: JSON.stringify({
          server: SERVER,
          dialect: "current",
          user: { name: "users/you", username: "you", displayName: "You" },
          accessToken: "token-1",
          accessTokenExpiry: Date.now() + 3600_000,
          refreshToken: "refresh-1",
        }),
      };
    },
  };
}
