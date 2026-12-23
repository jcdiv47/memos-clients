// The Connect client for one Memos instance, over Connect's JSON encoding (`POST /<package>.<Service>/<Method>`).
//
// It speaks both APIs the app supports: Memos 26.x (`memos.api`) and 0.31 (`memos.api.v1`), translating the few
// fields 0.31 named differently, as `MemosKit/Sources/MemosAPI/ServerDialect.swift` does for the iOS app (`swift-ios` branch). Sessions
// follow the web client: a short-lived access token, refreshed through the `memos_refresh` cookie before it expires
// and once more when a call comes back `unauthenticated`. A personal access token stands in for the access token and
// is never refreshed.

import { ApiError, type Dialect, type InstanceProfile, type User } from "./types";

/** The credentials of a signed-in account. Kept on the device by the session store. */
export interface Session {
  /** The instance's address, normalized (`https://memos.example.com`, no trailing slash). */
  server: string;
  dialect: Dialect;
  user: User;
  accessToken: string;
  /** When the access token expires, in ms since the epoch; `null` for a personal access token. */
  accessTokenExpiry: number | null;
  /** The `memos_refresh` cookie's value, when the server set one (password sign-in). */
  refreshToken: string | null;
  /** What the server said of itself when last asked, so a launch need not wait for it to say so again. */
  profile?: Pick<InstanceProfile, "version" | "instanceUrl">;
}

/** How long before its stated expiry a token is refreshed, for clock skew. */
const EXPIRY_MARGIN_MS = 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
const REFRESH_COOKIE = "memos_refresh";

const PACKAGES: Record<Dialect, string> = { current: "memos.api", v1: "memos.api.v1" };

/** Request fields 0.31 named differently, by `Service/Method`. */
function toV1Request(method: string, body: Record<string, unknown>): Record<string, unknown> {
  const json = { ...body };
  const rename = (from: string, to: string) => {
    if (from in json) {
      json[to] = json[from];
      delete json[from];
    }
  };
  switch (method) {
    case "MemoService/UpsertMemoReaction":
      // 0.31's reaction names the memo it is on.
      if (json.reaction && typeof json.reaction === "object") json.reaction = { ...(json.reaction as object), contentId: json.parent };
      rename("parent", "name");
      break;
    case "MemoService/CreateMemoComment":
    case "MemoService/ListMemoComments":
    case "MemoService/ListMemoReactions":
    case "MemoService/ListMemoRelations":
    case "MemoService/ListMemoAttachments":
      rename("parent", "name");
      break;
    case "UserService/UpdateUserSetting":
      rename("userSetting", "setting");
      break;
    default:
      break;
  }
  return json;
}

/** Response fields 0.31 named differently, by `Service/Method`. */
function fromV1Response(method: string, body: Record<string, unknown>): Record<string, unknown> {
  const json = { ...body };
  const rename = (from: string, to: string) => {
    if (from in json) {
      json[to] = json[from];
      delete json[from];
    }
  };
  switch (method) {
    case "MemoService/ListMemoComments":
      rename("memos", "comments");
      break;
    case "AuthService/SignIn":
      rename("accessTokenExpiresAt", "accessTokenExpireTime");
      break;
    case "AuthService/RefreshToken":
      rename("expiresAt", "accessTokenExpireTime");
      break;
    case "UserService/GetUserStats":
      rename("tagCount", "tagCounts");
      break;
    case "UserService/ListPersonalAccessTokens":
      if (Array.isArray(json.personalAccessTokens)) json.personalAccessTokens = json.personalAccessTokens.map(v1AccessToken);
      break;
    case "UserService/CreatePersonalAccessToken":
      if (json.personalAccessToken && typeof json.personalAccessToken === "object") json.personalAccessToken = v1AccessToken(json.personalAccessToken);
      break;
    default:
      break;
  }
  return json;
}

/** A 0.31 personal access token, with its times under 26.x's names. */
function v1AccessToken(token: unknown): unknown {
  if (!token || typeof token !== "object") return token;
  const { createdAt, expiresAt, lastUsedAt, ...rest } = token as Record<string, unknown>;
  return {
    ...rest,
    ...(createdAt !== undefined ? { createTime: createdAt } : {}),
    ...(expiresAt !== undefined ? { expireTime: expiresAt } : {}),
    ...(lastUsedAt !== undefined ? { lastUseTime: lastUsedAt } : {}),
  };
}

