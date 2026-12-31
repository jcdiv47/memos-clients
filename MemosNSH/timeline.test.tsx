// Long timelines: scrolling, the bars that hide with it, and pages that fail to load.
import { expect, open, test } from "nsh/test";
import { fakeServer } from "./tests/fakeServer";
import { desktop, SEED, SLOW_ON_CI, titleMenu } from "./tests/flows";

test("phone: reading down hides the bar, Search and New memo together; scrolling back up brings it back", async () => {
  const memos = Array.from({ length: 30 }, (_, i) => `Note number ${i + 1}`);
  const server = fakeServer({ memos });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Note number 1$/");
  const searchOpacity = () => app.viewStyle("id:capture-bar")?.effectiveOpacity;
  const composeOpacity = () => app.viewStyle("id:capture")?.effectiveOpacity;
  expect(searchOpacity()).toBe(1);
  expect(composeOpacity()).toBe(1);
  await app.scroll("id:timeline", 600);
  await app.waitUntil(() => searchOpacity() === 0 && composeOpacity() === 0);
  await app.scroll("id:timeline", -120);
  await app.waitUntil(() => searchOpacity() === 1 && composeOpacity() === 1);
  await app.press("id:capture");
  await app.waitFor("id:composer-input");
  await app.press("label:Cancel");
  await app.press("id:bottom-search");
}, SLOW_ON_CI);

test("phone: the Library has the split bar, hiding as it scrolls", async () => {
  const views = Array.from({ length: 20 }, (_, i) => ({ name: `users/you/views/v${i}`, title: `View ${i + 1}`, filter: 'tag in ["work"]' }));
  const server = fakeServer({ memos: SEED, views });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Morning light/");
  await app.openWithUrl("memos://library");
  await app.waitFor("View 1");
  const searchOpacity = () => app.viewStyle("id:library-bar")?.effectiveOpacity;
  const composeOpacity = () => app.viewStyle("id:library-compose")?.effectiveOpacity;
  expect(searchOpacity()).toBe(1);
  await app.scroll("text:Activity", 300);
  await app.waitUntil(() => searchOpacity() === 0 && composeOpacity() === 0);
  await app.scroll("text:Activity", -60);
  await app.waitUntil(() => searchOpacity() === 1);
  await app.press("id:library-compose");
  await app.waitFor("id:composer-input");
  await app.press("label:Cancel");
  await app.press("id:library-search");
  await app.waitFor("Search your memos");
}, SLOW_ON_CI);

test("phone: another Space from the title brings the hidden bar back with its timeline", async () => {
  const memos = [...Array.from({ length: 30 }, (_, i) => `Note number ${i + 1}`), { content: "Kiln is free Thursday", space: "spaces/studio" }];
  const server = fakeServer({ memos, spaces: [{ name: "spaces/studio", title: "Studio", icon: { emoji: "🎨" } }] });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Note number 1$/");
  const searchOpacity = () => app.viewStyle("id:capture-bar")?.effectiveOpacity;
  await app.scroll("id:timeline", 600);
  await app.waitUntil(() => searchOpacity() === 0);
  await app.nativeEvent(titleMenu(app), "select", "spaces/studio");
  await app.waitFor("text:/^Kiln/");
  await app.waitUntil(() => searchOpacity() === 1);
}, SLOW_ON_CI);

test("phone: a failed load says so and retries", async () => {
  const server = fakeServer({ memos: SEED, failList: "unavailable" });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("Couldn’t load memos");
  expect(app.shows("The database is unavailable")).toBe(true);
  // The server is back: Try again loads the timeline.
  server.control.failList = undefined;
  await app.press("Try again");
  await app.waitFor("text:/^Morning light over the harbor\./");
  expect(app.shows("Couldn’t load memos")).toBe(false);
});

test("mac: a page that fails to load says so at the foot of the list, and retries", async () => {
  const memos = Array.from({ length: 45 }, (_, i) => `Note number ${i + 1}`);
  const server = fakeServer({ memos });
  server.control.failMore = true;
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.waitFor("text:/^Note number 1$/");
  await app.scroll("id:timeline", 20000);
  await app.waitFor("Couldn’t load more memos");
  expect(app.shows("Couldn’t refresh")).toBe(false);
  server.control.failMore = false;
  await app.press("Retry");
  await app.scroll("id:timeline", 20000);
  await app.waitFor("text:/^Note number 45$/");
}, SLOW_ON_CI);

for (const [name, platform] of [["phone", {}], ["mac", desktop]] as const) {
  test(`${name}: a return in a memo breaks the line, as on the web`, async () => {
    const server = fakeServer({ memos: ["First line\nSecond line"] });
    const app = await open("./App.tsx", { ...platform, network: server.routes, storage: server.signedInStorage() });
    await app.waitFor("text:/^First line\\nSecond line$/");
  });
}
