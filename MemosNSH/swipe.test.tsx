// A card's swipe actions on a phone: a swipe right pins it (restores it, in the archive), a swipe left shows Archive and
// Delete, and a long swipe runs the action at the edge. The Mac keeps them in its menus.
import { expect, open, test } from "nsh/test";
import { fakeServer } from "./tests/fakeServer";

const SEED = ["Morning light over the harbor. #walks", "A quote I liked. #quote"];
const desktop = { platform: "macos" as const, width: 1280, height: 800 };
/** Long enough for a let-go row to spring to rest. */
const SETTLE = 600;

test("phone: a swipe right shows Pin, and pressing it pins the memo", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\\./");
  expect(app.shows("id:swipe-pin")).toBe(false);
  await app.drag("id:memo-card-memos/seed1", { x: 100 });
  await app.wait(SETTLE);
  await app.press("id:swipe-pin");
  await app.waitUntil(() => server.memos.find((m) => m.name === "memos/seed1")!.pinned === true);
  await app.waitFor("Pinned");
  // It closes as it runs.
  await app.waitFor("id:swipe-pin", { state: "gone" });
});

test("phone: a swipe left shows Archive and Delete; a press on the card closes them", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\\./");
  await app.drag("id:memo-card-memos/seed1", { x: -120 });
  await app.waitFor("id:swipe-archive");
  expect(app.shows("id:swipe-delete")).toBe(true);
  // The press closes the actions rather than opening the memo.
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("id:swipe-archive", { state: "gone" });
  expect(app.shows("id:comment-input")).toBe(false);
  // Opening another card's actions closes the first's.
  await app.drag("id:memo-card-memos/seed1", { x: -120 });
  await app.waitFor("id:swipe-archive");
  await app.drag("id:memo-card-memos/seed0", { x: 100 });
  await app.waitFor("id:swipe-pin");
  await app.waitFor("id:swipe-archive", { state: "gone" });
});

test("phone: a drag up a card scrolls the timeline, and shows no actions", async () => {
  const server = fakeServer({ memos: Array.from({ length: 12 }, (_, i) => `Memo number ${i + 1}, long enough to fill the card.`) });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Memo number 1,/");
  const before = app.layout("id:memo-card-memos/seed1")!.y;
  await app.drag("id:memo-card-memos/seed1", { y: -200 });
  await app.wait(SETTLE);
  expect(app.layout("id:memo-card-memos/seed1")!.y).toBeLessThan(before - 100);
  expect(app.shows("id:swipe-archive")).toBe(false);
  expect(app.shows("id:swipe-pin")).toBe(false);
});

test("phone: Delete from a swipe asks first", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\\./");
  app.onDialog((dialog) => {
    expect(dialog.title).toBe("Delete “A quote I liked.”?");
    return "Delete";
  });
  await app.drag("id:memo-card-memos/seed1", { x: -120 });
  await app.wait(SETTLE);
  await app.press("id:swipe-delete");
  await app.waitFor("text:/^A quote I liked\\./", { state: "gone" });
  expect(server.memos.some((m) => m.name === "memos/seed1")).toBe(false);
});

test("phone: a long swipe left archives the memo, and Undo brings it back", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\\./");
  await app.drag("id:memo-card-memos/seed1", { x: -320 });
  await app.waitFor("Memo archived");
  await app.waitUntil(() => server.memos.find((m) => m.name === "memos/seed1")!.state === "ARCHIVED");
  await app.waitFor("text:/^A quote I liked\\./", { state: "gone" });
  await app.press("Undo");
  await app.waitFor("text:/^A quote I liked\\./");
  await app.waitUntil(() => server.memos.find((m) => m.name === "memos/seed1")!.state === "NORMAL");
});

test("phone: in the archive a long swipe right restores the memo", async () => {
  const server = fakeServer({ memos: [{ content: "An old thought", state: "ARCHIVED" }, "Today"] });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.openWithUrl("memos://archive");
  await app.waitFor("text:/^An old thought/");
  await app.drag("id:memo-card-memos/seed0", { x: 320 });
  await app.waitFor("Memo restored");
  await app.waitUntil(() => server.memos.find((m) => m.name === "memos/seed0")!.state === "NORMAL");
});

test("phone: someone else's memo has no swipe actions", async () => {
  const server = fakeServer({ memos: [{ content: "Mira's note", creator: "users/mira", visibility: "PROTECTED" }, "Mine"] });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Mine/");
  await app.press("id:home-more");
  await app.press("Everyone");
  await app.waitFor("text:/^Mira's note/");
  await app.drag("id:memo-card-memos/seed0", { x: 100 });
  await app.drag("id:memo-card-memos/seed0", { x: -120 });
  expect(app.shows("id:swipe-pin")).toBe(false);
  expect(app.shows("id:swipe-archive")).toBe(false);
});

test("mac: a drag across a card shows no swipe actions", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^A quote I liked\\./");
  await app.drag("id:memo-card-memos/seed1", { x: -120 });
  expect(app.shows("id:swipe-archive")).toBe(false);
  expect(server.memos.find((m) => m.name === "memos/seed1")!.state).not.toBe("ARCHIVED");
});
