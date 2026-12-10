import { expect, test } from "nsh/test";
import type { Memo } from "../api/types";
import { celFilter, matchesQuery } from "../store/backend";
import { isSensitiveTag } from "../store/profile";
import { groupReactions } from "../components/Reactions";
import { activeDays, heatmap, levelsOf, streak } from "./activity";
import { dayKey, filterClauses, matchesFilters } from "./filters";

const memo = (content: string, extra: Partial<Memo> = {}): Memo => ({
  name: "memos/x",
  creator: "users/you",
  content,
  visibility: "PRIVATE",
  state: "NORMAL",
  createTime: "2026-12-09T10:00:00Z",
  ...extra,
});

test("filters: each becomes the server's CEL and the same test on held memos", () => {
  const now = Date.parse("2026-12-10T00:00:00Z");
  expect(filterClauses(["openTasks", "links", "pinned"])).toEqual(["has_incomplete_tasks", "has_link", "pinned"]);
  expect(filterClauses(["week"], undefined, now)).toEqual([`created_ts > ${Math.floor(now / 1000) - 7 * 86400}`]);
  expect(matchesFilters(memo("- [ ] open"), ["openTasks"])).toBe(true);
  expect(matchesFilters(memo("- [x] done"), ["openTasks"])).toBe(false);
  expect(matchesFilters(memo("- [x] done"), ["tasks"])).toBe(true);
  expect(matchesFilters(memo("see https://a.b"), ["links"])).toBe(true);
  expect(matchesFilters(memo("plain"), ["code"])).toBe(false);
  expect(matchesFilters(memo("`x`"), ["code"])).toBe(true);
  // The server's word wins where it sent one.
  expect(matchesFilters(memo("plain", { property: { hasLink: true } }), ["links"])).toBe(true);
  expect(matchesFilters(memo("old", { createTime: "2026-11-01T00:00:00Z" }), ["week"], undefined, now)).toBe(false);
});

test("filters: a day keeps the memos written on it, by the local calendar", () => {
  const written = new Date(2026, 11, 7, 23, 30);
  const m = memo("late", { createTime: written.toISOString() });
  expect(matchesFilters(m, [], "2026-12-07")).toBe(true);
  expect(matchesFilters(m, [], "2026-12-08")).toBe(false);
  expect(dayKey(written)).toBe("2026-12-07");
  expect(celFilter({ state: "NORMAL", day: "2026-12-07" }, "users/you")).toContain("created_ts >= ");
});

test("search: each word must appear, in any order", () => {
  expect(celFilter({ state: "NORMAL", text: "harbor light" }, "users/you")).toBe(
    'creator == "users/you" && content.contains("harbor") && content.contains("light")',
  );
  expect(matchesQuery(memo("Light over the harbor"), { state: "NORMAL", text: "harbor light" })).toBe(true);
  expect(matchesQuery(memo("Light over the sea"), { state: "NORMAL", text: "harbor light" })).toBe(false);
});

test("activity: levels rank each day's count, the streak forgives today", () => {
  expect([...levelsOf([1, 1, 2, 5, 9]).entries()]).toEqual([
    [1, 1],
    [2, 2],
    [5, 3],
    [9, 4],
  ]);
  expect(levelsOf([3]).get(3)).toBe(4);
  const today = new Date(2026, 11, 10, 9);
  const at = (d: number) => new Date(2026, 11, d, 12).getTime();
  // Yesterday and the two days before, nothing yet today: a three-day streak.
  expect(streak([at(9), at(8), at(7), at(5)], today)).toBe(3);
  expect(streak([at(10), at(9)], today)).toBe(2);
  expect(streak([at(7)], today)).toBe(0);
  expect(activeDays([at(9), at(9), at(8)])).toBe(2);
  const weeks = heatmap([at(10), at(10), at(9)], today, 4);
  expect(weeks.length).toBe(4);
  const days = weeks.flat();
  expect(days.find((d) => d.day === "2026-12-10")!.count).toBe(2);
  expect(days.find((d) => d.day === "2026-12-10")!.level).toBe(4);
  // After today: nothing drawn.
  expect(days.find((d) => d.day === "2026-12-11")!.future).toBe(true);
});

test("reactions: grouped by emoji in first-used order, the user's marked", () => {
  const groups = groupReactions(
    [
      { creator: "users/mira", reactionType: "🎉" },
      { creator: "users/you", reactionType: "👍" },
      { creator: "users/you", reactionType: "🎉" },
    ],
    "users/you",
  );
  expect(groups).toEqual([
    { emoji: "🎉", count: 2, mine: true },
    { emoji: "👍", count: 1, mine: true },
  ]);
});

test("sensitive tags: a name, its sub-tags, or a pattern", () => {
  expect(isSensitiveTag("diary", ["diary"])).toBe(true);
  expect(isSensitiveTag("diary/2026", ["diary"])).toBe(true);
  expect(isSensitiveTag("health-log", ["health.*"])).toBe(true);
  expect(isSensitiveTag("work", ["diary", "health.*"])).toBe(false);
});