/** The `memos_refresh` cookie's value in a response's `Set-Cookie`, or null when it set none. */
export function refreshCookie(headers: Headers): string | null {
  const lines: string[] = [];
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === "function") lines.push(...getSetCookie.call(headers));
  const joined = headers.get("set-cookie");
  if (joined) lines.push(joined);
  for (const line of lines) {
    const at = line.indexOf(`${REFRESH_COOKIE}=`);
    if (at < 0) continue;
    const rest = line.slice(at + REFRESH_COOKIE.length + 1);
    const end = rest.search(/[;,]/);
    return end < 0 ? rest : rest.slice(0, end);
  }
  return null;
}

/** What someone typed in the server field as an address: `https://` added when no scheme is given, trailing slashes
 * dropped, a sub-path kept. Null when it is not an http(s) address. */
export function normalizeServer(text: string): string | null {
  let trimmed = text.trim();
  if (!trimmed) return null;
  if (!trimmed.includes("://")) trimmed = `https://${trimmed}`;
  while (trimmed.endsWith("/")) trimmed = trimmed.slice(0, -1);
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.host) return null;
    return trimmed;
  } catch {
    return null;
  }
}

/** The message of a failed fetch, as the user should read it. */
function networkMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/abort|timeout/i.test(text)) return "The server took too long to answer.";
  return "Couldn’t reach the server. Check the address and your connection.";
}

async function post(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
      body: JSON.stringify(body ?? {}),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("network", networkMessage(error));
  }
}

/** Reads a Connect error body into an `ApiError`. */
async function connectError(response: Response): Promise<ApiError> {
  let code = "unknown";
  let message = `The server answered ${response.status}.`;
  try {
    const json = (await response.json()) as { code?: string; message?: string };
    if (json.code) code = json.code;
    if (json.message) message = json.message.charAt(0).toUpperCase() + json.message.slice(1);
  } catch {
    if (response.status === 401) code = "unauthenticated";
    else if (response.status === 404) code = "not_found";
  }
  return new ApiError(code, message, response.status);
}

/** Finds out which API the server at `server` speaks. Null when neither answers like Memos (a wrong address, or
 * a server older than 0.31). Rejects with an `ApiError` of code `network` when it cannot be reached. */
export async function detectDialect(server: string): Promise<{ dialect: Dialect; profile: InstanceProfile } | null> {
  let unreachable: ApiError | null = null;
  for (const dialect of ["current", "v1"] as const) {
    try {
      const response = await post(`${server}/${PACKAGES[dialect]}.InstanceService/GetInstanceProfile`, {}, {});
      const type = response.headers.get("content-type") ?? "";
      if (response.ok && type.startsWith("application/json")) {
        return { dialect, profile: (await response.json()) as InstanceProfile };
      }
    } catch (error) {
      if (error instanceof ApiError) unreachable = error;
      else throw error;
    }
  }
  if (unreachable) throw unreachable;
  return null;
}

/** Whether a server reporting `version` is new enough (0.31 or later; development builds count). */
export function supportsVersion(version: string | undefined): boolean {
  if (!version) return true;
  const parts = version.split(".");
  if (parts.length < 2 || parts[0] !== "0") return true;
  const minor = Number(parts[1]);
  return Number.isNaN(minor) || minor >= 31;
}

/** Whether a server reporting `version` (`26.11.3`, `v0.31.0`, `26.12.0-rc.1`) is at least `major.minor.patch`. An
 * unknown version counts as new, as development builds do. */
export function versionAtLeast(version: string | undefined, [major, minor, patch]: [number, number, number]): boolean {
  const parts = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(version?.trim() ?? "");
  if (!parts) return true;
  const have = [Number(parts[1]), Number(parts[2]), Number(parts[3] ?? 0)];
  const want = [major, minor, patch];
  for (let i = 0; i < 3; i += 1) if (have[i] !== want[i]) return have[i] > want[i];
  return true;
}

/** What a server's API does beyond its dialect, which changed within 26.x. */
export interface ServerFeatures {
  /** A comment is a memo with a `parent` (Memos 26.11.2): ListMemos and GetUserStats count comments unless filtered
   * with `parent == null`, CreateMemo makes one, and ListMemoComments and CreateMemoComment are gone. */
  commentsAsMemos: boolean;
  /** The instance names its reaction emoji (the MEMO_RELATED setting, removed in Memos 26.11.1). */
  instanceReactions: boolean;
  /** The only redirect URI SSO sign-in accepts (`<instance URL>/auth/callback`): Memos 26.11.3 pins it when the
   * instance URL is set. Null when any is accepted. */
  ssoRedirectUri: string | null;
}

