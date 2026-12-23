// Pure tests of the Markdown conventions, the filters and the dates.
import { expect, test } from "nsh/test";
import { pkceChallenge, randomToken } from "./pkce";
import { placeName } from "./capture";
import { refreshCookie, normalizeServer, supportsVersion } from "../api/client";
import { celFilter, compareMemos, matchesQuery } from "../store/backend";
import { initialVisibility } from "../components/visibility";
import { markMatches } from "../components/MemoContent";
import type { Memo } from "../api/types";
import { extractTags, firstWebLink, matchesTag, memoTitle, setTask, taskProgress } from "./markdown";
import { same } from "./same";
import { dayGroup, fullTime, relativeTime, shortDayTime } from "./time";

test("tags: found as the renderer's pattern finds them, whatever comes before the #", () => {
  // The rule as one pattern, with the lookbehind `extractTags` spares itself.
  const rule = /(?<![\p{L}\p{N}_])#([\p{L}\p{N}_/-]+)/gu;
  const slow = (text: string) => {
    const tags: string[] = [];
    for (const [, name] of text.matchAll(rule)) {
      const tag = name.replace(/[/-]+$/, "");
      if (tag && !/^\d+$/.test(tag) && !tags.includes(tag)) tags.push(tag);
    }
    return tags;
  };
  const parts = ["#", "#", "a", "é", "字", "𝒳", "👍", "7", "_", "-", "/", " ", ".", "(", "work"];
  // A fixed sequence of texts, so a failure repeats.
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 400; i += 1) {
    const text = Array.from({ length: 1 + next(9) }, () => parts[next(parts.length)]).join("");
    expect({ text, tags: extractTags(text) }).toEqual({ text, tags: slow(text) });
  }
  expect(memoTitle("Ship it #work a#b")).toBe("Ship it a#b");
});

test("same: equal data is the same whatever its objects, and a missing field is an undefined one", () => {
  const memo = { name: "memos/a", tags: ["x"], location: { latitude: 1 }, space: undefined };
  expect(same(memo, { name: "memos/a", tags: ["x"], location: { latitude: 1 } })).toBe(true);
  expect(same({ name: "memos/a", tags: ["x"], location: { latitude: 1 } }, memo)).toBe(true);
  expect(same(memo, { ...memo, space: "spaces/home" })).toBe(false);
  expect(same(memo, { ...memo, tags: ["x", "y"] })).toBe(false);
  expect(same(memo, { ...memo, location: { latitude: 2 } })).toBe(false);
  expect(same([], {})).toBe(false);
  expect(same(null, {})).toBe(false);
  expect(same(undefined, memo)).toBe(false);
});

test("tags: words after #, not headings, not inside code", () => {
  const content = "# Heading\nGreat idea #work and #work/ios, see `#notatag`.\n```\n#alsonot\n```\nend #idea";
  expect(extractTags(content)).toEqual(["work", "work/ios", "idea"]);
  expect(extractTags("issue#12 and #42")).toEqual([]);
  expect(extractTags("中文 #标签 ok")).toEqual(["标签"]);
});

test("sub-tags match their parent", () => {
  expect(matchesTag("work/ios", "work")).toBe(true);
  expect(matchesTag("work", "work")).toBe(true);
  expect(matchesTag("workshop", "work")).toBe(false);
});

test("tasks check off by their reading order, skipping code", () => {
  const content = "- [ ] one\n```\n- [ ] in code\n```\n- [x] two\n* [ ] three";
  expect(setTask(content, 0, true)).toBe("- [x] one\n```\n- [ ] in code\n```\n- [x] two\n* [ ] three");
  expect(setTask(content, 1, false)).toBe("- [ ] one\n```\n- [ ] in code\n```\n- [ ] two\n* [ ] three");
  expect(setTask(content, 2, true)).toBe("- [ ] one\n```\n- [ ] in code\n```\n- [x] two\n* [x] three");
  expect(setTask(content, 7, true)).toBe(content);
  expect(taskProgress(content)).toEqual({ done: 1, total: 3 });
});

test("a memo's title is its first line without Markdown", () => {
  expect(memoTitle("## This week\n\nmore")).toBe("This week");
  expect(memoTitle("- [ ] **Buy** [milk](https://x.y)")).toBe("Buy milk");
  expect(memoTitle("A quote I liked. #quote")).toBe("A quote I liked.");
  expect(memoTitle("#solo")).toBe("");
  expect(memoTitle("\n\n")).toBe("");
});

