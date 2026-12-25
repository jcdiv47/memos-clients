// The share sheet. These tests answer it through nsh-extra's fake, which is in the crate's Rust: they are the only ones
// that need the app's crates built (CI's Native job), so keep a test that calls `app.fake` here and the others out.
import { expect, open, test } from "nsh/test";
import { fakeServer } from "./tests/fakeServer";
import { desktop, SEED } from "./tests/flows";

/** What the app handed to the fake share sheet, once it has handed `count` things. */
async function sharesOf(app: Awaited<ReturnType<typeof open>>, count: number): Promise<unknown[]> {
  for (let i = 0; i < 100; i += 1) {
    const shares = (await app.fake("nsh-extra/share", "shares")) as unknown[];
    if (shares.length >= count) return shares;
    await app.wait(50);
  }
  throw new Error(`the app shared fewer than ${count} things`);
}

test("phone: Share beside the comment box hands the memo's link to the share sheet", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { network: server.routes, storage: server.signedInStorage() });
  await app.fake("nsh-extra/share", "answer", [{ action: "shared", target: "com.apple.UIKit.activity.Message" }]);
  await app.press("id:memo-card-memos/seed1");
  await app.press("id:memo-page-share");
  const [shared] = (await sharesOf(app, 1)) as { title: string; text: string; url: string; anchored: boolean }[];
  expect(shared.url).toBe("https://memos.test/memos/seed1");
  expect(shared.title).toBe("Morning light over the harbor.");
  expect(shared.anchored).toBe(true);
  // The comment box stays beside it.
  expect(app.shows("id:comment-input")).toBe(true);
});

test("phone: on the device Share hands over the memo's text, and copies it where there is no share sheet", async () => {
  const app = await open("./App.tsx", { network: {} });
  await app.press("id:on-device");
  await app.press("id:capture");
  await app.type("id:composer-input", "Local thought #ideas");
  await app.press("id:composer-save");
  await app.press("text:/^Local thought/");
  // No share sheet yet (headless until the test answers): the text goes to the clipboard instead.
  await app.press("id:memo-page-share");
  await app.waitFor("Sharing isn’t available here.");
  expect(app.clipboard()).toBe("Local thought #ideas");
  await app.fake("nsh-extra/share", "answer", [{ action: "shared" }]);
  await app.press("id:memo-page-share");
  const [shared] = (await sharesOf(app, 1)) as { text: string; url: string | null }[];
  expect(shared.text).toBe("Local thought #ideas");
  expect(shared.url).toBe(null);
  expect(app.requests().length).toBe(0);
});

test("mac: Share… in a card's menu opens the share sheet", async () => {
  const server = fakeServer({ memos: SEED });
  const app = await open("./App.tsx", { ...desktop, network: server.routes, storage: server.signedInStorage() });
  await app.fake("nsh-extra/share", "answer", [{ action: "shared" }]);
  await app.press("id:memo-menu-memos/seed2");
  await app.press("id:memo-share");
  const [shared] = (await sharesOf(app, 1)) as { url: string }[];
  expect(shared.url).toBe("https://memos.test/memos/seed2");
});
