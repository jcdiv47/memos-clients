// The features the SwiftUI app had and this one gained: reactions, the Inbox, moving memos between Spaces, share
// links, links between memos, search's quick filters, the Library, hidden sensitive memos, tag completion and the
// server's default visibility. On a phone (iOS, the default), as a user takes the steps.
import { expect, open, test } from "nsh/test";
import { fakeServer } from "./tests/fakeServer";

const SEED = [
  "## This week\n\n- [ ] Write the changelog\n- [x] Draft the capture spec #work",
  "Morning light over the harbor. #walks",
  "A quote I liked. #quote",
];

/** What the app handed to the fake share sheet, once it has handed `count` things. */
async function sharesOf(app: Awaited<ReturnType<typeof open>>, count: number): Promise<unknown[]> {
  for (let i = 0; i < 100; i += 1) {
    const shares = (await app.fake("nsh-extra/share", "shares")) as unknown[];
    if (shares.length >= count) return shares;
    await app.wait(50);
  }
  throw new Error(`the app shared fewer than ${count} things`);
}

const desktop = { platform: "macos" as const, width: 1280, height: 800 };

const SPACES = [
  { name: "spaces/studio", title: "Studio", icon: { emoji: "🎨" } },
  { name: "spaces/family", title: "Family", icon: { emoji: "🌳" } },
];

test("phone: a reaction on the open memo is joined and taken back", async () => {
  const server = fakeServer({
    memos: [{ content: "Celebrate the launch", reactions: [{ name: "memos/seed0/reactions/a", creator: "users/mira", reactionType: "🎉" }] }],
  });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.waitFor("label:🎉 1");
  // Pressing someone's reaction adds the user's own.
  await app.press("id:reaction-🎉");
  await app.waitFor("label:🎉 2, yours");
  await app.waitUntil(() => (server.memos[0].reactions ?? []).length === 2);
  expect(server.requests["MemoService/UpsertMemoReaction"]).toEqual({ parent: "memos/seed0", reaction: { reactionType: "🎉" } });
  // Pressing it again takes it back.
  await app.press("id:reaction-🎉");
  await app.waitFor("label:🎉 1");
  await app.waitUntil(() => (server.memos[0].reactions ?? []).length === 1);
  expect(server.calls).toContain("MemoService/DeleteMemoReaction");
});

test("phone: the reaction picker opens a tray, adds a reaction, and closes", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.press("id:reaction-add");
  await app.waitFor("id:react-👍");
  expect(app.shows("id:react-🌱")).toBe(true);
  await app.press("id:react-🎉");
  await app.waitFor("label:🎉 1, yours");
  await app.waitUntil(() => !app.shows("id:react-👍"));
  await app.waitUntil(() => (server.memos.find((m) => m.name === "memos/seed1")!.reactions ?? []).length === 1);
  // Opening it again marks the user's reaction and pressing it takes it back.
  await app.press("id:reaction-add");
  await app.waitFor("label:🎉, yours");
  await app.press("id:react-🎉");
  await app.waitUntil(() => (server.memos.find((m) => m.name === "memos/seed1")!.reactions ?? []).length === 0);
});

test("mac: the smile offers the instance's emoji (before Memos 26.11.1), and adds one", async () => {
  const server = fakeServer({ memos: SEED, version: "26.11.0" });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.press("id:reaction-add");
  // The instance's own emoji, not the defaults.
  await app.waitFor("id:react-🌱");
  expect(app.shows("id:react-😂")).toBe(false);
  await app.press("id:react-🎉");
  await app.waitFor("label:🎉 1, yours");
  await app.waitUntil(() => (server.memos.find((m) => m.name === "memos/seed1")!.reactions ?? []).length === 1);
});

test("mac: from Memos 26.11.1, which names no emoji, the smile offers the app's own", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.press("id:reaction-add");
  await app.waitFor("id:react-😂");
  expect(app.shows("id:react-🌱")).toBe(true);
  // The removed setting is never asked for.
  expect(server.requests["InstanceService/GetInstanceSetting"]?.name).not.toBe("instance/settings/MEMO_RELATED");
});

test("phone: a card shows its memo's reactions", async () => {
  const server = fakeServer({
    memos: [
      {
        content: "Celebrate the launch",
        reactions: [
          { name: "memos/seed0/reactions/a", creator: "users/mira", reactionType: "🎉" },
          { name: "memos/seed0/reactions/b", creator: "users/you", reactionType: "🎉" },
        ],
      },
    ],
  });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Celebrate/");
  await app.waitFor("label:🎉 2, yours");
});