/** The features of a server speaking `dialect` that reports `profile`. */
export function serverFeatures(dialect: Dialect, profile: InstanceProfile): ServerFeatures {
  const current = dialect === "current";
  const instanceUrl = profile.instanceUrl?.trim().replace(/\/+$/, "");
  return {
    commentsAsMemos: current && versionAtLeast(profile.version, [26, 11, 2]),
    instanceReactions: !current || !versionAtLeast(profile.version, [26, 11, 1]),
    ssoRedirectUri: current && instanceUrl && versionAtLeast(profile.version, [26, 11, 3]) ? `${instanceUrl}/auth/callback` : null,
  };
}

export interface ClientOptions {
  /** Told whenever the session changes (a refresh) and with `null` when it ends (the refresh was refused). */
  onSessionChange?: (session: Session | null) => void;
}

/** The authenticated client of one session. */
export class MemosClient {
  private session: Session;
  private refreshing: Promise<string> | null = null;
  private featuresTask: Promise<ServerFeatures> | null = null;

  constructor(
    session: Session,
    private readonly options: ClientOptions = {},
  ) {
    this.session = session;
  }

  get server(): string {
    return this.session.server;
  }

  get user(): User {
    return this.session.user;
  }

  get current(): Session {
    return this.session;
  }

  /** Sends `body` to `Service/Method`, authenticated; refreshes the token first when it is about to expire and
   * once more after an `unauthenticated` answer. */
  async call<T>(method: string, body: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    const token = await this.validAccessToken();
    try {
      return await this.send<T>(method, body, token, signal);
    } catch (error) {
      if (error instanceof ApiError && error.code === "unauthenticated" && this.session.refreshToken) {
        const refreshed = await this.refresh(token);
        try {
          return await this.send<T>(method, body, refreshed, signal);
        } catch (retryError) {
          // A fresh token refused too: the session is over.
          if (retryError instanceof ApiError && retryError.code === "unauthenticated") this.expire();
          throw retryError;
        }
      }
      if (error instanceof ApiError && error.code === "unauthenticated") this.expire();
      throw error;
    }
  }

  /** What the server's API does, read from its profile once per client (each launch, so an upgraded server is
   * seen); asked again after a failure. */
  features(): Promise<ServerFeatures> {
    if (!this.featuresTask) {
      const task = this.call<InstanceProfile>("InstanceService/GetInstanceProfile").then(
        (profile) => {
          this.remember(profile);
          return serverFeatures(this.session.dialect, profile);
        },
        (error) => {
          if (this.featuresTask === task) this.featuresTask = null;
          throw error;
        },
      );
      this.featuresTask = task;
    }
    return this.featuresTask;
  }

  /** What the server's API did when it was last asked, in an earlier launch or at sign-in; null when it never was. */
  rememberedFeatures(): ServerFeatures | null {
    return this.session.profile ? serverFeatures(this.session.dialect, this.session.profile) : null;
  }

  private remember({ version, instanceUrl }: InstanceProfile) {
    const known = this.session.profile;
    if (known && known.version === version && known.instanceUrl === instanceUrl) return;
    this.session = { ...this.session, profile: { version, instanceUrl } };
    this.options.onSessionChange?.(this.session);
  }

  /** An absolute URL for a path the server gives (`/file/...`), or the URL as given. */
  resolve(path: string): string {
    if (/^[a-z]+:/i.test(path)) return path;
    return `${this.session.server}${path.startsWith("/") ? "" : "/"}${path}`;
  }

  /** GETs a file of the server (an attachment) with the session's token, refreshing it once if the server refuses it. */
  async fetchFile(url: string): Promise<Response> {
    const token = await this.validAccessToken();
    const response = await fetch(url, { headers: this.headers(token) });
    if (response.status !== 401 || !this.session.refreshToken) return response;
    const refreshed = await this.refresh(token);
    const retried = await fetch(url, { headers: this.headers(refreshed) });
    if (retried.status === 401) this.expire();
    return retried;
  }

  /** The bearer header for requests outside Connect, such as attachment files. */
  async authorization(): Promise<Record<string, string>> {
    return { Authorization: `Bearer ${await this.validAccessToken()}` };
  }

