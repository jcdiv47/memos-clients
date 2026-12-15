// Signing in with a provider the server offers (SSO): the provider's page opens in the browser, and its answer comes
// back as a `memos://auth/callback` link. On a phone, as a user takes the steps.
import { expect, open, test } from "nsh/test";
import { createHash } from "crypto";
import { fakeServer, SERVER } from "./tests/fakeServer";

const GITHUB = { name: "identity-providers/github", title: "GitHub", authUrl: "https://github.example/login/oauth/authorize?prompt=consent", clientId: "memos-client", scopes: ["read:user", "user:email"] };
const SEED = ["Morning light over the harbor. #walks"];

/** The last authorization URL the app opened, read back. */
function openedAuthorization(urls: string[]): URL {
  const url = urls.filter((u) => u.startsWith("https://github.example/")).at(-1);
  expect(url).toBeDefined();
  return new URL(url!);
}

const challengeOf = (verifier: string) =>
  createHash("sha256").update(verifier).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

test("phone: a provider the server offers signs in through the browser", async () => {
  const server = fakeServer({ memos: SEED, identityProviders: [GITHUB] });
  const app = await open("./App.tsx", { network: server.routes });
  // Nothing promised before the server answers.
  expect(app.shows("Continue with GitHub")).toBe(false);
  await app.type("label:Server", SERVER);
  // Moving on from the address looks the server up.
  await app.type("label:Username", "you");
  await app.waitFor("Continue with GitHub");
  // It still takes a password too.
  expect(app.shows("id:sign-in")).toBe(true);

  await app.press("Continue with GitHub");
  const auth = openedAuthorization(app.openedUrls());
  // The provider's own parameters stay; the app's join them.
  expect(auth.searchParams.get("prompt")).toBe("consent");
  expect(auth.searchParams.get("client_id")).toBe("memos-client");
  expect(auth.searchParams.get("redirect_uri")).toBe("memos://auth/callback");
  expect(auth.searchParams.get("response_type")).toBe("code");
  expect(auth.searchParams.get("scope")).toBe("read:user user:email");
  expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
  const state = auth.searchParams.get("state")!;
  expect(state.length).toBeGreaterThan(15);

  // The provider sends the user back.
  await app.openWithUrl(`memos://auth/callback?code=code-ok&state=${encodeURIComponent(state)}`);
  await app.waitFor("text:/^Morning light over the harbor\\./");
  const sso = server.requests["AuthService/SignIn"].ssoCredentials;
  expect(sso.identityProvider).toBe("identity-providers/github");
  expect(sso.redirectUri).toBe("memos://auth/callback");
  // The verifier the app kept matches the challenge it sent.
  expect(challengeOf(sso.codeVerifier)).toBe(auth.searchParams.get("code_challenge"));
  const session = JSON.parse(app.storage().session!);
  expect(session.refreshToken).toBe("refresh-1");
  expect(app.storage()["sso-pending"]).toBeUndefined();
});

test("phone: an answer to another sign-in is ignored, and a refusal says so", async () => {
  const server = fakeServer({ memos: SEED, identityProviders: [GITHUB] });
  const app = await open("./App.tsx", { network: server.routes });
  await app.type("label:Server", SERVER);
  await app.submit("label:Server");
  await app.press("Continue with GitHub");
  const state = openedAuthorization(app.openedUrls()).searchParams.get("state")!;

  // Anyone can make a link of the app's scheme: one with another state does nothing.
  await app.openWithUrl("memos://auth/callback?code=code-ok&state=forged");
  await app.wait(200);
  expect(server.calls).not.toContain("AuthService/SignIn");
  expect(app.shows("id:sign-in")).toBe(true);

  // The user turned the provider down.
  await app.openWithUrl(`memos://auth/callback?error=access_denied&state=${state}`);
  await app.waitFor("Sign-in was cancelled.");
  expect(server.calls).not.toContain("AuthService/SignIn");

  // Again, and the server refuses the code.
  await app.press("Continue with GitHub");
  const again = openedAuthorization(app.openedUrls()).searchParams.get("state")!;
  expect(again).not.toBe(state);
  await app.openWithUrl(`memos://auth/callback?code=stale&state=${again}`);
  await app.waitFor("text:/^The server didn’t accept the sign-in\\./");
  expect(app.storage().session).toBeUndefined();
});