test("phone: the Inbox lists comments and invitations, opens a memo, and joins a Space", async () => {
  const server = fakeServer({
    memos: SEED,
    notifications: [
      {
        name: "users/you/notifications/1",
        sender: "users/mira",
        senderUser: { name: "users/mira", username: "mira", displayName: "Mira" },
        type: "MEMO_COMMENT",
        status: "UNREAD",
        createTime: "2026-12-09T08:00:00Z",
        memoComment: { memo: "memos/c1", relatedMemo: "memos/seed1", memoSnippet: "What a view!" },
      },
      {
        name: "users/you/notifications/2",
        sender: "users/mira",
        senderUser: { name: "users/mira", username: "mira", displayName: "Mira" },
        type: "SPACE_INVITATION",
        status: "UNREAD",
        createTime: "2026-12-08T08:00:00Z",
        spaceInvitation: { spaceInvitation: "spaces/garden/invitations/9", space: { name: "spaces/garden", title: "Garden" }, state: "PENDING" },
      },
    ],
  });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  // The bell says something is unread.
  await app.waitFor("label:Inbox, 2 unread");
  await app.press("id:open-inbox");
  await app.waitFor("Mira commented on your memo");
  expect(app.shows("What a view!")).toBe(true);
  expect(app.shows("Mira invited you to Garden")).toBe(true);
  await app.press("id:invitation-join");
  await app.waitFor("You joined Garden");
  expect(server.calls).toContain("SpaceService/AcceptSpaceInvitation");
  await app.waitUntil(() => server.notifications.find((n) => n.name === "users/you/notifications/2")!.status === "ARCHIVED");
  // Opening the comment's memo marks it done.
  await app.press("id:notification-open");
  await app.waitFor("text:/^Morning light over the harbor\./");
  await app.waitUntil(() => server.notifications.find((n) => n.name === "users/you/notifications/1")!.status === "ARCHIVED");
});

test("phone: an empty Inbox says the user is caught up", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.openWithUrl("memos://inbox");
  await app.waitFor("You’re all caught up");
});

test("phone: a memo moves into a Space, its audience narrowing to the members", async () => {
  const server = fakeServer({ memos: [{ content: "Shared shopping list", visibility: "PROTECTED" }], spaces: SPACES });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.press("id:memo-page-more");
  // The Spaces under "Move to", the memo's own checked.
  await app.press("id:memo-move:spaces/family");
  await app.waitUntil(() => server.memos[0].space === "spaces/family");
  expect(server.memos[0].visibility).toBe("SPACE");
  expect(server.requests["MemoService/UpdateMemo"].updateMask).toBe("space,visibility");
  // And out again: the members' memo turns private.
  await app.waitFor("Delete…", { state: "gone" });
  await app.press("id:memo-page-more");
  await app.press("id:memo-move:none");
  await app.waitUntil(() => !server.memos[0].space);
  expect(server.memos[0].visibility).toBe("PRIVATE");
});

test("phone: Create share link copies a link anyone can open", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.press("id:memo-page-more");
  await app.press("Create share link");
  await app.waitFor("Share link copied");
  await app.waitFor("Create share link", { state: "gone" });
  expect(app.clipboard()).toBe("https://memos.test/memos/shares/share-token-1");
  await app.press("id:memo-page-more");
  await app.press("Copy link");
  await app.waitFor("Link copied");
  expect(app.clipboard()).toBe("https://memos.test/memos/seed1");
});

test("phone: Share beside the comment box hands the memo's link to the share sheet", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.fake("nsh-extra/share", "answer", [{ action: "shared", target: "com.apple.UIKit.activity.Message" }]);
  await app.press("id:memo-card-memos/seed1");
  await app.press("id:memo-page-share");
  const [shared] = (await sharesOf(app, 1)) as { title: string; text: string; url: string; anchored: boolean }[];
  expect(shared.url).toBe("https://memos.test/memos/seed1");
  expect(shared.title).toBe("Morning light over the harbor.");
  expect(shared.anchored).toBe(true);
  // The comment box stays beside it.
  expect(app.shows("id:comment-input")).toBe(true);
});

test("phone: on the device Share hands over the memo's text, and copies it where there is no share sheet", async () => {
  const app = await open("./App.tsx", { network: {} });
  await app.press("id:on-device");
  await app.press("id:capture");
  await app.type("id:composer-input", "Local thought #ideas");
  await app.press("id:composer-save");
  await app.press("text:/^Local thought/");
  // No share sheet yet (headless until the test answers): the text goes to the clipboard instead.
  await app.press("id:memo-page-share");
  await app.waitFor("Sharing isn’t available here.");
  expect(app.clipboard()).toBe("Local thought #ideas");
  await app.fake("nsh-extra/share", "answer", [{ action: "shared" }]);
  await app.press("id:memo-page-share");
  const [shared] = (await sharesOf(app, 1)) as { text: string; url: string | null }[];
  expect(shared.text).toBe("Local thought #ideas");
  expect(shared.url).toBe(null);
  expect(app.requests().length).toBe(0);
});

test("mac: Share… in a card's menu opens the share sheet", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.fake("nsh-extra/share", "answer", [{ action: "shared" }]);
  await app.press("id:memo-menu-memos/seed2");
  await app.press("id:memo-share");
  const [shared] = (await sharesOf(app, 1)) as { url: string }[];
  expect(shared.url).toBe("https://memos.test/memos/seed2");
});

test("phone: Link a memo finds one by its words, and both show the link", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.press("id:memo-page-more");
  await app.press("Link a memo…");
  await app.type("id:link-search", "quote");
  await app.press("id:link-candidate-memos/seed2");
  await app.waitFor("Memo linked");
  await app.waitFor("id:link-memos/seed2");
  expect(server.requests["MemoService/SetMemoRelations"].relations[0].relatedMemo.name).toBe("memos/seed2");
  // The linked memo lists where it is linked from.
  await app.press("id:link-memos/seed2");
  await app.waitFor("id:backlink-memos/seed1");
});

