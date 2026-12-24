// The app's flows, with the steps a user takes, on a phone (iOS, the default) and on a Mac.
import { expect, open, test } from "nsh/test";
import { fakeServer, SERVER } from "./tests/fakeServer";

/** Tests that scroll a long timeline: a few seconds here, four times that on a CI runner. */
const SLOW_ON_CI = 60_000;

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

test("phone: reading down hides the bar, Search and New memo together; scrolling back up brings it back", async () => {
  const memos = Array.from({ length: 30 }, (_, i) => `Note number ${i + 1}`);
  const server = fakeServer({ memos });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Note number 1$/");
  const searchOpacity = () => app.viewStyle("id:capture-bar")?.effectiveOpacity;
  const composeOpacity = () => app.viewStyle("id:capture")?.effectiveOpacity;
  expect(searchOpacity()).toBe(1);
  expect(composeOpacity()).toBe(1);
  await app.scroll("id:timeline", 600);
  await app.waitUntil(() => searchOpacity() === 0 && composeOpacity() === 0);
  await app.scroll("id:timeline", -120);
  await app.waitUntil(() => searchOpacity() === 1 && composeOpacity() === 1);
  await app.press("id:capture");
  await app.waitFor("id:composer-input");
  await app.press("label:Cancel");
  await app.press("id:bottom-search");
}, SLOW_ON_CI);

test("phone: the Library has the split bar, hiding as it scrolls", async () => {
  const views = Array.from({ length: 20 }, (_, i) => ({ name: `users/you/views/v${i}`, title: `View ${i + 1}`, filter: 'tag in ["work"]' }));
  const server = fakeServer({ memos: SEED, views });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.openWithUrl("memos://library");
  await app.waitFor("View 1");
  const searchOpacity = () => app.viewStyle("id:library-bar")?.effectiveOpacity;
  const composeOpacity = () => app.viewStyle("id:library-compose")?.effectiveOpacity;
  expect(searchOpacity()).toBe(1);
  await app.scroll("text:Activity", 300);
  await app.waitUntil(() => searchOpacity() === 0 && composeOpacity() === 0);
  await app.scroll("text:Activity", -60);
  await app.waitUntil(() => searchOpacity() === 1);
  await app.press("id:library-compose");
  await app.waitFor("id:composer-input");
  await app.press("label:Cancel");
  await app.press("id:library-search");
  await app.waitFor("Search your memos");
}, SLOW_ON_CI);

/** The home title's menu, the system's: headless, no press opens it, so a test reads the items it was given and emits
 * the choice. The native view under the title has no test id, so it is found by its items. */
function titleMenu(app: Awaited<ReturnType<typeof open>>): string {
  for (let id = 1; id < 20_000; id++) {
    try {
      const native = app.nativeProps(`view:${id}`);
      if (native && JSON.stringify(native.props).includes("All Spaces")) return `view:${id}`;
    } catch {
      // Not a native view.
    }
  }
  throw new Error("the title has no menu");
}

test("phone: another Space from the title brings the hidden bar back with its timeline", async () => {
  const memos = [...Array.from({ length: 30 }, (_, i) => `Note number ${i + 1}`), { content: "Kiln is free Thursday", space: "spaces/studio" }];
  const server = fakeServer({ memos, spaces: [{ name: "spaces/studio", title: "Studio", icon: { emoji: "🎨" } }] });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Note number 1$/");
  const searchOpacity = () => app.viewStyle("id:capture-bar")?.effectiveOpacity;
  await app.scroll("id:timeline", 600);
  await app.waitUntil(() => searchOpacity() === 0);
  await app.nativeEvent(titleMenu(app), "select", "spaces/studio");
  await app.waitFor("text:/^Kiln/");
  await app.waitUntil(() => searchOpacity() === 1);
}, SLOW_ON_CI);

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

