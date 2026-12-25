// The app's flows on a phone (iOS, the default), with the steps a user takes: signing in, writing, opening and deleting memos.
import { expect, open, test } from "nsh/test";
import { fakeServer, SERVER } from "./tests/fakeServer";
import { SEED } from "./tests/flows";

test("phone: signs in with a password and shows the timeline", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes });
  await app.type("label:Server", SERVER);
  await app.type("label:Username", "you");
  await app.type("label:Password", "memos-dev");
  await app.press("id:sign-in");
  await app.waitFor("text:/^Morning light over the harbor\./");
  expect(app.shows("This week")).toBe(true);
  const session = JSON.parse(app.storage().session!);
  expect(session.refreshToken).toBe("refresh-1");
  expect(session.user.name).toBe("users/you");
});

test("phone: sign-in explains what is missing and what went wrong", async () => {
  const server = fakeServer({ password: "right" });
  const app = await open("./App.tsx", { network: server.routes });
  await app.press("id:sign-in");
  await app.waitFor("Enter the server’s address, like memos.example.com.");
  expect(app.shows("Enter your username.")).toBe(true);
  await app.type("label:Server", SERVER);
  await app.type("label:Username", "you");
  await app.type("label:Password", "wrong");
  await app.press("id:sign-in");
  await app.waitFor("The username or password is incorrect.");
  expect(app.storage().session).toBeUndefined();
});

test("phone: an access token signs in too", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes });
  await app.press("Access token");
  await app.type("label:Server", SERVER);
  await app.type("label:Access token", "token-1");
  await app.press("id:sign-in");
  await app.waitFor("text:/^A quote I liked\./");
  expect(JSON.parse(app.storage().session!).accessTokenExpiry).toBe(null);
});

test("phone: captures a memo from the capture bar", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  await app.press("id:capture");
  await app.type("id:composer-input", "Buy oat milk #errands");
  await app.press("id:composer-save");
  await app.waitFor("text:/^Buy oat milk/");
  expect(server.memos.some((m) => m.content === "Buy oat milk #errands")).toBe(true);
  expect(app.shows("id:composer-input")).toBe(false);
});

test("phone: the compose sheet closes with Cancel and keeps the draft", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  await app.press("id:capture");
  await app.type("id:composer-input", "Half a thought");
  await app.press("id:sheet-cancel");
  await app.waitFor("id:composer-input", { state: "gone" });
  expect(server.memos.some((m) => m.content === "Half a thought")).toBe(false);
  await app.press("id:capture");
  await app.waitUntil(() => app.value("id:composer-input") === "Half a thought");
});

test("phone: Edit in the memo's header edits it in a sheet", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.press("id:memo-page-edit");
  await app.waitFor("Edit memo");
  await app.clear("id:composer-input");
  await app.type("id:composer-input", "Evening light over the harbor. #walks");
  await app.press("id:composer-save");
  await app.waitFor("id:composer-input", { state: "gone" });
  await app.waitFor("text:/^Evening light over the harbor/");
  expect(server.memos.find((m) => m.name === "memos/seed1")!.content).toBe("Evening light over the harbor. #walks");
});

test("phone: opens a memo, comments on it, and pins it from its menu", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("id:comment-input");
  await app.type("id:comment-input", "Lovely");
  await app.press("role:button[Send]");
  await app.waitFor("Lovely");
  await app.press("id:memo-page-more");
  await app.press("Pin");
  await app.waitFor("Pinned");
  expect(server.memos.find((m) => m.name === "memos/seed1")!.pinned).toBe(true);
});

test("phone: deleting asks first, and only Delete deletes", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\./");
  app.onDialog(() => "Cancel");
  await app.press("id:memo-card-memos/seed2");
  await app.press("id:memo-page-more");
  await app.press("Delete…");
  expect(app.shows("text:/^A quote I liked\./")).toBe(true);
  app.onDialog((dialog) => {
    expect(dialog.title).toBe("Delete “A quote I liked.”?");
    return "Delete";
  });
  await app.press("id:memo-page-more");
  await app.press("Delete…");
  await app.waitFor("text:/^A quote I liked\./", { state: "gone" });
  expect(server.memos.some((m) => m.name === "memos/seed2")).toBe(false);
});

test("phone: a tag opens its timeline", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  await app.press("label:Tag #walks");
  await app.waitFor("text:/^A quote I liked\./", { state: "gone" });
  expect(app.shows("text:/^Morning light over the harbor\./")).toBe(true);
});

test("phone: a memo written from a tag's page starts with the tag", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("label:Tag #walks");
  await app.press("id:feed-compose");
  await app.waitUntil(() => app.value("id:composer-input") === "#walks ");
  await app.type("id:composer-input", "Rain on the pier");
  await app.press("id:composer-save");
  await app.waitFor("id:composer-input", { state: "gone" });
  expect(server.memos.some((m) => m.content === "#walks Rain on the pier")).toBe(true);
});

test("phone: on-device memos never touch the network", async () => {
  const app = await open("./App.tsx", { network: {} });
  await app.press("id:on-device");
  await app.waitFor("No memos yet");
  await app.press("id:capture");
  await app.type("id:composer-input", "Local thought #ideas");
  await app.press("id:composer-save");
  await app.waitFor("text:/^Local thought/");
  expect(JSON.parse(app.storage()["local.memos"]!)[0].tags).toEqual(["ideas"]);
  expect(app.requests().length).toBe(0);
});

test("phone: signing out returns to sign-in", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  await app.press("id:home-more");
  await app.press("Settings");
  app.onDialog(() => "Sign out");
  await app.press("id:sign-out");
  await app.waitFor("id:sign-in");
  expect(app.storage().session).toBeUndefined();
});

test("phone: a memo saved at once does not come back as a draft", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\./");
  await app.press("id:capture");
  await app.type("id:composer-input", "Quick one");
  await app.press("id:composer-save");
  await app.waitFor("text:/^Quick one/");
  await app.wait(800);
  await app.press("id:capture");
  await app.wait(300);
  expect(app.value("id:composer-input")).toBe("");
});

test("phone: a link that came before signing in opens after it", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes });
  await app.openWithUrl("memos://tag/walks");
  await app.press("Access token");
  await app.type("label:Server", SERVER);
  await app.type("label:Access token", "token-1");
  await app.press("id:sign-in");
  await app.waitFor("text:/^Morning light over the harbor\./");
  expect(app.shows("text:/^A quote I liked\./")).toBe(false);
});
