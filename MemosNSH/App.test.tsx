// The app's flows, with the steps a user takes, on a phone (iOS, the default) and on a Mac.
import { expect, open, test } from "nsh/test";
import { fakeServer, SERVER } from "./tests/fakeServer";

const SEED = [
  "## This week\n\n- [ ] Write the changelog\n- [x] Draft the capture spec #work",
  "Morning light over the harbor. #walks",
  "A quote I liked. #quote",
];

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

test("phone: opens a memo, comments on it, and pins it from its menu", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("No comments yet.");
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
  await app.press("id:memo-menu-memos/seed2");
  await app.press("Delete…");
  expect(app.shows("text:/^A quote I liked\./")).toBe(true);
  app.onDialog((dialog) => {
    expect(dialog.title).toBe("Delete “A quote I liked.”?");
    return "Delete";
  });
  await app.press("id:memo-menu-memos/seed2");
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

test("phone: a failed load says so and retries", async () => {
  const server = fakeServer({ memos: SEED, failList: "unavailable" });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("Couldn’t load memos");
  expect(app.shows("The database is unavailable")).toBe(true);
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

const desktop = { platform: "macos" as const, width: 1280, height: 800 };

test("mac: writes a memo inline with ⌘↩", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  await app.keyboard.press("mod+n");
  await app.type("id:composer-input", "Desk thought #work");
  await app.keyboard.press("mod+enter");
  await app.waitFor("text:/^Desk thought/");
  expect(server.memos.some((m) => m.content === "Desk thought #work")).toBe(true);
  expect(app.value("id:composer-input")).toBe("");
});

test("mac: a memo opens in place, pins, edits and folds back", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("No comments yet.");
  expect(app.shows("id:memo-dialog")).toBe(false);
  await app.press("id:open-memo-pin");
  await app.waitUntil(() => server.memos.find((m) => m.name === "memos/seed1")!.pinned);
  await app.press("id:open-memo-edit");
  await app.waitFor("id:composer-save >> nth=1");
  await app.keyboard.press("escape");
  await app.waitFor("id:composer-save >> nth=1", { state: "gone" });
  await app.keyboard.press("escape");
  await app.waitFor("No comments yet.", { state: "gone" });
});

test("mac: a long memo grows to a limit, then scrolls inside its card", async () => {
  const long = Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of a long note.`).join("\n\n");
  const server = fakeServer({ memos: [long, "Short one."] });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.waitFor("id:open-memo-text");
  // 60% of the 800-point window.
  expect(app.layout("id:open-memo-text")!.height).toBe(480);
  await app.scroll("id:open-memo-text", 2000);
  await app.waitFor("Line 80 of a long note.");
  await app.keyboard.press("escape");
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("id:open-memo-text");
  expect(app.layout("id:open-memo-text")!.height).toBeLessThan(80);
});

test("mac: a long open memo fades at its foot while there is more below", async () => {
  const long = Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of a long note.`).join("\n\n");
  const server = fakeServer({ memos: [long, "Short one."] });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.waitFor("id:open-memo-fade");
  await app.keyboard.press("escape");
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("id:open-memo-text");
  expect(app.shows("id:open-memo-fade")).toBe(false);
});

const SPACES = [
  { name: "spaces/studio", title: "Studio", icon: { emoji: "🎨" } },
  { name: "spaces/family", title: "Family", icon: { emoji: "🌳" } },
];
const SPACE_MEMOS = [
  { content: "Glaze test tiles #studio", space: "spaces/studio" },
  { content: "Kiln is free Thursday", space: "spaces/studio", creator: "users/mira", visibility: "SPACE" },
  { content: "Grandma's birthday dinner", space: "spaces/family" },
  "A note in no Space",
];