test("phone: the answer still lands when the app was ended while the browser showed", async () => {
  const server = fakeServer({ memos: SEED, identityProviders: [GITHUB] });
  const app = await open("./App.tsx", { network: server.routes });
  await app.type("label:Server", SERVER);
  await app.submit("label:Server");
  await app.press("Continue with GitHub");
  const state = openedAuthorization(app.openedUrls()).searchParams.get("state")!;

  // The system ended the app; the provider's link starts it again.
  const again = await open("./App.tsx", {
    network: server.routes,
    storage: app.storage(),
    urlScheme: `memos://auth/callback?code=code-ok&state=${state}`,
  });
  await again.waitFor("text:/^Morning light over the harbor\\./");
  expect(server.requests["AuthService/SignIn"].ssoCredentials.identityProvider).toBe("identity-providers/github");
});

test("phone: a server with passwords off offers its providers and an access token", async () => {
  const server = fakeServer({ memos: SEED, identityProviders: [GITHUB], disallowPasswordAuth: true });
  const app = await open("./App.tsx", { network: server.routes });
  await app.type("label:Server", SERVER);
  await app.submit("label:Server");
  await app.waitFor("id:passwords-off");
  expect(app.shows("This server has passwords turned off. Continue with GitHub, or use an access token.")).toBe(true);
  expect(app.shows("label:Username")).toBe(false);
  expect(app.shows("id:sign-in")).toBe(false);
  expect(app.shows("Continue with GitHub")).toBe(true);

  // An access token still works.
  await app.press("Access token");
  await app.type("label:Access token", "token-1");
  await app.press("id:sign-in");
  await app.waitFor("text:/^Morning light over the harbor\\./");
});

test("phone: another address forgets the last server's providers", async () => {
  const server = fakeServer({ memos: SEED, identityProviders: [GITHUB] });
  const app = await open("./App.tsx", { network: server.routes });
  await app.type("label:Server", SERVER);
  await app.submit("label:Server");
  await app.waitFor("Continue with GitHub");
  await app.type("label:Server", "/other");
  await app.waitFor("Continue with GitHub", { state: "gone" });
});

test("phone: providers that answer only the server's web page (Memos 26.11.3 with an instance URL) aren't offered", async () => {
  const server = fakeServer({ memos: SEED, identityProviders: [GITHUB], instanceUrl: SERVER });
  const app = await open("./App.tsx", { network: server.routes });
  await app.type("label:Server", SERVER);
  await app.submit("label:Server");
  await app.waitFor("id:providers-web-only");
  expect(app.shows("Continue with GitHub")).toBe(false);
  // A password still works.
  await app.type("label:Username", "you");
  await app.type("label:Password", "memos-dev");
  await app.press("id:sign-in");
  await app.waitFor("text:/^Morning light over the harbor\\./");
});

test("phone: with passwords off too, only an access token is offered", async () => {
  const server = fakeServer({ memos: SEED, identityProviders: [GITHUB], instanceUrl: SERVER, disallowPasswordAuth: true });
  const app = await open("./App.tsx", { network: server.routes });
  await app.type("label:Server", SERVER);
  await app.submit("label:Server");
  await app.waitFor("id:passwords-off");
  expect(app.shows("This server has passwords turned off, and its sign-in providers answer only its own web page. Use an access token.")).toBe(true);
  expect(app.shows("Continue with GitHub")).toBe(false);
});

test("phone: an instance URL before Memos 26.11.3 still takes the app's callback", async () => {
  const server = fakeServer({ memos: SEED, identityProviders: [GITHUB], instanceUrl: SERVER, version: "26.11.2" });
  const app = await open("./App.tsx", { network: server.routes });
  await app.type("label:Server", SERVER);
  await app.submit("label:Server");
  await app.waitFor("Continue with GitHub");
  expect(app.shows("id:providers-web-only")).toBe(false);
});