test("phone: search's quick filters narrow the memos, alone or with words", async () => {
  const server = fakeServer({ memos: [...SEED, "See https://memos.example for the docs #work"] });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.press("id:bottom-search");
  await app.press("id:filter-openTasks");
  await app.waitFor("Write the changelog");
  expect(app.shows("text:/^Morning light/")).toBe(false);
  expect(server.requests["MemoService/ListMemos"].filter).toContain("has_incomplete_tasks");
  await app.press("id:filter-openTasks");
  await app.press("id:filter-links");
  await app.waitFor("text:/^See https/");
  expect(app.shows("Write the changelog")).toBe(false);
  // With words too.
  await app.type("id:search-field", "docs");
  await app.waitFor("text:/1 memo contains “docs” · Links/");
});

test("phone: the Library shows activity, and a day opens its memos", async () => {
  const server = fakeServer({ memos: SEED });
  const today = new Date();
  // Two memos written today, one a week ago.
  server.memos[0].createTime = new Date(today.getTime() - 60_000).toISOString();
  server.memos[1].createTime = new Date(today.getTime() - 120_000).toISOString();
  server.memos[2].createTime = new Date(today.getTime() - 7 * 86_400_000).toISOString();
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.openWithUrl("memos://library");
  await app.waitFor("id:heatmap");
  await app.waitFor("Day streak");
  expect(app.shows("id:stat-memos")).toBe(true);
  const pad = (n: number) => String(n).padStart(2, "0");
  const key = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  await app.press(`id:day-${key}`);
  await app.waitFor("text:/^A quote I liked/", { state: "gone" });
  await app.waitFor("text:/^Morning light/");
  expect(server.requests["MemoService/ListMemos"].filter).toContain("created_ts >=");
});

test("phone: the Library's Files lists every attached file", async () => {
  const server = fakeServer({ memos: SEED });
  server.memos[1].attachments = [{ name: "attachments/f1", filename: "notes.pdf", type: "application/pdf", size: "2048" }];
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.openWithUrl("memos://library/attachments");
  await app.waitFor("1 file");
  expect(app.shows("notes.pdf")).toBe(true);
});

test("phone: a memo with a sensitive tag stays hidden until shown", async () => {
  const server = fakeServer({ memos: ["Diary entry, private thoughts #diary", "Groceries"], sensitiveTags: ["diary"] });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Groceries/");
  await app.waitFor("Sensitive content");
  expect(app.shows("text:/^Diary entry/")).toBe(false);
  await app.press("id:reveal-memo");
  await app.waitFor("text:/^Diary entry/");
});

test("phone: the composer completes a tag being typed", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.press("id:capture");
  await app.type("id:composer-input", "Sunset again #wa");
  await app.press("id:tag-suggestion-walks");
  await app.waitUntil(() => app.value("id:composer-input") === "Sunset again #walks ");
});

test("mac: the default visibility comes from the server and goes back to it", async () => {
  const server = fakeServer({ memos: SEED, defaultVisibility: "PROTECTED" });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  // The account's default, set on the web, is the composer's.
  await app.waitFor("id:composer-visibility");
  await app.waitUntil(() => JSON.parse(app.storage().settings ?? "{}").defaultVisibility === "PROTECTED");
  // The Mac's Settings, where the choice is a drawn select (the phone's is the system's menu).
  await app.openWithUrl("memos://settings");
  await app.press("id:default-visibility");
  await app.press("Public");
  await app.waitUntil(() => server.requests["UserService/UpdateUserSetting"]?.userSetting?.generalSetting?.memoVisibility === "PUBLIC");
  expect(server.requests["UserService/UpdateUserSetting"].updateMask).toBe("memo_visibility");
});

test("phone: memos://new?text= starts a memo with the text", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.openWithUrl("memos://new?text=From%20a%20link");
  await app.waitUntil(() => app.value("id:composer-input") === "From a link");
});

test("phone: fenced code is colored by its language, in both appearances", async () => {
  const server = fakeServer({
    memos: ["Retry helper\n\n```swift\nstruct Retry {\n    let count = 3\n}\n```\n\n```\nstruct plain\n```"],
  });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Retry helper/");
  for (const scheme of ["light", "dark"] as const) {
    await app.setColorScheme(scheme);
    // The keyword takes the code palette's color; the same word in a block that names no language stays plain.
    const keyword = app.spanStyle("text:struct Retry").color;
    const plain = app.spanStyle("text:struct plain").color;
    expect(keyword).not.toBe(plain);
  }
});

test("phone: a formula is read as one, not shown with its dollar signs", async () => {
  const server = fakeServer({ memos: ["Energy: $E = mc^2$ and done"] });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Energy:/");
  // Read as a formula: its `$` delimiters are not shown (headless tests see a formula as its text).
  expect(app.texts().some((text) => text.includes("$"))).toBe(false);
});
