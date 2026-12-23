// Dates written the way people say them ("tomorrow 8pm", "next Wednesday", "Dec 20") just before the cursor, and the
// same date written out in full, so a memo read next month still says which Wednesday it meant. The iOS app reads them
// with the system's date detector (`DatePhrases.swift` on `swift-ios`); this is the same behavior for the phrases
// people type most, in English and Chinese. It reads one moment: a day, a part of a day, a clock time, or a count from
// now. Spans ("until Friday"), repeats ("every Friday") and vague times ("this weekend", "soon") are left as typed.

import { inFence } from "./markdown";

/** A date phrase in the text: where it is, the moment it names, and whether it named a time of day. */
export interface DatePhrase {
  /** The phrase as typed: `text.slice(start, end)`. */
  start: number;
  end: number;
  date: Date;
  /** False for a day with no time, like "next Wednesday". */
  includesTime: boolean;
}

const WEEKDAY =
  "monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun";
/** Weekdays said alone: whole names only, as "sat", "sun" and "wed" are words too. */
const FULL_WEEKDAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const MONTH =
  "january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec";
const COUNT = "\\d{1,2}|a|an|one|two|three|four|five|six|seven|eight|nine|ten";
const ORDINAL = "\\d{1,2}(?:st|nd|rd|th)?";

const DAY_PART = [
  "(?:the\\s+)?day\\s+after\\s+tomorrow",
  "today",
  "tonight",
  "tomorrow",
  "tmrw",
  "yesterday",
  "this\\s+(?:morning|afternoon|evening)",
  `(?:next|this|last|coming)\\s+(?:${WEEKDAY})`,
  FULL_WEEKDAY,
  "next\\s+(?:week|month)",
  `in\\s+(?:${COUNT})\\s+(?:days?|weeks?|months?)`,
  `(?:${COUNT})\\s+(?:days?|weeks?)\\s+from\\s+now`,
  `(?:${MONTH})\\.?\\s+${ORDINAL}`,
  `${ORDINAL}\\s+(?:of\\s+)?(?:${MONTH})\\.?`,
].join("|");

const MERIDIEM = "am|pm|a\\.m\\.|p\\.m\\.";
const TIME_PART = [
  `(?:at\\s+)?\\d{1,2}(?::\\d{2})?\\s*(?:${MERIDIEM})`,
  "(?:at\\s+)?\\d{1,2}:\\d{2}",
  "(?:at\\s+)?(?:noon|midday|midnight)",
  "at\\s+\\d{1,2}",
].join("|");

/** The part of a day, only ever after its day: "Good morning" names no moment. */
const PART = "(?:in\\s+the\\s+)?(?:morning|afternoon|evening|night)";
/** Hours and minutes from now. */
const FROM_NOW = `in\\s+(?:half\\s+an\\s+hour|(?:${COUNT})\\s+(?:minutes?|mins?|hours?|hrs?))`;

const EN_PHRASE = `${FROM_NOW}|(?:${DAY_PART})(?:\\s+${PART})?(?:\\s*,?\\s+(?:${TIME_PART}))?|(?:${TIME_PART})(?:\\s+(?:${DAY_PART})(?:\\s+${PART})?)?`;

const ZH_DAY = "今天|明天|大后天|后天|昨天|今(?=[早晚])|明(?=[早晚])|(?:下|这|本|上)?(?:周|星期|礼拜)[一二三四五六日天]";
const ZH_PART = "早上|上午|中午|下午|晚上|傍晚|早|晚";
const ZH_TIME = "\\d{1,2}点(?:半|\\d{1,2}分?)?|\\d{1,2}[:：]\\d{2}";
const ZH_PHRASE = `(?<!每个?)(?:${ZH_DAY})(?:${ZH_PART})?(?:\\s*(?:${ZH_TIME}))?|(?:早上|上午|中午|下午|晚上|傍晚)?\\d{1,2}点(?:半|\\d{1,2}分?)?`;

/** A phrase ending the text (the text has been cut at the phrase's end). The earliest start that still reaches the end
 * is the longest phrase: "at 7 tomorrow", not "tomorrow". */
const ENDING = new RegExp(`(?<![\\p{L}\\p{N}_:/.-])(?:${EN_PHRASE})$|(?:${ZH_PHRASE})$`, "iu");

const MEAL = "breakfast|brunch|lunchtime|lunch|dinnertime|dinner|supper|早饭|早餐|午饭|午餐|晚饭|晚餐|夜宵";
/** " lunch", " for dinner" or " at lunch" after the date: the memo keeps the meal, the date is before it. */
const TRAILING_MEAL = new RegExp(`\\s*(?:(?:for|at)\\s+)?(?:${MEAL})$`, "iu");
/** A word before the phrase that makes it a span ("until tomorrow") or a repeat ("every Friday"), not one moment to
 * write down. */