  /** Revokes the refresh token on the server when it can. The caller forgets the session either way. */
  async signOut(): Promise<void> {
    if (!this.session.refreshToken) return;
    try {
      await post(`${this.endpoint("AuthService/SignOut")}`, {}, this.headers(this.session.accessToken, true));
    } catch {
      // Signing out locally does not depend on the server.
    }
  }

  private endpoint(method: string): string {
    return `${this.session.server}/${PACKAGES[this.session.dialect]}.${method}`;
  }

  private headers(token: string, withCookie = false): Record<string, string> {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (withCookie && this.session.refreshToken) headers.Cookie = `${REFRESH_COOKIE}=${this.session.refreshToken}`;
    return headers;
  }

  private async send<T>(method: string, body: Record<string, unknown>, token: string, signal?: AbortSignal): Promise<T> {
    const v1 = this.session.dialect === "v1";
    const response = await post(this.endpoint(method), v1 ? toV1Request(method, body) : body, this.headers(token), signal);
    if (!response.ok) throw await connectError(response);
    const json = await parseJson(response);
    return (v1 ? fromV1Response(method, json) : json) as T;
  }

  private async validAccessToken(): Promise<string> {
    const { accessToken, accessTokenExpiry } = this.session;
    if (accessTokenExpiry === null || accessTokenExpiry - Date.now() > EXPIRY_MARGIN_MS) return accessToken;
    if (!this.session.refreshToken) {
      this.expire();
      throw new ApiError("unauthenticated", "Your session ended. Sign in again.");
    }
    return this.refresh(accessToken);
  }

