// The app's flows on a Mac: the memo page, the sidebar, search and settings.
import { expect, open, test } from "nsh/test";
import { fakeServer } from "./tests/fakeServer";
import { desktop, SEED, SLOW_ON_CI } from "./tests/flows";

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

test("mac: a closed window comes back from the Dock as it was, and from the menu bar's commands", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light over the harbor\./");
  const visible = () => app.window("main").state()?.visible === true;
  await app.type("id:composer-input", "Half a thought");
  await app.window("main").pressClose();
  await app.waitUntil(() => !visible());
  expect(app.quit()).toBe(false);
  await app.reopen();
  await app.waitUntil(visible);
  expect(app.shows("text:/^Morning light over the harbor\./")).toBe(true);
  expect(app.value("id:composer-input")).toBe("Half a thought");
  // ⌘, with the window closed: the settings, in the window.
  await app.window("main").pressClose();
  await app.waitUntil(() => !visible());
  await app.keyboard.press("mod+,");
  await app.waitUntil(visible);
});

test("mac: deleting asks in the app's own dialog, and only Delete deletes", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed2");
  await app.press("id:open-memo-more");
  await app.press("Delete…");
  await app.waitFor("Delete “A quote I liked.”?");
  await app.press("id:confirm-cancel");
  await app.waitFor("id:confirm", { state: "gone" });
  expect(server.memos.some((m) => m.name === "memos/seed2")).toBe(true);
  await app.press("id:open-memo-more");
  await app.press("Delete…");
  await app.press("id:confirm-action");
  await app.waitFor("id:confirm", { state: "gone" });
  await app.waitFor("id:memo-card-memos/seed2", { state: "gone" });
  expect(server.memos.some((m) => m.name === "memos/seed2")).toBe(false);
});