const SPAN_BEFORE = /(?:^|\s)(?:until|till|til|through|thru|since|between|from|every|each)\s+$/iu;

/** The phrase ending at `cursor`, or with only spaces between it and the cursor; null when there is none. Phrases in
 * code or math, and ones that already name a year, are left alone: they are not prose, or already say when. */
export function datePhraseBefore(text: string, cursor = text.length, now = new Date()): DatePhrase | null {
  if (cursor <= 0 || cursor > text.length) return null;
  const lineStart = text.lastIndexOf("\n", cursor - 1) + 1;
  if (inFence(text, lineStart)) return null;
  // In the middle of a word ("tomorrow|land"), the phrase isn't finished.
  if (/[\p{L}\p{N}]/u.test(text[cursor] ?? "") && !/[ \t]/.test(text[cursor - 1])) return null;
  let end = cursor;
  while (end > lineStart && (text[end - 1] === " " || text[end - 1] === "\t")) end -= 1;
  if (end === lineStart) return null;

  // A meal after the date stays in the memo ("tomorrow for dinner").
  let line = text.slice(lineStart, end);
  const meal = TRAILING_MEAL.exec(line);
  if (meal) line = line.slice(0, meal.index);
  const match = ENDING.exec(line);
  if (!match || !match[0].trim()) return null;
  const typed = match[0];
  const before = line.slice(0, match.index);

  if (/\d{4}/.test(typed)) return null;
  // Right after a written-out date ("Nov 20, 2026 at 8:00 PM", "2026-11-20 20:00"): already exact.
  if (/\d{4},?\s*(?:at\s*)?$/iu.test(before) || /\d[-/.]\d{1,2}\s*$/.test(before)) return null;
  if (SPAN_BEFORE.test(before)) return null;
  // An odd number of backticks before it puts the phrase inside `code`, closed or not.
  if (((before.match(/`/g) ?? []).length & 1) === 1) return null;

  const read = readPhrase(typed, now);
  if (!read) return null;
  const start = lineStart + match.index;
  return { start, end: start + typed.length, ...read };
}

const WEEKDAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const ZH_WEEKDAYS: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WORD_COUNTS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

const count = (word: string) => WORD_COUNTS[word.toLowerCase()] ?? Number(word);

function addDays(day: Date, days: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days);
}

/** The day and time a phrase names, read against `now`. */
function readPhrase(typed: string, now: Date): { date: Date; includesTime: boolean } | null {
  const lower = typed.toLowerCase().replace(/\s+/g, " ").trim();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let day: Date | null = null;
  let hour: number | null = null;
  let minute = 0;

  // The day.
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`^in (?:(half an)|(${COUNT})) (minute|min|hour|hr)s?$`).exec(lower))) {
    const minutes = m[1] ? 30 : count(m[2]) * (m[3].startsWith("h") ? 60 : 1);
    return { date: new Date(now.getTime() + minutes * 60_000), includesTime: true };
  }
  if (/大后天/.test(lower)) day = addDays(today, 3);
  else if (/day after tomorrow|后天/.test(lower)) day = addDays(today, 2);
  else if (/\b(?:tomorrow|tmrw)\b|明[天早晚]/.test(lower)) day = addDays(today, 1);
  else if (/\byesterday\b|昨天/.test(lower)) day = addDays(today, -1);
  else if (/\b(?:today|tonight|this (?:morning|afternoon|evening))\b|今[天早晚]/.test(lower)) day = today;
  else if ((m = new RegExp(`\\b(next|this|last|coming)?\\s*\\b(${WEEKDAY})\\b`).exec(lower))) {
    const target = WEEKDAYS[m[2].slice(0, 3)];
    const ahead = (target - today.getDay() + 7) % 7;
    if (m[1] === "last") day = addDays(today, -(((today.getDay() - target + 7) % 7) || 7));
    else if (m[1] === "next") day = addDays(today, ahead || 7);
    else day = addDays(today, ahead);
  } else if ((m = /(下|这|本|上)?(?:周|星期|礼拜)([一二三四五六日天])/.exec(typed))) {
    const target = ZH_WEEKDAYS[m[2]];
    // Chinese weeks start on Monday: 下周三 is Wednesday of next week.
    const monday = addDays(today, -((today.getDay() + 6) % 7));
    const offset = m[1] === "下" ? 7 : m[1] === "上" ? -7 : 0;
    day = addDays(monday, offset + ((target + 6) % 7));
  } else if (/\bnext week\b/.test(lower)) day = addDays(today, 7);
  else if (/\bnext month\b/.test(lower)) day = new Date(today.getFullYear(), today.getMonth() + 1, today.getDate());
  else if ((m = new RegExp(`\\bin (${COUNT}) (day|week|month)s?\\b`).exec(lower)) || (m = new RegExp(`\\b(${COUNT}) (day|week)s? from now\\b`).exec(lower))) {
    const n = count(m[1]);
    day = m[2] === "month" ? new Date(today.getFullYear(), today.getMonth() + n, today.getDate()) : addDays(today, m[2] === "week" ? n * 7 : n);
  } else if ((m = new RegExp(`\\b(${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(lower)) || (m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})\\b`).exec(lower))) {
    const [monthWord, dateText] = /\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
    const month = MONTHS.indexOf(monthWord.slice(0, 3));
    const date = Number(dateText);
    if (month < 0 || date < 1 || date > 31) return null;
    let candidate = new Date(today.getFullYear(), month, date);
    if (candidate.getMonth() !== month) return null; // Feb 30
    // A date already past this year means next year's.
    if (candidate < today) candidate = new Date(today.getFullYear() + 1, month, date);
    day = candidate;
  }

  // The part of the day, which says which "8" is meant, or stands for a time by itself.
  const morning = /\bmorning\b|早|上午/.test(lower);
  const afternoon = /\bafternoon\b|下午/.test(lower);
  const night = /\b(?:tonight|evening|night)\b|晚/.test(lower);

  // The time.
  if ((m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/.exec(lower))) {
    hour = Number(m[1]) % 12 + (m[3].startsWith("p") ? 12 : 0);
    minute = Number(m[2] ?? 0);
    if (Number(m[1]) > 12) return null;
  } else if (/\b(?:noon|midday)\b/.test(lower)) hour = 12;
  else if (/\bmidnight\b/.test(lower)) {
    hour = 0;
    // Midnight of a day is the end of it.
    day = addDays(day ?? today, 1);
  } else if ((m = /(\d{1,2})[:：](\d{2})/.exec(lower)) || (m = /\bat (\d{1,2})\b/.exec(lower)) || (m = /(\d{1,2})点(半|\d{1,2})?/.exec(lower))) {
    const h = Number(m[1]);
    hour = h;
    minute = m[2] === "半" ? 30 : Number(m[2] ?? 0);
    if (night && (h === 12 || h < 5)) {
      // "Tonight at 12" is the end of the day, and "tonight at 1" is past it.
      hour = h % 12;
      day = addDays(day ?? today, 1);
    } else if ((night || afternoon) && h < 12) hour = h + 12;
    else if (/中午/.test(lower) && h < 3) hour = h + 12;
    // "at 7" is evening, as people mean it; "at 9" is morning.
    else if (!morning && m[0].startsWith("at") && h >= 1 && h <= 7) hour = h + 12;
  } else if (morning) hour = 9;
  else if (afternoon) hour = 15;
  else if (night) hour = /\b(?:tonight|night)\b|今晚/.test(lower) ? 20 : 19;
  else if (/中午/.test(lower)) hour = 12;

  if (hour !== null && (hour > 23 || minute > 59)) return null;
  if (!day && hour === null) return null;
  const base = day ?? today;
  if (hour === null) return { date: new Date(base.getFullYear(), base.getMonth(), base.getDate(), 12), includesTime: false };
  return { date: new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute), includesTime: true };
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The date in full, as the iOS app writes it: "Fri, Nov 20, 2026 at 8:00 PM", or "Fri, Nov 20, 2026". */
export function formatFullDate(date: Date, includesTime: boolean): string {
  const day = `${DAY_NAMES[date.getDay()]}, ${MONTH_NAMES[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
  if (!includesTime) return day;
  const hour = date.getHours() % 12 || 12;
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${day} at ${hour}:${minute} ${date.getHours() < 12 ? "AM" : "PM"}`;
}

/** The text with `phrase` written out in full, and where the cursor goes: after it, keeping what followed. */
export function writeOutDate(text: string, phrase: DatePhrase, cursor = text.length): { text: string; cursor: number } {
  const replacement = formatFullDate(phrase.date, phrase.includesTime);
  return {
    text: text.slice(0, phrase.start) + replacement + text.slice(phrase.end),
    cursor: cursor + replacement.length - (phrase.end - phrase.start),
  };
}
