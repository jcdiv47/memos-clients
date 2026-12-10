// The offline outbox: what the user changes with no connection, or while the server doesn't answer, shows at once,
// waits on the device (across launches), and goes up once the server answers. On a phone, as a user takes the steps.
import { expect, open, test } from "nsh/test";
import { fakeServer } from "./tests/fakeServer";

const SEED = ["Morning light over the harbor. #walks", "A quote I liked. #quote"];

const outboxKeys = (storage: Record<string, string>) => Object.keys(storage).filter((k) => k.startsWith("outbox."));

test("phone: a memo written offline waits on the device, then goes up as written", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  server.control.offline = true;
  await app.setNetworkState({ kind: "none" });

  await app.press("id:capture");
  await app.type("id:composer-input", "Written on the train #travel");
  await app.press("id:composer-save");
  // It shows at once, waiting, and the server has nothing yet.
  await app.waitFor("text:/^Written on the train/");
  await app.waitFor("label:Waiting to sync");
  expect(server.memos.some((m) => m.content.startsWith("Written on the train"))).toBe(false);
  expect(outboxKeys(app.storage()).length).toBe(1);

  server.control.offline = false;
  await app.setNetworkState({ kind: "wifi" });
  await app.waitUntil(() => server.memos.some((m) => m.content === "Written on the train #travel"));
  await app.waitFor("label:Waiting to sync", { state: "gone" });
  // Under the name the app chose for it, and the time it was written.
  const sent = server.memos.find((m) => m.content === "Written on the train #travel")!;
  expect(server.requests["MemoService/CreateMemo"].memoId).toBe(sent.name.replace("memos/", ""));
  expect(typeof server.requests["MemoService/CreateMemo"].memo.createTime).toBe("string");
  expect(outboxKeys(app.storage()).length).toBe(0);
});

test("phone: an edit made while the server doesn't answer stays, and goes up on the next launch", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("text:/^A quote I liked/");
  // The device says it is online; the server just doesn't answer.
  server.control.offline = true;
  await app.press("id:memo-page-more");
  await app.press("Pin");
  // Not rolled back: pinned, and waiting.
  await app.waitFor("Pinned");
  await app.waitFor("id:memo-waiting-detail");
  expect(server.memos.find((m) => m.name === "memos/seed1")!.pinned).toBe(false);

  // The next launch, with the server back, shows it as the device has it and sends it.
  server.control.offline = false;
  const again = await open("./App.tsx", { network: server.routes, storage: app.storage() });
  await again.waitUntil(() => server.memos.find((m) => m.name === "memos/seed1")!.pinned === true);
  await again.waitFor("label:Waiting to sync", { state: "gone" });
  expect(again.shows("Pinned")).toBe(true);
});

test("phone: a memo written and deleted offline never reaches the server", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  server.control.offline = true;
  await app.setNetworkState({ kind: "none" });
  await app.press("id:capture");
  await app.type("id:composer-input", "Never mind");
  await app.press("id:composer-save");
  await app.waitFor("text:/^Never mind/");
  await app.press("text:/^Never mind/");
  app.onDialog(() => "Delete");
  await app.press("id:memo-page-more");
  await app.press("Delete…");
  await app.waitFor("text:/^Never mind/", { state: "gone" });

  server.control.offline = false;
  await app.setNetworkState({ kind: "wifi" });
  await app.wait(1000);
  expect(server.calls).not.toContain("MemoService/CreateMemo");
  expect(server.calls).not.toContain("MemoService/DeleteMemo");
  expect(outboxKeys(app.storage()).length).toBe(0);
});

test("phone: a change the server refuses stays with its reason until discarded", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  server.control.offline = true;
  await app.setNetworkState({ kind: "none" });
  await app.press("id:memo-page-more");
  await app.press("Pin");
  await app.waitFor("id:memo-waiting-detail");

  server.control.refuseUpdates = true;
  server.control.offline = false;
  await app.setNetworkState({ kind: "wifi" });
  await app.waitFor("text:Couldn’t upload: Edits are turned off on this server");

  // Settings lists it; Discard drops it, and the memo is the server's again.
  await app.openWithUrl("memos://settings");
  await app.waitFor("id:sync-refused-memos/seed1");
  await app.press("id:sync-discard-memos/seed1");
  await app.waitFor("id:sync-refused-memos/seed1", { state: "gone" });
  const texts = app.texts();
  expect(texts[texts.indexOf("Waiting to upload") + 1]).toBe("0");
  expect(outboxKeys(app.storage()).length).toBe(0);
});

test("phone: an offline edit of text changed elsewhere is saved as its own memo", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed1");
  server.control.offline = true;
  await app.setNetworkState({ kind: "none" });
  await app.press("id:memo-page-edit");
  await app.clear("id:composer-input");
  await app.type("id:composer-input", "A quote I liked, edited on the phone.");
  await app.press("id:composer-save");
  await app.waitFor("text:/^A quote I liked, edited on the phone/");

  // Meanwhile the web changed it.
  server.memos.find((m) => m.name === "memos/seed1")!.content = "A quote I liked, edited on the web.";
  server.control.offline = false;
  await app.setNetworkState({ kind: "wifi" });
  await app.waitUntil(() => server.memos.some((m) => m.name !== "memos/seed1" && m.content === "A quote I liked, edited on the phone."));
  // The original keeps the web's text; the phone's is a memo of its own, linked to it.
  expect(server.memos.find((m) => m.name === "memos/seed1")!.content).toBe("A quote I liked, edited on the web.");
  await app.waitFor("text:/^A quote I liked, edited on the web/");
  const copy = server.memos.find((m) => m.content === "A quote I liked, edited on the phone.")!;
  expect((copy.relations ?? []).some((r) => r.relatedMemo.name === "memos/seed1")).toBe(true);
  await app.back();
  await app.waitFor("id:memo-conflict");
});

test("phone: signing out with changes waiting says they'll be lost", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  server.control.offline = true;
  await app.setNetworkState({ kind: "none" });
  await app.press("id:capture");
  await app.type("id:composer-input", "Unsent thought");
  await app.press("id:composer-save");
  await app.waitFor("label:Waiting to sync");
  await app.openWithUrl("memos://settings");
  await app.waitFor("Offline. Changes to your memos upload when you reconnect.");
  app.onDialog(() => "Sign out");
  await app.press("id:sign-out");
  await app.waitFor("id:sign-in");
  expect(app.dialogs().some((d) => (d.message ?? "").startsWith("1 change hasn’t uploaded yet and will be lost."))).toBe(true);
  expect(outboxKeys(app.storage()).length).toBe(0);
});