  /** Exchanges the refresh cookie for a new access token; concurrent callers share one refresh. */
  private refresh(replacing: string): Promise<string> {
    if (this.session.accessToken !== replacing) return Promise.resolve(this.session.accessToken);
    if (!this.refreshing) {
      this.refreshing = this.performRefresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async performRefresh(): Promise<string> {
    const response = await post(this.endpoint("AuthService/RefreshToken"), {}, {
      Cookie: `${REFRESH_COOKIE}=${this.session.refreshToken ?? ""}`,
    });
    if (!response.ok) {
      const error = await connectError(response);
      if (error.code === "unauthenticated") {
        this.expire();
        throw new ApiError("unauthenticated", "Your session ended. Sign in again.", error.status);
      }
      throw error;
    }
    const raw = await parseJson(response);
    const json = this.session.dialect === "v1" ? fromV1Response("AuthService/RefreshToken", raw) : raw;
    const rotated = refreshCookie(response.headers);
    this.session = {
      ...this.session,
      accessToken: String(json.accessToken ?? ""),
      accessTokenExpiry: parseExpiry(json.accessTokenExpireTime),
      refreshToken: rotated || this.session.refreshToken,
    };
    this.options.onSessionChange?.(this.session);
    return this.session.accessToken;
  }

  private expire() {
    this.options.onSessionChange?.(null);
  }
}

/** A successful answer's JSON; a page that is not (a proxy's or a captive portal's) as an error the user can act on. */
async function parseJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  try {
    return (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  } catch {
    throw new ApiError("unavailable", "The server answered with something other than Memos. Check the address.", response.status);
  }
}

function parseExpiry(value: unknown): number | null {
  if (typeof value !== "string") return Date.now() + 10 * 60_000;
  const time = Date.parse(value);
  return Number.isNaN(time) ? Date.now() + 10 * 60_000 : time;
}

/** Sends `AuthService/SignIn` with `credentials` and reads the session it starts; `refused` words the error for
 * credentials the server turned down. */
async function signInWith(
  server: string,
  dialect: Dialect,
  credentials: Record<string, unknown>,
  refused: (error: ApiError) => ApiError,
): Promise<Session> {
  const method = "AuthService/SignIn";
  const response = await post(`${server}/${PACKAGES[dialect]}.${method}`, credentials, {});
  if (!response.ok) throw refused(await connectError(response));
  const raw = await parseJson(response);
  const json = dialect === "v1" ? fromV1Response(method, raw) : raw;
  const user = json.user as User | undefined;
  if (!user?.name || !json.accessToken) throw new ApiError("unknown", "The server signed you in but sent no session. Try again.");
  return {
    server,
    dialect,
    user,
    accessToken: String(json.accessToken ?? ""),
    accessTokenExpiry: parseExpiry(json.accessTokenExpireTime),
    refreshToken: refreshCookie(response.headers),
  };
}

/** Signs in with a username and password. */
export function signInWithPassword(server: string, dialect: Dialect, username: string, password: string): Promise<Session> {
  return signInWith(server, dialect, { passwordCredentials: { username, password } }, (error) =>
    error.code === "unauthenticated" || error.code === "invalid_argument" || error.code === "not_found"
      ? new ApiError(error.code, "The username or password is incorrect.", error.status)
      : error,
  );
}

/** What an identity provider sent back, to trade for a session (an OAuth 2 authorization code, with PKCE). */
export interface SsoCredentials {
  /** The provider's resource name (`identity-providers/github`). */
  identityProvider: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}

/** Signs in with an identity provider's authorization code. A first sign-in creates the account unless the server
 * doesn't let people register. */
export function signInWithSso(server: string, dialect: Dialect, sso: SsoCredentials): Promise<Session> {
  // 0.31 names the provider `idpName`.
  const { identityProvider, ...rest } = sso;
  const credentials = dialect === "v1" ? { ...rest, idpName: identityProvider } : sso;
  return signInWith(server, dialect, { ssoCredentials: credentials }, (error) =>
    error.code === "unauthenticated" || error.code === "invalid_argument"
      ? new ApiError(error.code, `The server didn’t accept the sign-in. ${error.message}`.trim(), error.status)
      : error,
  );
}

/** An identity provider a server offers for signing in (OAuth 2). */
export interface IdentityProvider {
  name: string;
  title: string;
  config?: { oauth2Config?: { clientId?: string; authUrl?: string; scopes?: string[] } };
}

/** What sign-in needs to know about a server before the user signs in. */
export interface ServerInfo {
  server: string;
  dialect: Dialect;
  profile: InstanceProfile;
  /** The providers it offers that this app can sign in with, OAuth 2 only. */
  providers: IdentityProvider[];
  /** It offers providers, but they answer only its own web page (Memos 26.11.3 with an instance URL pins the
   * redirect URI to `<instance URL>/auth/callback`), so the app can't use them. */
  providersWebOnly: boolean;
  /** Whether it takes a password: it allows them, or it offers no other way in. */
  allowsPassword: boolean;
}

/** Asks the server at `server` (normalized) what sign-in needs: its API, its providers and whether it takes
 * passwords. Null when no Memos server answers there; rejects with an `ApiError` of code `network` when it can't be
 * reached. What the public settings don't say is read as the usual: passwords, no providers. */
export async function lookUpServer(server: string): Promise<ServerInfo | null> {
  const detected = await detectDialect(server);
  if (!detected) return null;
  const { dialect, profile } = detected;
  const ask = async (method: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    try {
      const response = await post(`${server}/${PACKAGES[dialect]}.${method}`, body, {});
      return response.ok ? await parseJson(response) : {};
    } catch {
      return {};
    }
  };
  const [listed, general] = await Promise.all([
    ask("IdentityProviderService/ListIdentityProviders", {}),
    ask("InstanceService/GetInstanceSetting", { name: "instance/settings/GENERAL" }),
  ]);
  const offered = ((listed.identityProviders ?? []) as IdentityProvider[]).filter(
    (p) => p?.name && p.config?.oauth2Config?.authUrl,
  );
  const webOnly = offered.length > 0 && serverFeatures(dialect, profile).ssoRedirectUri !== null;
  const setting = (general.generalSetting ?? {}) as { disallowPasswordAuth?: boolean };
  return {
    server,
    dialect,
    profile,
    providers: webOnly ? [] : offered,
    providersWebOnly: webOnly,
    allowsPassword: !setting.disallowPasswordAuth || offered.length === 0,
  };
}

/** Signs in with a personal access token, which stands in for the access token until it expires or is revoked. */
export async function signInWithToken(server: string, dialect: Dialect, token: string): Promise<Session> {
  const trimmed = token.trim();
  const response = await post(`${server}/${PACKAGES[dialect]}.AuthService/GetCurrentUser`, {}, {
    Authorization: `Bearer ${trimmed}`,
  });
  if (!response.ok) {
    const error = await connectError(response);
    if (error.code === "unauthenticated") throw new ApiError(error.code, "The server didn’t accept the token.", error.status);
    throw error;
  }
  const json = (await parseJson(response)) as { user?: User };
  if (!json.user?.name) throw new ApiError("unauthenticated", "The server didn’t accept the token.");
  return { server, dialect, user: json.user, accessToken: trimmed, accessTokenExpiry: null, refreshToken: null };
}
