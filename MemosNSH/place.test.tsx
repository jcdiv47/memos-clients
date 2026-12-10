// Where a memo was written: shown under it, kept through edits, removable in the composer. On a phone, as a user
// takes the steps. The camera and the current location are unavailable in headless runs, and the attach menu is the
// system's: those are checked on the simulator.
import { expect, open, test } from "nsh/test";
import { fakeServer } from "./tests/fakeServer";

const HARBOR = { placeholder: "Ferry Building", latitude: 37.7955, longitude: -122.3937 };
const SEED = [
  { content: "Morning light over the harbor. #walks", location: HARBOR },
  { content: "A pin dropped with no name.", location: { latitude: 51.5007, longitude: -0.1246 } },
  "A quote I liked. #quote",
];

test("phone: a memo's place shows under it, on the card and on its page", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("label:Location, Ferry Building");
  expect(app.shows("id:memo-place-memos/seed0")).toBe(true);
  // A place without a name stays off the card, as in the SwiftUI app.
  expect(app.shows("id:memo-place-memos/seed1")).toBe(false);
  expect(app.shows("id:memo-place-memos/seed2")).toBe(false);

  await app.press("id:memo-card-memos/seed1");
  await app.waitFor("text:/^A pin dropped/");
  // On its page it says that there is one.
  await app.waitFor("label:Location, Location");
});

test("phone: editing a memo's words keeps its place", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.press("id:memo-page-edit");
  await app.waitFor("id:composer-place");
  expect(app.shows("label:Location, Ferry Building")).toBe(true);
  await app.type("id:composer-input", " Again tomorrow.");
  await app.press("id:composer-save");
  await app.waitUntil(() => server.memos[0].content.endsWith("Again tomorrow."));
  expect(server.requests["MemoService/UpdateMemo"].updateMask).toBe("content");
  expect(server.memos[0].location).toEqual(HARBOR);
});

test("phone: removing the place in the composer takes it off the memo", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  await app.press("id:memo-page-edit");
  await app.press("label:Remove the location");
  await app.waitFor("id:composer-place", { state: "gone" });
  await app.press("id:composer-save");
  await app.waitUntil(() => server.memos[0].location === undefined);
  expect(server.requests["MemoService/UpdateMemo"].updateMask).toBe("location");
  await app.waitFor("id:memo-place", { state: "gone" });
  await app.back();
  await app.waitFor("text:/^Morning light/");
  expect(app.shows("label:Location, Ferry Building")).toBe(false);
});

test("phone: a place removed offline waits, and goes up with the memo's other changes", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.press("id:memo-card-memos/seed0");
  server.control.offline = true;
  await app.setNetworkState({ kind: "none" });
  await app.press("id:memo-page-edit");
  await app.press("label:Remove the location");
  await app.press("id:composer-save");
  await app.waitFor("id:memo-waiting-detail");
  await app.waitFor("id:memo-place", { state: "gone" });
  expect(server.memos[0].location).toEqual(HARBOR);

  server.control.offline = false;
  await app.setNetworkState({ kind: "wifi" });
  await app.waitUntil(() => server.memos[0].location === undefined);
  expect(server.requests["MemoService/UpdateMemo"].updateMask).toBe("location");
});
