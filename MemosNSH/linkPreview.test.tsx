// Link previews: the open memo's first web link, as the server reads the page, in a card that opens it.
import { expect, open, test } from "nsh/test";
import { fakeServer } from "./tests/fakeServer";

const PAGES = {
  "https://github.com/usememos/memos": { title: "Memos: open-source note-taking", image: "https://images.example/memos.png" },
  "https://www.example.com/untitled": { title: "  " },
};

test("phone: an open memo previews its first link, and the card opens it", async () => {
  const server = fakeServer({ memos: ["Worth a look: https://github.com/usememos/memos and https://later.example"], pages: PAGES });
  const app = await open("./App.tsx", { network: { ...server.routes, "GET https://images.example/*": { status: 404 } }, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.waitFor("label:Link preview: Memos: open-source note-taking, github.com");
  expect(server.requests["MemoService/GetLinkMetadata"]).toEqual({ url: "https://github.com/usememos/memos" });
  await app.press("id:link-preview");
  expect(app.openedUrls()).toContain("https://github.com/usememos/memos");
});

test("phone: a page with no title, or one the server won't read, shows no card", async () => {
  const server = fakeServer({ memos: ["https://www.example.com/untitled", "Notes on http://intranet.local:8080/wiki"], pages: PAGES });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  for (const memo of ["memos/seed0", "memos/seed1"]) {
    await app.press(`id:memo-card-${memo}`);
    await app.waitUntil(() => server.calls.filter((c) => c === "MemoService/GetLinkMetadata").length === (memo === "memos/seed0" ? 1 : 2));
    await app.wait(100);
    expect(app.shows("id:link-preview")).toBe(false);
    await app.back();
  }
});

test("phone: a preview is read once a session, and a memo without a link asks nothing", async () => {
  const server = fakeServer({ memos: ["https://github.com/usememos/memos", "No links here, only `https://in.code.example`"], pages: PAGES });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.waitFor("id:link-preview");
  await app.back();
  await app.press("id:memo-card-memos/seed0");
  await app.waitFor("id:link-preview");
  await app.back();
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("text:/^No links here/");
  await app.wait(200);
  expect(server.calls.filter((c) => c === "MemoService/GetLinkMetadata").length).toBe(1);
});

test("phone: offline, the preview waits, and comes once the device is back online", async () => {
  const server = fakeServer({ memos: ["https://github.com/usememos/memos"], pages: PAGES });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/github\\.com/");
  await app.setNetworkState({ kind: "none" });
  await app.press("id:memo-card-memos/seed0");
  await app.wait(200);
  expect(server.calls).not.toContain("MemoService/GetLinkMetadata");
  expect(app.shows("id:link-preview")).toBe(false);
  await app.setNetworkState({ kind: "wifi" });
  await app.waitFor("id:link-preview");
});

test("phone: editing the link changes the preview", async () => {
  const server = fakeServer({
    memos: ["https://github.com/usememos/memos"],
    pages: { ...PAGES, "https://usememos.com/docs": { title: "Memos documentation" } },
  });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.waitFor("label:Link preview: Memos: open-source note-taking, github.com");
  await app.press("id:memo-page-edit");
  await app.clear("id:composer-input");
  await app.type("id:composer-input", "Read https://usememos.com/docs first.");
  await app.press("id:composer-save");
  await app.waitFor("label:Link preview: Memos documentation, usememos.com");
});
