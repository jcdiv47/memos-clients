// What the app costs in use, over a library the size of a year's writing: each scenario is a user's steps on a phone,
// a Mac and a browser. Not one of the tests: `bun scripts/perf.ts` runs it and reads its trace. On a manual clock, and
// scrolled by the wheel: a drag moves 10 points a frame in real time, which measures the waiting.

import { type App, open, test } from "nsh/test";
import { fakeServer } from "../tests/fakeServer";

const MEMOS = 600;

const BODIES = [
  (i: number) => `Morning light over the harbor, note ${i}. #walks`,
  (i: number) => `## Week ${i}\n\n- [ ] Write the changelog\n- [x] Draft the capture spec #work\n- [ ] Call the printer\n\nThen *rest*.`,
  (i: number) => `A quote I liked (${i}): **the map is not the territory**. See https://example.com/${i} #quote #reading/books`,
  (i: number) => `\`\`\`ts\nconst n = ${i};\nconsole.log(n * 2);\n\`\`\`\n\nWhy this works #code`,
  (i: number) => Array.from({ length: 18 }, (_, line) => `Line ${line} of the long note ${i}, with some words to wrap.`).join("\n"),
  (i: number) => `Groceries ${i}\n\n1. Oat milk\n2. Bread\n3. Coffee #errands`,
];

const SPACES = [
  { name: "spaces/home", title: "Home", icon: { emoji: "🏡" } },
  { name: "spaces/studio", title: "Studio" },
];
const VIEWS = [{ name: "users/you/views/v1", title: "Open work", filter: 'tag in ["work"]' }];

/** What every request takes in the `net` scenarios, in ms of the app's clock. */
const ROUND_TRIP = 100;

const library = () => Array.from({ length: MEMOS }, (_, i) => ({ content: BODIES[i % BODIES.length](i), ...(i % 4 === 1 ? { space: "spaces/studio", visibility: "SPACE" } : {}) }));

/** Runs `steps` as the measured part `name`: its trace lies between the two marks, its work counts on the second. */
async function measure(app: App, name: string, steps: () => Promise<void>) {
  const before = app.workCounts();
  console.log(`@@begin ${name}`);
  await steps();
  const after = app.workCounts();
  const work = Object.fromEntries(Object.entries(after).map(([k, v]) => [k, (v as number) - (before as any)[k]]));
  console.log(`@@end ${name} ${JSON.stringify(work)}`);
}

/** The day after the newest memo of the fake server. */
const clock = { time: Date.parse("2026-12-08T08:00:00Z") };

const CARD = "id:memo-card-memos/seed0";

const DEVICES = {
  ios: { platform: "ios" as const, width: 390, height: 844 },
  macos: { platform: "macos" as const, width: 1280, height: 800 },
  web: { platform: "web" as const, width: 1280, height: 800 },
};

for (const [os, device] of Object.entries(DEVICES)) {
  test(`${os}`, async () => {
    const server = fakeServer({ memos: library(), spaces: SPACES, views: VIEWS });
    console.log(`@@begin ${os}/launch`);
    const app = await open("../App.tsx", { ...device, clock, network: server.routes, storage: server.signedInStorage() });
    await app.waitFor(CARD);
    await app.wait(600);
    console.log(`@@end ${os}/launch ${JSON.stringify(app.workCounts())}`);

    // A launch with the last run's timeline saved.
    const saved = app.storage();
    console.log(`@@begin ${os}/relaunch`);
    const again = await open("../App.tsx", { ...device, clock, network: server.routes, storage: saved });
    await again.waitFor(CARD);
    await again.wait(600);
    console.log(`@@end ${os}/relaunch ${JSON.stringify(again.workCounts())}`);

    await measure(app, `${os}/refresh`, async () => {
      if (os === "ios") await app.drag("id:timeline", { y: 300 });
      else await app.press("id:refresh");
      await app.wait(300);
    });
    // Reading down through eight pages and back, most of a screen at a time, so every version passes the same rows: a
    // longer jump lands by the heights the list guessed.
    await measure(app, `${os}/scroll-down`, async () => {
      for (let i = 0; i < 60; i += 1) await app.wheel("id:timeline", { y: 700 });
    });
    await measure(app, `${os}/scroll-up`, async () => {
      for (let i = 0; i < 60; i += 1) await app.wheel("id:timeline", { y: -700 });
    });
    await app.wheel("id:timeline", { y: -1_000_000 });
    await app.waitFor(CARD);
    await measure(app, `${os}/open-memo`, async () => {
      await app.press(CARD);
      await app.wait(400);
    });
    await measure(app, `${os}/close-memo`, async () => {
      if (os === "ios") await app.back();
      else await app.press("id:memo-page-back");
      await app.wait(400);
    });
    await measure(app, `${os}/check-task`, async () => {
      await app.press("role:checkbox >> nth=0");
      await app.wait(300);
    });
    if (os === "ios") {
      await app.press("id:capture");
      await app.wait(400);
    }
    await measure(app, `${os}/type`, async () => {
      await app.type("id:composer-input", "Buy oat milk and bread tomorrow");
      await app.wait(300);
    });
    // Writing on in a long memo: what a keystroke costs grows with the text before it.
    await app.type("id:composer-input", `\n${BODIES[4](0)}\n`.repeat(4));
    await measure(app, `${os}/type-in-long`, async () => {
      for (const word of ["call ", "the ", "printer ", "tomorrow ", "#wo"]) await app.type("id:composer-input", word);
      await app.wait(300);
    });
    await measure(app, `${os}/save-memo`, async () => {
      await app.press("id:composer-save");
      await app.wait(600);
    });
  }, 120_000);

  // How long until a launch has the memos the server has now, a round trip per request: the requests that wait for
  // others. On the real clock, timed as the server gets them.
  test(`${os}-net`, async () => {
    const server = fakeServer({ memos: library(), spaces: SPACES, views: VIEWS });
    let started = 0;
    let listed = 0;
    const routes = Object.fromEntries(
      Object.entries(server.routes).map(([name, route]) => [
        name,
        (req: any) => {
          started ||= Date.now();
          // The timeline's list, not the check for memos of others.
          if (name.endsWith("ListMemos") && !req.body.includes("creator !=")) listed ||= Date.now();
          return { ...route(req), delay: ROUND_TRIP };
        },
      ]),
    );
    const launch = async (name: string, storage: Record<string, string>) => {
      started = 0;
      listed = 0;
      const app = await open("../App.tsx", { ...device, network: routes, storage });
      await app.waitUntil(() => listed > 0);
      await app.wait(ROUND_TRIP * 4);
      console.log(`@@net ${os}/memos-${name} ${listed - started + ROUND_TRIP}`);
      return app.storage();
    };
    const saved = await launch("first-launch", server.signedInStorage());
    await launch("relaunch", saved);
  }, 60_000);
}
