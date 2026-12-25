// Spaces: switching between them, and what a memo written in one gets.
import { expect, open, test } from "nsh/test";
import { fakeServer, SERVER } from "./tests/fakeServer";
import { desktop, SPACE_MEMOS, SPACES, titleMenu } from "./tests/flows";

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
