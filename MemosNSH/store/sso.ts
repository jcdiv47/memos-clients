// Signing in with an identity provider the server offers (SSO, OAuth 2 with PKCE), as the SwiftUI app does.
//
// The sign-in page looks the server up as the user moves on from its address (`lookUp`): its providers, and whether
// it takes passwords. `startSso` opens the provider's page in the browser; NSH 0.10 has no sign-in sheet, so the
// provider's answer comes back as a `memos://auth/callback` link, which `finishSso` trades for a session. What the
// app is waiting for (the state and the verifier) is kept on the device, so an answer still lands when the system
// ended the app while the browser showed.

import { openUrl, signal, Storage, untracked } from "nsh";
import { type IdentityProvider, lookUpServer, normalizeServer, type ServerInfo } from "../api/client";
import { ApiError } from "../api/types";
import { pkceChallenge, randomToken } from "../lib/pkce";
import { describe } from "./memos";
import { account, signIn } from "./session";

/** Where the provider sends the user back: the same as the SwiftUI app's, so one registration serves both. */
export const SSO_REDIRECT_URI = "memos://auth/callback";
const PENDING_KEY = "sso-pending";
/** How long an answer is waited for. */
const PENDING_TTL_MS = 15 * 60_000;

interface Pending {
  server: string;
  provider: string;
  title: string;
  state: string;
  verifier: string;
  started: number;
}

const found = signal<ServerInfo | null>(null);
let lookingUp: { server: string; task: Promise<ServerInfo | null> } | null = null;
const working = signal<string | null>(null);
const failure = signal<string | null>(null);

/** What the server at the address the user typed says about signing in; null until it answers (tracked). */
export const serverInfo = () => found();
/** The provider whose answer is being traded for a session (its resource name), or null (tracked). */
export const ssoWorking = () => working();
/** Why the last sign-in with a provider failed, or null (tracked). */
export const ssoFailure = () => failure();
export const clearSsoFailure = () => failure.set(null);

/** Looks the server at `address` up, once per address; forgets the last one when the address changes. Quiet when
 * nothing answers: signing in says why. */
export function lookUp(address: string): Promise<ServerInfo | null> {
  const server = normalizeServer(address);
  if (!server) {
    found.set(null);
    lookingUp = null;
    return Promise.resolve(null);
  }
  if (lookingUp?.server === server) return lookingUp.task;
  if (untracked(found)?.server !== server) found.set(null);
  const task = lookUpServer(server).then(
    (info) => {
      if (lookingUp?.task === task) found.set(info);
      return info;
    },
    () => {
      // Not reachable now: asked again on the next try.
      if (lookingUp?.task === task) lookingUp = null;
      return null;
    },
  );
  lookingUp = { server, task };
  return task;
}

/** Opens `provider`'s sign-in page in the browser. */
export async function startSso(provider: IdentityProvider): Promise<void> {
  const info = untracked(found);
  const oauth = provider.config?.oauth2Config;
  failure.set(null);
  let url: URL;
  try {
    url = new URL(oauth?.authUrl ?? "");
  } catch {
    failure.set("This sign-in method isn’t set up correctly on the server.");
    return;
  }
  if (!info) return;
  const pending: Pending = {
    server: info.server,
    provider: provider.name,
    title: provider.title,
    state: randomToken(16),
    verifier: randomToken(32),
    started: Date.now(),
  };
  url.searchParams.set("client_id", oauth?.clientId ?? "");
  url.searchParams.set("redirect_uri", SSO_REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", (oauth?.scopes ?? []).join(" "));
  url.searchParams.set("state", pending.state);
  url.searchParams.set("code_challenge", pkceChallenge(pending.verifier));
  url.searchParams.set("code_challenge_method", "S256");
  await Storage.setItem(PENDING_KEY, JSON.stringify(pending));
  try {
    const { opened } = await openUrl(url.toString());
    if (!opened) failure.set("Couldn’t open the sign-in page.");
  } catch {
    failure.set("Couldn’t open the sign-in page.");
  }
}

/** Whether `url` is a provider's answer (`memos://auth/callback?…`). */
export function isSsoCallback(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "memos:" && parsed.host === "auth" && parsed.pathname === "/callback";
  } catch {
    return false;
  }
}

/** Trades a provider's answer for a session. An answer the app didn't ask for, or asked for in another sign-in, is
 * dropped: anyone can make a link of the app's scheme. */
export async function finishSso(url: string): Promise<void> {
  const saved = await Storage.getItem(PENDING_KEY);
  let pending: Pending | null = null;
  try {
    pending = saved ? (JSON.parse(saved) as Pending) : null;
  } catch {
    pending = null;
  }
  if (!pending || Date.now() - pending.started > PENDING_TTL_MS || untracked(account)) {
    if (saved) await Storage.removeItem(PENDING_KEY);
    return;
  }
  const params = new URL(url).searchParams;
  if (params.get("state") !== pending.state) return; // Not the answer to this sign-in.
  await Storage.removeItem(PENDING_KEY);
  const code = params.get("code");
  if (!code) {
    const reason = params.get("error");
    failure.set(
      !reason || reason === "access_denied"
        ? "Sign-in was cancelled."
        : `${pending.title} didn’t sign you in: ${params.get("error_description") ?? reason}.`,
    );
    return;
  }
  failure.set(null);
  working.set(pending.provider);
  try {
    await signIn(pending.server, {
      sso: { identityProvider: pending.provider, code, redirectUri: SSO_REDIRECT_URI, codeVerifier: pending.verifier },
    });
  } catch (error) {
    failure.set(error instanceof ApiError ? error.message : describe(error));
  } finally {
    working.set(null);
  }
}
