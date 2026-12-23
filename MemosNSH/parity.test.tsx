// More of the SwiftUI app's features: the Everyone timeline, saved views, access tokens and writing out a date typed
// the way people say it. On a phone (iOS, the default) unless a test says the Mac, as a user takes the steps.
import { expect, open, test } from "nsh/test";
import { fakeServer } from "./tests/fakeServer";

const desktop = { platform: "macos" as const, width: 1280, height: 800 };

const SEED = [
  "## This week\n\n- [ ] Write the changelog #work",
  "Morning light over the harbor. #walks",
  { content: "Mira's shared note on the harbor", creator: "users/mira", visibility: "PROTECTED" },
  { content: "Mira's private diary", creator: "users/mira", visibility: "PRIVATE" },
];

const VIEW = { name: "users/you/views/work", title: "Work tasks", filter: 'tag in ["work"] && has_incomplete_tasks', icon: { emoji: "🛠️" } };

test("phone: Everyone shows memos others share, Mine only the user's own", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  expect(app.shows("text:/^Mira's shared note/")).toBe(false);
  await app.press("id:home-more");
  await app.press("Everyone");
  await app.waitFor("text:/^Mira's shared note/");
  await app.waitFor("text:/^Morning light/");
  expect(app.shows("text:/^Mira's private diary/")).toBe(false);
  // No creator clause: the server lists what the user may read.
  expect(server.requests["MemoService/ListMemos"].filter ?? "").not.toContain("creator ==");
  // The choice is kept for the account.
  await app.waitUntil(() => Object.keys(app.storage()).some((k) => k.startsWith("timeline.everyone.")));
  await app.press("id:home-more");
  await app.press("Mine");
  await app.waitFor("text:/^Mira's shared note/", { state: "gone" });
});

test("phone: a saved view in the Library opens its memos, and is renamed and deleted", async () => {
  const server = fakeServer({ memos: SEED, views: [VIEW] });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.openWithUrl("memos://library");
  await app.waitFor("Saved views");
  await app.waitFor("Work tasks");
  // Its filter in words under its name.
  expect(app.shows("#work · Open tasks")).toBe(true);
  await app.press("id:view-work");
  await app.waitFor("text:/^Write the changelog/");
  expect(app.shows("text:/^Morning light/")).toBe(false);
  expect(server.requests["MemoService/ListMemos"].filter).toBe(
    'parent == null && creator == "users/you" && (tag in ["work"] && has_incomplete_tasks)',
  );
  // Rename… from the page's menu.
  await app.press("id:page-more");
  await app.press("Rename…");
  await app.waitFor("id:view-name");
  await app.clear("id:view-name");
  await app.type("id:view-name", "Work");
  await app.press("id:view-save");
  await app.waitUntil(() => server.views[0]?.title === "Work");
  // Delete, after asking.
  app.onDialog((dialog) => (dialog.title === "Delete “Work”?" ? "Delete" : null));
  await app.press("id:page-more");
  await app.press("Delete view");
  await app.waitUntil(() => server.views.length === 0);
});

test("phone: a search is saved as a view, and opens", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.press("id:bottom-search");
  await app.press("id:filter-openTasks");
  await app.type("id:search-field", "changelog");
  await app.waitFor("text:/1 memo contains “changelog”/");
  await app.press("id:search-save");
  await app.waitFor("id:view-name");
  expect(app.value("id:view-name")).toBe("Changelog");
  await app.type("id:view-emoji", "📝");
  await app.press("id:view-save");
  await app.waitUntil(() => server.views.length === 1);
  expect(server.views[0].filter).toBe('content.contains("changelog") && has_incomplete_tasks');
  expect(server.views[0].icon?.emoji).toBe("📝");
  // The new view opens on its own page: its memos, by its filter.
  await app.waitUntil(() => String(server.requests["MemoService/ListMemos"].filter).endsWith('(content.contains("changelog") && has_incomplete_tasks)'));
  await app.waitFor("text:/^Write the changelog/");
});

