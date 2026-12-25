// Pictures and files on memos.
import { expect, open, test } from "nsh/test";
import { fakeServer, SERVER } from "./tests/fakeServer";
import { desktop, SEED } from "./tests/flows";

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
