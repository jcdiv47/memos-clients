// Comments, on servers before and after Memos 26.11.2.
import { expect, open, test } from "nsh/test";
import { fakeServer, SERVER } from "./tests/fakeServer";
import { desktop, SEED, SPACE_MEMOS, SPACES, WITH_COMMENT } from "./tests/flows";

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
