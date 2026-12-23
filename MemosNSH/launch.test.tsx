// What a launch and a refresh cost: the requests that wait for others, and the work of being told nothing new.
import { expect, open, test } from "nsh/test";
import { account, serverClient, signIn, signOut } from "./store/session";
import { fakeServer, SERVER } from "./tests/fakeServer";

const devices = {
  phone: { platform: "ios" as const },
  mac: { platform: "macos" as const, width: 1280, height: 800 },
  web: { platform: "web" as const, width: 1280, height: 800 },
};
const SEED = ["Morning light over the harbor. #walks", "- [ ] Write the changelog #work", "A quote I liked. #quote"];
const FIRST = "text:/^Morning light over the harbor/";
const PROFILE = "POST https://memos.test/memos.api.InstanceService/GetInstanceProfile";
const LIST = "POST https://memos.test/memos.api.MemoService/ListMemos";

/** The storage of an earlier launch, when the server was at `version`. */
function launchedBefore(server: ReturnType<typeof fakeServer>, version: string): Record<string, string> {
  const saved = server.signedInStorage();
  return { ...saved, session: JSON.stringify({ ...JSON.parse(saved.session), profile: { version } }) };
}

const timelineFilters = (requests: { url: string; body?: string | null }[]) =>
  requests
    .filter((r) => r.url.endsWith("MemoService/ListMemos"))
    .map((r) => String(JSON.parse(r.body ?? "{}").filter))
    .filter((filter) => !filter.includes("creator !="));

for (const [name, device] of Object.entries(devices)) {
  test(`${name}: a launch asks for the memos beside the server's version, not after it`, async () => {
    const server = fakeServer({ memos: SEED });
    const routes = server.routes as Record<string, (req: any) => any>;
    // When the server got the question of its version, answered a second and a half later, and the timeline's.
    let asked = 0;
    let listed = 0;
    const network = {
      ...routes,
      [PROFILE]: (req: any) => {
        asked ||= Date.now();
        return { ...routes[PROFILE](req), delay: 1500 };
      },
      [LIST]: (req: any) => {
        if (!req.body.includes("creator !=")) listed ||= Date.now();
        return routes[LIST](req);
      },
    };
    const app = await open("./App.tsx", { ...device, network, storage: launchedBefore(server, "26.11.3") });
    await app.waitFor(FIRST);
    expect(listed - asked).toBeLessThan(1000);
    expect(timelineFilters(app.requests())).toEqual(['parent == null && creator == "users/you"']);
  });

  test(`${name}: a server upgraded since the last launch is asked again as it is now`, async () => {
    const server = fakeServer({ memos: [...SEED, { content: "Agreed!", parent: "memos/seed0" }] });
    const app = await open("./App.tsx", { ...device, network: server.routes, storage: launchedBefore(server, "26.11.0") });
    await app.waitFor(FIRST);
    // First as Memos 26.11.0 was asked, then without the comments 26.11.3 lists.
    expect(timelineFilters(app.requests())).toEqual(['creator == "users/you"', 'parent == null && creator == "users/you"']);
    expect(app.shows("text:/^Agreed/")).toBe(false);
    expect(JSON.parse(app.storage().session!).profile.version).toBe("26.11.3");
  });
}

test("phone: a refresh that brings nothing new leaves every card alone", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.waitFor(FIRST);
  await app.wait(500);
  const lists = () => server.calls.filter((c) => c === "MemoService/ListMemos").length;
  const listed = lists();
  const before = app.workCounts();
  await app.drag("id:timeline", { y: 300 });
  await app.waitUntil(() => lists() > listed);
  await app.wait(300);
  // The refresh spinner's own few, not each card's.
  expect(app.workCounts().ops - before.ops).toBeLessThan(8);
  // What did change shows.
  server.memos[0].content = "Evening light over the harbor. #walks";
  await app.drag("id:timeline", { y: 300 });
  await app.waitFor("text:/^Evening light over the harbor/");
});

test("an answer that comes after signing out signs nobody back in", async () => {
  // The session store itself: the app's steps wait for every request, so they can't sign out ahead of an answer.
  let answer = () => {};
  const late = new Promise<void>((resolve) => (answer = resolve));
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  const real = globalThis.fetch;
  let versions = 0;
  globalThis.fetch = (async (input: unknown) => {
    if (String(input).endsWith("GetCurrentUser")) return json({ user: { name: "users/you", username: "you" } });
    // The sign-in asks who answers there; the signed-in app asks again, and hears of another version, late.
    if (versions++ === 0) return json({ version: "26.11.3" });
    await late;
    return json({ version: "26.11.4" });
  }) as typeof fetch;
  try {
    await signIn(SERVER, { token: "token-1" });
    expect(account()?.kind).toBe("server");
    const features = serverClient()!.features();
    await signOut();
    expect(account()).toBe(null);
    answer();
    await features;
    expect(account()).toBe(null);
  } finally {
    globalThis.fetch = real;
  }
});