test("server addresses are normalized", () => {
  expect(normalizeServer("memos.example.com/")).toBe("https://memos.example.com");
  expect(normalizeServer(" http://localhost:5230 ")).toBe("http://localhost:5230");
  expect(normalizeServer("https://example.com/memos//")).toBe("https://example.com/memos");
  expect(normalizeServer("ftp://example.com")).toBe(null);
  expect(normalizeServer("")).toBe(null);
});

test("servers older than 0.31 are refused", () => {
  expect(supportsVersion("0.30.2")).toBe(false);
  expect(supportsVersion("0.31.0")).toBe(true);
  expect(supportsVersion("26.11.19-dev.c10ef18")).toBe(true);
  expect(supportsVersion(undefined)).toBe(true);
});

test("the refresh cookie is read from Set-Cookie", () => {
  const headers = new Headers({ "set-cookie": "memos_refresh=abc.def; Path=/; HttpOnly" });
  expect(refreshCookie(headers)).toBe("abc.def");
  expect(refreshCookie(new Headers())).toBe(null);
});

test("CEL filters quote what the user typed, a clause for each word", () => {
  expect(celFilter({ state: "NORMAL" }, "users/you")).toBe('creator == "users/you"');
  expect(celFilter({ state: "NORMAL", tag: "work", text: ' say "hi" \\ ' }, "users/you")).toBe(
    'creator == "users/you" && tag in ["work"] && content.contains("say") && content.contains("\\"hi\\"") && content.contains("\\\\")',
  );
});

test("a Space's timeline holds everyone's memos there; writing into it never widens the audience", () => {
  expect(celFilter({ state: "NORMAL", space: "spaces/studio", tag: "kiln" }, "users/you")).toBe(
    'space == "spaces/studio" && tag in ["kiln"]',
  );
  expect(initialVisibility("PRIVATE", "spaces/studio")).toBe("PRIVATE");
  expect(initialVisibility("PROTECTED", "spaces/studio")).toBe("SPACE");
  expect(initialVisibility("PUBLIC", "spaces/studio")).toBe("SPACE");
  expect(initialVisibility("PUBLIC", undefined)).toBe("PUBLIC");
  expect(initialVisibility("SPACE", undefined)).toBe("PRIVATE");
});

test("timelines put pinned memos first, then the newest", () => {
  const memo = (name: string, time: string, pinned = false): Memo => ({
    name,
    creator: "users/you",
    content: name,
    visibility: "PRIVATE",
    state: "NORMAL",
    pinned,
    createTime: time,
  });
  const sorted = [memo("old", "2026-01-01T00:00:00Z"), memo("new", "2026-02-01T00:00:00Z"), memo("pin", "2025-01-01T00:00:00Z", true)].sort(compareMemos);
  expect(sorted.map((m) => m.name)).toEqual(["pin", "new", "old"]);
  expect(matchesQuery({ ...memo("x", "2026-01-01T00:00:00Z"), tags: ["work/ios"] }, { state: "NORMAL", tag: "work" })).toBe(true);
  expect(matchesQuery({ ...memo("x", "2026-01-01T00:00:00Z"), parent: "memos/a" }, { state: "NORMAL" })).toBe(false);
});

test("dates read relative while recent", () => {
  const now = Date.parse("2026-12-07T12:00:00");
  expect(relativeTime(new Date(now - 20_000).toISOString(), now)).toBe("Just now");
  expect(relativeTime(new Date(now - 5 * 60_000).toISOString(), now)).toBe("5m ago");
  expect(relativeTime(new Date(now - 3 * 3600_000).toISOString(), now)).toBe("3h ago");
  expect(relativeTime(new Date(Date.parse("2026-12-06T09:05:00")).toISOString(), now)).toBe("Yesterday 09:05");
  expect(relativeTime(new Date(Date.parse("2026-03-03T09:05:00")).toISOString(), now)).toBe("Mar 3");
  expect(relativeTime(new Date(Date.parse("2024-03-03T09:05:00")).toISOString(), now)).toBe("Mar 3, 2024");
  // A server's clock ahead of the device's: later today reads as its time, never a negative age.
  expect(relativeTime(new Date(now + 2 * 3600_000).toISOString(), now)).toBe("14:00");
});