test("mac: saved views are in the sidebar; search saves one from its toolbar", async () => {
  const server = fakeServer({ memos: SEED, views: [VIEW] });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.press("id:nav-view-work");
  await app.waitFor("text:/^Write the changelog/");
  await app.waitFor("text:/^Morning light/", { state: "gone" });
  await app.press("id:nav-search");
  await app.type("id:search-field", "harbor");
  await app.waitFor("text:/1 memo contains “harbor”/");
  await app.press("id:search-save");
  await app.press("id:view-save");
  await app.waitUntil(() => server.views.length === 2);
  await app.waitFor("id:nav-view-view-1");
});

test("mac: Everyone in the sidebar's picker shows memos others share", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.press("id:space-picker");
  await app.press("id:scope-everyone");
  await app.waitFor("text:/^Mira's shared note/");
});

test("mac: the picker is hidden where nobody else's memos are readable", async () => {
  const server = fakeServer({ memos: ["Only mine"] });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Only mine/");
  await app.waitUntil(() => server.calls.filter((c) => c === "MemoService/ListMemos").length >= 2);
  await app.wait(100);
  expect(app.shows("id:space-picker")).toBe(false);
});

test("phone: access tokens are listed, made (the secret shown once) and revoked", async () => {
  const server = fakeServer({
    memos: SEED,
    tokens: [{ name: "users/you/personalAccessTokens/old", description: "Old script", createTime: "2026-11-01T00:00:00Z" }],
  });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.openWithUrl("memos://settings");
  await app.press("id:open-tokens");
  await app.waitFor("Old script");
  expect(app.shows("text:/Never used · Never expires/")).toBe(true);
  await app.press("id:new-token");
  await app.type("id:token-description", "Shortcuts");
  await app.press("id:token-create");
  await app.waitFor("id:token-secret");
  expect(app.shows("memos_pat_secret1")).toBe(true);
  expect(server.requests["UserService/CreatePersonalAccessToken"].expiresInDays).toBe(90);
  await app.press("id:token-done");
  await app.waitFor("Shortcuts");
  app.onDialog(() => "Revoke");
  await app.press("id:revoke-old");
  await app.waitUntil(() => server.tokens.every((t) => t.description !== "Old script"));
  await app.waitFor("Old script", { state: "gone" });
});

test("phone: a date typed the way people say it is offered written out", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.press("id:capture");
  await app.type("id:composer-input", "Call mom tomorrow 8pm");
  await app.waitFor("id:date-suggestion");
  await app.press("id:date-suggestion");
  await app.waitUntil(() => /^Call mom \w{3}, \w{3} \d{1,2}, \d{4} at 8:00 PM$/.test(app.value("id:composer-input") ?? ""));
  // Written out, it names a year: nothing more to offer.
  await app.waitFor("id:date-suggestion", { state: "gone" });
});

for (const environment of [undefined, desktop]) {
  test(`${environment ? "Mac" : "phone"}: return goes on with a list, and ends it from an empty item`, async () => {
    const server = fakeServer({ memos: SEED });
    const app = await open("./App.tsx", { ...environment, network: server.routes, storage: server.signedInStorage() });
    await app.waitFor("text:/^Morning light/");
    if (!environment) await app.press("id:capture");
    const text = () => app.value("id:composer-input");
    const type = (typed: string) => app.type("id:composer-input", typed);
    await type("- [x] milk\n");
    await app.waitUntil(() => text() === "- [x] milk\n- [ ] ");
    await type("eggs\n");
    await app.waitUntil(() => text() === "- [x] milk\n- [ ] eggs\n- [ ] ");
    await type("\n");
    await app.waitUntil(() => text() === "- [x] milk\n- [ ] eggs\n");
    await type("9. nine\n");
    await app.waitUntil(() => text() === "- [x] milk\n- [ ] eggs\n9. nine\n10. ");
    // Pasted lines go in as they are.
    await app.paste("id:composer-input", { text: "ten\n- a\n" });
    await app.waitUntil(() => text() === "- [x] milk\n- [ ] eggs\n9. nine\n10. ten\n- a\n");
  });
}
