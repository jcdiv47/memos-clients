// Who the app is signed in as, and where its memos live. The account's signal stays private: pages read it through
// `account()` and change it through `signIn`, `useOnDevice` and `signOut`.

import { batch, signal, Storage } from "nsh";
import {
  detectDialect,
  MemosClient,
  normalizeServer,
  type Session,
  signInWithPassword,
  signInWithSso,
  signInWithToken,
  type SsoCredentials,
  supportsVersion,
} from "../api/client";
import { ApiError, type User } from "../api/types";
import { same } from "../lib/same";
import { type Backend, LocalBackend, ServerBackend } from "./backend";

/** Signed in to a server, or using the on-device library. Without the session's tokens, which only its client reads:
 * they change every few minutes, and nothing on screen follows them. */
export type Account = { kind: "server"; session: Pick<Session, "server" | "dialect" | "user"> } | { kind: "local" };

const accountOf = ({ server, dialect, user }: Session): Account => ({ kind: "server", session: { server, dialect, user } });

const SESSION_KEY = "session";
const MODE_KEY = "mode";

const current = signal<Account | null>(null, { equals: same });
const restored = signal(false);
const backendSignal = signal<Backend | null>(null);
let local: LocalBackend | null = null;

/** The current account, or null while signed out (tracked where it is read). */
export const account = () => current();

/** A key for what belongs to one account on this device (drafts, the chosen Space): the server and user, or
 * "local" (tracked). */
export function accountKey(): string | null {
  const a = current();
  if (!a) return null;
  return a.kind === "server" ? `${a.session.server}|${a.session.user.name}` : "local";
}

/** Whether the saved account has been read from the device (tracked). */
export const isRestored = () => restored();

/** Where memos are read and written now, or null while signed out (tracked). */
export const backend = () => backendSignal();

/** The signed-in user; the on-device library's owner is "You". */
export function currentUser(): User {
  const a = current();
  if (a?.kind === "server") return a.session.user;
  return { name: "users/local", username: "local", displayName: "You" };
}

/** The instance's address, without its scheme, for display. */
export function serverLabel(): string {
  const a = current();
  if (a?.kind !== "server") return "On this device";
  return a.session.server.replace(/^https?:\/\//, "");
}

/** The server's client, while signed in to one. */
let client: MemosClient | null = null;
export const serverClient = () => client;

function connect(session: Session) {
  const mine = new MemosClient(session, {
    onSessionChange: (next) => {
      // An answer that comes after signing out (or in again) is not this account's to keep.
      if (client !== mine) return;
      if (next) {
        current.set(accountOf(next));
        void Storage.setItem(SESSION_KEY, JSON.stringify(next));
      } else {
        // The server refused the refresh token: the user signs in again.
        void endSession();
      }
    },
  });
  client = mine;
  const source = new ServerBackend(mine);
  batch(() => {
    backendSignal.set(source);
    current.set(accountOf(session));
  });
}

function useLocal() {
  client = null;
  local ??= new LocalBackend();
  const source = local;
  batch(() => {
    backendSignal.set(source);
    current.set({ kind: "local" });
  });
}

let restoring: Promise<void> | null = null;

/** Reads the saved account. Safe to call more than once: every call shares the first read. */
export function restore(): Promise<void> {
  restoring ??= readSaved();
  return restoring;
}

async function readSaved(): Promise<void> {
  const [mode, saved] = await Promise.all([Storage.getItem(MODE_KEY), Storage.getItem(SESSION_KEY)]);
  if (mode === "local") useLocal();
  else if (saved) {
    try {
      const session = JSON.parse(saved) as Session;
      if (session.server && session.accessToken && session.user?.name) connect(session);
    } catch {
      await Storage.removeItem(SESSION_KEY);
    }
  }
  restored.set(true);
}

/** How the user proves who they are. */
export type Credential = { username: string; password: string } | { token: string } | { sso: SsoCredentials };

/** Signs in to the server at `address`. Rejects with an `ApiError` whose message the sign-in page shows. */
export async function signIn(address: string, credential: Credential): Promise<void> {
  const server = normalizeServer(address);
  if (!server) throw new ApiError("invalid_argument", "Enter the server’s address, like memos.example.com.");
  const detected = await detectDialect(server);
  if (!detected) {
    throw new ApiError("not_found", "No Memos server answered at this address. Memos 0.31 or later is required.");
  }
  if (!supportsVersion(detected.profile.version)) {
    throw new ApiError("failed_precondition", `This server runs Memos ${detected.profile.version}. Memos 0.31 or later is required.`);
  }
  const session =
    "token" in credential
      ? await signInWithToken(server, detected.dialect, credential.token)
      : "sso" in credential
        ? await signInWithSso(server, detected.dialect, credential.sso)
        : await signInWithPassword(server, detected.dialect, credential.username, credential.password);
  const { version, instanceUrl } = detected.profile;
  const known: Session = { ...session, profile: { version, instanceUrl } };
  await Promise.all([Storage.setItem(SESSION_KEY, JSON.stringify(known)), Storage.setItem(MODE_KEY, "server")]);
  connect(known);
}

/** Uses the on-device library, which never talks to a server. */
export async function useOnDevice(): Promise<void> {
  await Storage.setItem(MODE_KEY, "local");
  useLocal();
}

async function endSession() {
  client = null;
  batch(() => {
    backendSignal.set(null);
    current.set(null);
  });
  await Promise.all([Storage.removeItem(SESSION_KEY), Storage.removeItem(MODE_KEY)]);
}

/** Signs out of the server (revoking the refresh token when it can), or leaves the on-device library, which stays
 * on the device. */
export async function signOut(): Promise<void> {
  const leaving = client;
  await endSession();
  await leaving?.signOut();
}

/** Erases the on-device library and leaves it. */
export async function eraseOnDevice(): Promise<void> {
  local ??= new LocalBackend();
  await local.erase();
  await endSession();
}

/** An absolute URL for a path the server gave (an avatar, a file). */
export function resolveUrl(path: string): string {
  return client ? client.resolve(path) : path;
}

/** GETs a file of the server with the session's token (refreshed once if refused). */
export function fetchFile(url: string): Promise<Response> {
  return client ? client.fetchFile(url) : fetch(url);
}

/** The session's bearer header, for a web view loading a file of the server. */
export async function fileHeaders(): Promise<Record<string, string>> {
  return client ? client.authorization() : {};
}