test("search marks matches in the text, never in code, links' targets, URLs or tags", () => {
  expect(markMatches("A Book and a book", "book")).toBe("A <mark>Book</mark> and a <mark>book</mark>");
  expect(markMatches("`book` [book](https://x.io/book) #book book", "book")).toBe("`book` [<mark>book</mark>](https://x.io/book) #book <mark>book</mark>");
  expect(markMatches("see https://book.io now", "book")).toBe("see https://book.io now");
  expect(markMatches("a (b) c", "(b)")).toBe("a <mark>(b)</mark> c");
});

test("a searched word that looks like HTML is marked as text", () => {
  expect(markMatches("x <b> y", "<b>")).toBe("x <mark>&lt;b&gt;</mark> y");
});

test("dates: read as the device's own calendar and clock read them, across a year's clock changes", () => {
  const pad = (n: number) => String(n).padStart(2, "0");
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const now = new Date(2026, 11, 8, 9, 30).getTime();
  // Every 7 h 19 min for two years back: each hour of the day, each day, and both sides of every clock change.
  for (let time = now - 730 * 86_400_000; time < now; time += 26_340_000) {
    const date = new Date(time);
    const iso = date.toISOString();
    const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    expect(fullTime(iso).endsWith(`${date.getDate()}, ${date.getFullYear()} at ${clock}`)).toBe(true);
    const days = Math.round((midnight(new Date(now)) - midnight(date)) / 86_400_000);
    if (days === 1) expect(relativeTime(iso, now)).toBe(`Yesterday ${clock}`);
    expect(dayGroup(iso, now) === "Today").toBe(days <= 0);
    expect(dayGroup(iso, now) === "Yesterday").toBe(days === 1);
    expect(dayGroup(iso, now) === "Previous 7 Days").toBe(days > 1 && days < 7);
    expect(dayGroup(iso, now) === "Previous 30 Days").toBe(days >= 7 && days < 30);
  }
});

test("dates: a phone's timeline groups memos by day as Notes does", () => {
  const now = new Date(2026, 11, 10, 9, 0).getTime();
  const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).toISOString();
  expect(dayGroup(at(2026, 11, 10, 8), now)).toBe("Today");
  expect(dayGroup(at(2026, 11, 9, 23), now)).toBe("Yesterday");
  expect(dayGroup(at(2026, 11, 5), now)).toBe("Previous 7 Days");
  expect(dayGroup(at(2026, 10, 20), now)).toBe("Previous 30 Days");
  expect(dayGroup(at(2026, 9, 1), now)).toBe("October");
  expect(dayGroup(at(2025, 2, 3), now)).toBe("March 2025");
  expect(shortDayTime(new Date(2026, 11, 9, 14, 16).toISOString(), now)).toBe("Wed, Dec 9 at 14:16");
  expect(shortDayTime(new Date(2024, 2, 3, 14, 5).toISOString(), now)).toBe("Mar 3, 2024 at 14:05");
});

test("firstWebLink finds the first web address outside code", () => {
  expect(firstWebLink("Read https://example.com/post. Then sleep.")).toBe("https://example.com/post");
  expect(firstWebLink("See [the docs](https://usememos.com/docs) and https://later.example")).toBe("https://usememos.com/docs");
  expect(firstWebLink("`https://in.code.example` then http://localhost:5230/x")).toBe("http://localhost:5230/x");
  expect(firstWebLink("```\nhttps://fenced.example\n```\nnothing here")).toBe(null);
  expect(firstWebLink("ftp://files.example and https:// alone")).toBe(null);
  expect(firstWebLink("#tag only")).toBe(null);
});

test("PKCE: the S256 challenge of RFC 7636's example, and verifiers that are URL-safe and new each time", () => {
  expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  const a = randomToken(32);
  expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(randomToken(32)).not.toBe(a);
});

test("a place found here is named by its coordinates, to four decimals", () => {
  expect(placeName(37.795512, -122.39369)).toBe("37.7955, -122.3937");
  expect(placeName(-33.8568, 151.2153)).toBe("-33.8568, 151.2153");
});