test("phone: a failed load says so and retries", async () => {
  const server = fakeServer({ memos: SEED, failList: "unavailable" });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("Couldn’t load memos");
  expect(app.shows("The database is unavailable")).toBe(true);
  // The server is back: Try again loads the timeline.
  server.control.failList = undefined;
  await app.press("Try again");
  await app.waitFor("text:/^Morning light over the harbor\./");
  expect(app.shows("Couldn’t load memos")).toBe(false);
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

test("mac: a memo opens over the timeline, pins, edits, and goes back with Escape, its back button or ⌘[", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("id:memo-sheet");
  await app.waitFor("text:/^No comments yet/");
  expect(app.shows("id:memo-dialog")).toBe(false);
  await app.press("id:open-memo-pin");
  await app.waitUntil(() => server.memos.find((m) => m.name === "memos/seed1")!.pinned);
  await app.press("id:open-memo-edit");
  await app.waitFor("id:composer-save >> nth=1");
  // Escape closes the editor first, then the memo.
  await app.keyboard.press("escape");
  await app.waitFor("id:composer-save >> nth=1", { state: "gone" });
  await app.keyboard.press("escape");
  await app.waitFor("id:memo-sheet", { state: "gone" });
  expect(app.shows("text:/^No comments yet/")).toBe(false);
  // The back button.
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("id:memo-sheet");
  await app.press("id:memo-page-back");
  await app.waitFor("id:memo-sheet", { state: "gone" });
  await app.press("id:memo-card-memos/seed2");
  await app.waitFor("id:memo-sheet");
  await app.keyboard.press("mod+[");
  await app.waitFor("id:memo-sheet", { state: "gone" });
  // The timeline is still there, as it was.
  expect(app.shows("text:/^A quote I liked\./")).toBe(true);
});

test("mac: a long memo shows whole on its page", async () => {
  const long = Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of a long note.`).join("\n\n");
  const server = fakeServer({ memos: [long, "Short one."] });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.waitFor("id:memo-page");
  // No limit inside a card: the page scrolls to the last line.
  await app.waitFor("Line 1 of a long note.");
  await app.scroll("text:/^Line 40 of/", 4000);
  await app.waitFor("Line 80 of a long note.");
}, SLOW_ON_CI);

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
  expect(app.shows("text:Studio")).toBe(true);
  // The Space is chosen from the sidebar's Space menu.
  await app.press("id:space-picker");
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
  await app.press("id:space-picker");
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

test("phone: the title's menu switches Spaces, and the compose sheet starts in the one shown", async () => {
  const server = fakeServer({ memos: SPACE_MEMOS, spaces: SPACES });
  const storage = { ...server.signedInStorage(), settings: JSON.stringify({ defaultVisibility: "PROTECTED" }) };
  const app = await open("./App.tsx", { network: server.routes, storage });
  await app.waitFor("text:/^Grandma/");
  await app.waitFor("id:space-title");
  const menu = JSON.stringify(app.nativeProps(titleMenu(app))!.props);
  for (const label of ["All Spaces", "🎨 Studio", "🌳 Family"]) expect(menu.includes(label)).toBe(true);
  await app.nativeEvent(titleMenu(app), "select", "spaces/studio");
  await app.waitFor("text:/^Kiln/");
  await app.waitFor("id:space-title >> text:Studio");
  expect(app.shows("text:/^Glaze/")).toBe(true);
  expect(app.shows("text:/^Grandma/")).toBe(false);
  await app.press("id:capture");
  // Its audience narrowed to the Space's members, its Space chosen, both under the sheet's title.
  await app.waitFor("Space members");
  await app.waitFor("🎨 Studio");
  await app.type("id:composer-input", "Kiln opens at nine");
  await app.press("id:composer-save");
  await app.waitFor("id:composer-input", { state: "gone" });
  const created = server.memos.find((m) => m.content === "Kiln opens at nine")!;
  expect(created.space).toBe("spaces/studio");
  expect(created.visibility).toBe("SPACE");
  // And back to All Spaces.
  await app.nativeEvent(titleMenu(app), "select", "all");
  await app.waitFor("text:/^Grandma/");
});

test("phone: without Spaces the home title is plain", async () => {
  const server = fakeServer({ memos: ["A note in no Space"] });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A note in no Space/");
  expect(app.shows("id:space-title")).toBe(false);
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
  // A PDF opens in the viewer, loaded with the session's token.
  await app.press("id:attachment-attachments/a");
  await app.waitFor("role:dialog[receipt.pdf]");
  await app.press("id:document-close");
  await app.waitFor("role:dialog[receipt.pdf]", { state: "gone" });
});

test("mac: the sidebar keeps the last run's Spaces, so it has its shape before the server answers", async () => {
  const server = fakeServer({ memos: SPACE_MEMOS, spaces: SPACES });
  const first = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await first.waitFor("id:space-picker");
  await first.press("id:space-picker");
  await first.press("id:space-studio");
  await first.waitFor("text:/^Kiln/");
  const kept = first.storage();
  expect(JSON.parse(kept[`spaces.${SERVER}.users/you`]!).map((s: { name: string }) => s.name)).toEqual(["spaces/studio", "spaces/family"]);
  first.dispose();
  // The next launch, offline for the Spaces: the kept list and the chosen Space still show.
  const offline = Object.fromEntries(
    Object.entries(server.routes).map(([key, handler]) => [
      key,
      key.includes("ListSpaces") ? () => ({ status: 503, headers: { "content-type": "application/json" }, body: "{}" }) : handler,
    ]),
  ) as typeof server.routes;
  const app = await open("./App.tsx", { ...desktop, network: offline, storage: kept });
  await app.waitFor("text:/^Kiln/");
  expect(app.shows("label:Space: Studio")).toBe(true);
  expect(app.shows("text:Tags")).toBe(true);
  await app.press("id:space-picker");
  expect(app.shows("id:space-family")).toBe(true);
});

test("mac: a link to a Space the last run's list lacks still opens it once the server lists it", async () => {
  const server = fakeServer({ memos: SPACE_MEMOS, spaces: SPACES });
  const stale = JSON.stringify([SPACES[0]]);
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: { [`spaces.${SERVER}.users/you`]: stale } });
  // Opened while signed out: it waits for the sign-in, then comes while the Spaces load.
  await app.openWithUrl("memos://space/family");
  await app.type("label:Server", SERVER);
  await app.type("label:Username", "you");
  await app.type("label:Password", "memos-dev");
  await app.press("id:sign-in");
  await app.waitFor("label:Space: Family");
  // The Family timeline: its memo, and not the memo in no Space that All Spaces shows.
  await app.waitFor("text:/^Grandma/");
  await app.waitFor("text:/^A note in no Space/", { state: "gone" });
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

test("mac: a card's menu follows the memo: Pin becomes Unpin", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\./");
  await app.press("id:memo-menu-memos/seed2");
  await app.press("role:menuitem[Pin]");
  await app.waitUntil(() => server.memos.find((m) => m.name === "memos/seed2")!.pinned);
  await app.press("id:memo-menu-memos/seed2");
  await app.press("role:menuitem[Unpin]");
  await app.waitUntil(() => !server.memos.find((m) => m.name === "memos/seed2")!.pinned);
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

test("mac: archiving a pinned memo and pressing Undo brings it back pinned", async () => {
  const server = fakeServer({ memos: [{ content: "Pinned plan", pinned: true }, "Other"] });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-menu-memos/seed0");
  await app.press("role:menuitem[Archive]");
  await app.waitFor("Memo archived");
  await app.press("Undo");
  await app.waitUntil(() => {
    const memo = server.memos.find((m) => m.name === "memos/seed0")!;
    return memo.state === "NORMAL" && memo.pinned;
  });
});

test("mac: a comment on a Space's memo is seen by the Space", async () => {
  const server = fakeServer({ memos: SPACE_MEMOS, spaces: SPACES });
  const storage = { ...server.signedInStorage(), [`space.${SERVER}.users/you`]: "spaces/studio" };
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage });
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("text:/^No comments yet/");
  await app.type("id:comment-input", "Booked it");
  await app.keyboard.press("enter");
  await app.waitFor("Booked it");
  const comment = server.memos.find((m) => m.content === "Booked it")!;
  expect(comment.visibility).toBe("SPACE");
  expect(comment.space).toBe("spaces/studio");
});

test("mac: a link to a memo no timeline shows opens it on its own page", async () => {
  const server = fakeServer({ memos: SEED });
  server.memos.push({ ...server.memos[0], name: "memos/old", content: "An old archived thought", state: "ARCHIVED" });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\./");
  await app.openWithUrl("memos://memo/old");
  await app.waitFor("text:/^An old archived thought/");
  expect(app.shows("Archived")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("text:/^An old archived thought/", { state: "gone" });
  expect(app.shows("text:/^A quote I liked\./")).toBe(true);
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

test("mac: a page that fails to load says so at the foot of the list, and retries", async () => {
  const memos = Array.from({ length: 45 }, (_, i) => `Note number ${i + 1}`);
  const server = fakeServer({ memos });
  server.control.failMore = true;
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Note number 1$/");
  await app.scroll("id:timeline", 20000);
  await app.waitFor("Couldn’t load more memos");
  expect(app.shows("Couldn’t refresh")).toBe(false);
  server.control.failMore = false;
  await app.press("Retry");
  await app.scroll("id:timeline", 20000);
  await app.waitFor("text:/^Note number 45$/");
}, SLOW_ON_CI);

test("pictures show as thumbnails and open whole", async () => {
  const server = fakeServer({ memos: SEED });
  server.memos.push({
    ...server.memos[0],
    name: "memos/pics",
    content: "Harbor at dusk",
    createTime: "2026-12-07T09:00:00Z",
    attachments: [
      { name: "attachments/p1", filename: "dusk.png", type: "image/png", size: "2048" },
      { name: "attachments/p2", filename: "dawn.png", type: "image/png", size: "2048" },
    ],
  } as never);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const image = { headers: { "content-type": "image/png" }, body: atob(png) };
  const routes = {
    ...server.routes,
    [`${SERVER}/file/attachments/p1/dusk.png?thumbnail=true`]: image,
    [`${SERVER}/file/attachments/p1/dusk.png`]: image,
    [`${SERVER}/file/attachments/p2/dawn.png?thumbnail=true`]: image,
    [`${SERVER}/file/attachments/p2/dawn.png`]: image,
  };
  const app = await open("./App.tsx", { ...desktop, network: routes, storage: server.signedInStorage() });
  await app.waitFor("id:attachment-attachments/p1");
  await app.press("id:attachment-attachments/p1");
  await app.waitFor("role:dialog[dusk.png]");
  expect(app.shows("1 of 2")).toBe(true);
  // → and the arrow step through the memo's pictures.
  await app.keyboard.press("right");
  await app.waitFor("role:dialog[dawn.png]");
  expect(app.enabled("id:lightbox-next")).toBe(false);
  await app.press("id:lightbox-previous");
  await app.waitFor("role:dialog[dusk.png]");
  await app.keyboard.press("escape");
  await app.waitFor("role:dialog[dusk.png]", { state: "gone" });
  const files = app.requests().filter((r) => r.url.includes("/file/"));
  // The files need the session: each request carries its bearer token.
  expect(files.length).toBeGreaterThan(0);
  expect(files.every((r) => (r.headers.authorization ?? r.headers.Authorization) === "Bearer token-1")).toBe(true);
});

test("mac: two quick changes that both fail leave the memo as it was", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("id:open-memo-pin");
  server.control.failUpdates = true;
  // Pin, then unpin before the first answer comes back; both are refused.
  await app.press("id:open-memo-pin");
  await app.press("id:open-memo-pin");
  await app.waitFor("Couldn’t unpin the memo.");
  await app.wait(800);
  expect(app.shows("Pinned")).toBe(false);
});

test("mac: a pasted picture uploads and goes with the memo; a removed one is forgotten", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\./");
  await app.paste("id:composer-input", { files: ["./assets/icon.png"] });
  await app.waitUntil(() => server.attachments.length === 1);
  await app.paste("id:composer-input", { files: ["./assets/icon.png"] });
  await app.waitUntil(() => server.attachments.length === 2);
  await app.press("label:Remove icon.png >> nth=1");
  await app.waitUntil(() => server.attachments.length === 1);
  await app.type("id:composer-input", "The new icon");
  await app.keyboard.press("mod+enter");
  await app.waitFor("text:/^The new icon/");
  const memo = server.memos.find((m) => m.content === "The new icon")!;
  expect(memo.attachments?.map((a) => a.filename)).toEqual(["icon.png"]);
  expect(app.shows("id:composer-files")).toBe(false);
});

test("phone: a pasted picture makes a memo of only a picture", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\./");
  await app.press("id:capture");
  await app.paste("id:composer-input", { files: ["./assets/icon.png"] });
  await app.waitUntil(() => server.attachments.length === 1);
  await app.waitUntil(() => app.enabled("id:composer-save"));
  await app.press("id:composer-save");
  await app.waitUntil(() => server.memos.some((m) => m.attachments?.[0]?.filename === "icon.png"));
  expect(server.memos.find((m) => m.attachments?.length)!.content ?? "").toBe("");
});

test("mac: files picked with the paperclip go with the memo", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\./");
  app.onPick(() => [{ name: "notes.txt", type: "text/plain", data: new Uint8Array([104, 105]) }]);
  await app.press("id:composer-attach");
  await app.waitFor("notes.txt");
  await app.waitUntil(() => server.attachments.length === 1);
  await app.type("id:composer-input", "Meeting notes");
  await app.keyboard.press("mod+enter");
  await app.waitFor("text:/^Meeting notes/");
  expect(server.memos.find((m) => m.content === "Meeting notes")!.attachments?.[0]?.filename).toBe("notes.txt");
});

test("mac: editing a memo removes a file from it", async () => {
  const server = fakeServer({ memos: SEED });
  server.attachments.push({ name: "attachments/old", filename: "receipt.pdf", type: "application/pdf", size: "2048" });
  server.memos[0].attachments = [server.attachments[0]];
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.press("id:open-memo-edit");
  await app.press("label:Remove receipt.pdf");
  await app.press("id:composer-save >> nth=1");
  await app.waitUntil(() => (server.memos[0].attachments ?? []).length === 0);
});

test("mac: the sidebar steps aside in a narrow window, and comes back on request", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("id:nav-home");
  await app.setViewport(700, 700);
  await app.waitFor("id:nav-home", { state: "gone" });
  await app.press("id:show-sidebar");
  await app.waitFor("id:nav-home");
  await app.keyboard.press("mod+ctrl+s");
  await app.waitFor("id:nav-home", { state: "gone" });
  // Wide again: the sidebar is back by itself.
  await app.setViewport(1280, 800);
  await app.waitFor("id:nav-home");
  await app.press("id:toggle-sidebar");
  await app.waitFor("id:nav-home", { state: "gone" });
});

/** A comment on the harbor memo, by someone else: Memos 26.11.2 lists it with memos unless filtered out. */
const WITH_COMMENT = [...SEED, { content: "What a walk", parent: "memos/seed1", creator: "users/mira", visibility: "PROTECTED" }];

test("phone: comments are memos with a parent (Memos 26.11.2): kept out of the timeline, listed and written as memos", async () => {
  const server = fakeServer({ memos: WITH_COMMENT });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  expect(app.shows("What a walk")).toBe(false);
  expect(String(server.requests["MemoService/ListMemos"].filter)).toMatch(/^parent == null && /);
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("What a walk");
  expect(server.requests["MemoService/ListMemos"].filter).toBe('parent == "memos/seed1"');
  await app.type("id:comment-input", "Lovely");
  await app.press("role:button[Send]");
  await app.waitFor("Lovely");
  expect(server.requests["MemoService/CreateMemo"].memo).toMatchObject({ content: "Lovely", parent: "memos/seed1" });
  expect(server.calls).not.toContain("MemoService/CreateMemoComment");
  expect(server.calls).not.toContain("MemoService/ListMemoComments");
});

test("mac: comments go through their own API on a server before Memos 26.11.2", async () => {
  const server = fakeServer({ memos: WITH_COMMENT, version: "26.11.0" });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  expect(String(server.requests["MemoService/ListMemos"].filter)).not.toContain("parent");
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("What a walk");
  await app.type("id:comment-input", "Lovely");
  await app.keyboard.press("enter");
  await app.waitFor("Lovely");
  expect(server.requests["MemoService/CreateMemoComment"]).toMatchObject({ parent: "memos/seed1", comment: { content: "Lovely" } });
  expect(server.memos.find((m) => m.content === "Lovely")!.parent).toBe("memos/seed1");
});

test("mac: on Memos 26.11.2 a comment is kept out of tag counts and the Library's totals", async () => {
  const server = fakeServer({ memos: [...SEED, { content: "Same #walks here", parent: "memos/seed1" }] });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  await app.waitUntil(() => !!server.requests["UserService/GetUserStats"]);
  expect(server.requests["UserService/GetUserStats"].filter).toMatch(/^parent == null/);
});
