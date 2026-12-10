// Date phrases, after the iOS app's DatePhraseTests (`swift-ios`), and saved views' filters.
import { expect, test } from "nsh/test";
import { datePhraseBefore, formatFullDate, writeOutDate } from "./datePhrases";
import { leadingEmoji, summarizeFilter, suggestedTitle, viewFilter } from "./viewFilter";
import { celFilter } from "../store/backend";

/** Wednesday, December 9, 2026, 10:00 local time. */
const NOW = new Date(2026, 11, 9, 10, 0);

/** The phrase before the cursor, marked with `|`, and what it was typed as. */
function phrase(marked: string) {
  const cursor = marked.indexOf("|");
  const text = marked.replace("|", "");
  const found = datePhraseBefore(text, cursor, NOW);
  return found ? { typed: text.slice(found.start, found.end), ...found } : null;
}

const at = (days: number, hour = 12, minute = 0) => new Date(2026, 11, 9 + days, hour, minute);

test("date phrases: tomorrow at a time", () => {
  const found = phrase("Call mom tomorrow 8pm|");
  expect(found?.typed).toBe("tomorrow 8pm");
  expect(found?.date.getTime()).toBe(at(1, 20).getTime());
  expect(found?.includesTime).toBe(true);
});

test("date phrases: a weekday is a day without a time, ahead of today", () => {
  const found = phrase("See you next Wednesday|");
  expect(found?.typed).toBe("next Wednesday");
  expect(found?.includesTime).toBe(false);
  expect(found?.date.getDay()).toBe(3);
  expect(found!.date.getTime() > NOW.getTime()).toBe(true);
  expect(phrase("Friday|")?.date.getDate()).toBe(11);
});

test("date phrases: noon said out loud is a time; today alone is not", () => {
  expect(phrase("Lunch tomorrow at noon|")?.includesTime).toBe(true);
  expect(phrase("Lunch tomorrow at 12pm|")?.date.getHours()).toBe(12);
  expect(phrase("today|")?.includesTime).toBe(false);
});

test("date phrases: meals stay in the memo", () => {
  expect(phrase("Dinner next Wednesday|")?.typed).toBe("next Wednesday");
  expect(phrase("dinner at 7 tomorrow|")?.typed).toBe("at 7 tomorrow");
  expect(phrase("dinner at 7 tomorrow|")?.date.getHours()).toBe(19);
  expect(phrase("brunch on Sunday|")?.typed).toBe("Sunday");
  expect(phrase("tomorrow for dinner|")?.typed).toBe("tomorrow");
  expect(phrase("Friday at lunch|")?.typed).toBe("Friday");
});

test("date phrases: months, counts and Chinese", () => {
  expect(phrase("Dentist Dec 20|")?.date.getTime()).toBe(new Date(2026, 11, 20, 12).getTime());
  // Already past this year: next year's.
  expect(phrase("Renew on March 3rd|")?.date.getFullYear()).toBe(2027);
  expect(phrase("Follow up in 3 days|")?.date.getDate()).toBe(12);
  expect(phrase("明天晚上8点|")?.date.getTime()).toBe(at(1, 20).getTime());
  expect(phrase("下周三|")?.date.getDate()).toBe(16);
});

test("date phrases: spaces after the phrase still count; only the cursor's line is read", () => {
  expect(phrase("Call mom tomorrow 8pm  |")?.typed).toBe("tomorrow 8pm");
  expect(phrase("tomorrow\nnext Wednesday|")?.typed).toBe("next Wednesday");
});

test("date phrases: nothing to offer", () => {
  for (const marked of [
    "Call mom tomorrow 8pm about it|",
    "Call mom tomorrow 8pm\n|",
    "Call mom|",
    "I sat|",
    "Off until tomorrow|",
    "晚饭|",
    "|",
    "Dentist Wed, Nov 25, 2026|",
    "2026-11-20 20:00|",
    "`tomorrow 8pm|",
    "tomorrow|land",
    "`tomorrow 8pm`|",
    "```\ntomorrow 8pm|",
    "$$\ntomorrow 8pm|",
    "Call mom Fri, Dec 11, 2026 at 8:00 PM|",
  ]) {
    expect([marked, phrase(marked)?.typed ?? null]).toEqual([marked, null]);
  }
});

test("date phrases: written out in full, the cursor after it", () => {
  expect(formatFullDate(new Date(2026, 10, 20, 20, 0), true)).toBe("Fri, Nov 20, 2026 at 8:00 PM");
  expect(formatFullDate(new Date(2026, 10, 20, 9, 5), true)).toBe("Fri, Nov 20, 2026 at 9:05 AM");
  expect(formatFullDate(new Date(2026, 10, 20), false)).toBe("Fri, Nov 20, 2026");
  const text = "Call mom tomorrow 8pm ";
  const found = datePhraseBefore(text, text.length, NOW)!;
  const result = writeOutDate(text, found);
  expect(result.text).toBe("Call mom Thu, Dec 10, 2026 at 8:00 PM ");
  expect(result.cursor).toBe(result.text.length);
});

test("saved views: a search becomes the web's CEL, and reads back in words", () => {
  const filter = viewFilter({ text: "harbor light", tag: "walks", filters: ["openTasks", "week", "pinned"] });
  // "This week" rolls with the server's clock, not the day it was saved.
  expect(filter).toBe('tag in ["walks"] && content.contains("harbor") && content.contains("light") && has_incomplete_tasks && created_ts >= now - duration("168h") && pinned');
  expect(summarizeFilter(filter)).toBe("#walks · “harbor light” · Open tasks · This week · Pinned");
  // As the web writes them.
  expect(summarizeFilter('"bookmark" in tags')).toBe(null);
  expect(leadingEmoji("🔖 Bookmarks")).toEqual({ emoji: "🔖", rest: "Bookmarks" });
  expect(leadingEmoji("🛠️ Work")?.emoji).toBe("🛠️");
  expect(leadingEmoji("Work tasks")).toBe(null);
  expect(summarizeFilter('creator == "users/you" || visibility == "PUBLIC"')).toBe(null);
  expect(summarizeFilter("")).toBe("All memos");
  expect(suggestedTitle({ text: "harbor" })).toBe("Harbor");
  expect(suggestedTitle({ filters: ["week", "files"] })).toBe("This week");
});

test("saved views and Everyone: the timeline's query", () => {
  expect(celFilter({ state: "NORMAL", filter: "pinned" }, "users/you")).toBe('creator == "users/you" && (pinned)');
  expect(celFilter({ state: "NORMAL", everyone: true }, "users/you")).toBe("");
  expect(celFilter({ state: "NORMAL", everyone: true, text: "a" }, "users/you")).toBe('content.contains("a")');
  // A Space is everyone's already.
  expect(celFilter({ state: "NORMAL", everyone: true, space: "spaces/s" }, "users/you")).toBe('space == "spaces/s"');
});