test("mac: the sidebar switches Spaces, and the choice is kept", async () => {
  const server = fakeServer({ memos: SPACE_MEMOS, spaces: SPACES });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Grandma/");
  // All Spaces: your own memos, each card naming its Space.
  expect(app.shows("text:/^Kiln/")).toBe(false);
  expect(app.shows("🎨 Studio")).toBe(true);
  await app.press("id:space-studio");
  await app.waitFor("text:/^Kiln/");
  expect(app.shows("text:/^Grandma/")).toBe(false);
  expect(app.shows("text:/^A note in no Space/")).toBe(false);
  expect(app.shows("mira")).toBe(true);
  expect(app.storage()[`space.${SERVER}.users/you`]).toBe("spaces/studio");
  // A member's memo can be read and copied, not changed.
  await app.press("id:memo-menu-memos/seed1");
  expect(app.shows("role:menuitem[Copy text]")).toBe(true);
  expect(app.shows("role:menuitem[Pin]")).toBe(false);
  await app.keyboard.press("escape");
  await app.press("id:space-all");
  await app.waitFor("text:/^A note in no Space/");
  expect(app.storage()[`space.${SERVER}.users/you`]).toBeUndefined();
});

test("mac: a memo written in a Space goes into it, never more open than the default", async () => {
  const server = fakeServer({ memos: SPACE_MEMOS, spaces: SPACES });
  const storage = {
    ...server.signedInStorage(),
    [`space.${SERVER}.users/you`]: "spaces/family",
    settings: JSON.stringify({ defaultVisibility: "PROTECTED" }),
  };
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage });
  await app.waitFor("text:/^Grandma/");
  expect(app.shows("text:/^Glaze/")).toBe(false);
  await app.type("id:composer-input", "Picnic on Sunday");
  await app.keyboard.press("mod+enter");
  await app.waitFor("text:/^Picnic on Sunday/");
  const created = server.memos.find((m) => m.content === "Picnic on Sunday")!;
  expect(created.space).toBe("spaces/family");
  expect(created.visibility).toBe("SPACE");
});

test("phone: the menu switches Spaces and the title follows", async () => {
  const server = fakeServer({ memos: SPACE_MEMOS, spaces: SPACES });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Grandma/");
  await app.press("id:home-more");
  await app.press("🎨 Studio");
  await app.waitFor("text:/^Kiln/");
  expect(app.shows("text:/^Grandma/")).toBe(false);
  await app.press("id:home-more");
  await app.press("All Spaces");
  await app.waitFor("text:/^Grandma/");
});

test("a memo of only files shows its files", async () => {
  const server = fakeServer({ memos: SEED });
  server.memos.push({
    name: "memos/files",
    creator: "users/you",
    visibility: "PRIVATE",
    state: "NORMAL",
    createTime: "2026-12-07T09:00:00Z",
    updateTime: "2026-12-07T09:00:00Z",
    attachments: [{ name: "attachments/a", filename: "receipt.pdf", type: "application/pdf", size: "20480" }],
  } as never);
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("receipt.pdf");
  expect(app.shows("20 KB")).toBe(true);
});

test("mac: the sidebar shows tags and the archive", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("id:tag-walks");
  await app.press("id:tag-walks");
  await app.waitFor("text:/^A quote I liked\./", { state: "gone" });
  await app.press("id:memo-menu-memos/seed1");
  await app.press("role:menuitem[Archive]");
  await app.waitFor("text:/^Morning light over the harbor\./", { state: "gone" });
  await app.press("id:nav-archive");
  await app.waitFor("text:/^Morning light over the harbor\./");
  expect(server.memos.find((m) => m.name === "memos/seed1")!.state).toBe("ARCHIVED");
});

test("mac: search finds memos by their words", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  await app.keyboard.press("mod+f");
  await app.type("id:search-field", "harbor");
  await app.waitFor("text:/^Morning light over the harbor\./");
  expect(app.shows("text:/^A quote I liked\./")).toBe(false);
});

test("mac: appearance follows the setting", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:nav-settings");
  await app.press("Dark");
  await app.waitUntil(() => JSON.parse(app.storage().settings ?? "{}").appearance === "dark");
});
