// How the app writes dates: relative while recent, then a short date.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const pad = (n: number) => String(n).padStart(2, "0");

const DAY_MS = 86_400_000;
/** Zones change their offset on a quarter of an hour, so one holds for all of it. */
const QUARTER_MS = 15 * 60_000;
/** How far local time is from UTC, by quarter hour. Asked of the system once each: on iOS every local field of a `Date`
 * takes the system some 13 µs, and a card's times and day read a couple of dozen. */
const offsets = new Map<number, number>();
let offsetsSince = 0;

function offsetAt(time: number): number {
  // Forgotten each minute, so a traveller's clock follows the device's.
  const now = Date.now();
  if (Math.abs(now - offsetsSince) > 60_000) {
    offsets.clear();
    offsetsSince = now;
  }
  const quarter = Math.floor(time / QUARTER_MS);
  let offset = offsets.get(quarter);
  if (offset === undefined) {
    offset = -new Date(time).getTimezoneOffset() * 60_000;
    offsets.set(quarter, offset);
  }
  return offset;
}

/** `time` as a date whose UTC fields are the device's local ones. */
const local = (time: number): Date => new Date(time + offsetAt(time));
/** The local calendar day of `time`, as a count of days: two of them apart are that many days apart. */
const dayNumber = (time: number): number => Math.floor((time + offsetAt(time)) / DAY_MS);

/** `14:05`, of a `local` date. */
const clock = (date: Date): string => `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;

/** `14:05` in the device's time zone. */
export const clockTime = (time: number): string => clock(local(time));

/** When a memo was written, as a timeline shows it: "Just now", "12m ago", "3h ago", "Yesterday 14:05",
 * "Monday 14:05" (this week), "Mar 3" (this year), "Mar 3, 2024". */
export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = local(time);
  const seconds = Math.round((now - time) / 1000);
  if (seconds < 60 && seconds > -60) return "Just now";
  if (seconds > 0 && seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  const days = dayNumber(now) - dayNumber(time);
  // Later today (a clock ahead of this device's, a time set by hand): the time itself, never "-1h ago".
  if (days === 0) return seconds > 0 ? `${Math.floor(seconds / 3600)}h ago` : clock(date);
  if (days === 1) return `Yesterday ${clock(date)}`;
  if (days > 1 && days < 7) return `${WEEKDAYS[date.getUTCDay()]} ${clock(date)}`;
  const sameYear = date.getUTCFullYear() === local(now).getUTCFullYear();
  return sameYear
    ? `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`
    : `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/** The full date and time, for a tooltip or the detail page: "Mar 3, 2024 at 14:05". */
export function fullTime(iso: string | undefined): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = local(time);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()} at ${clock(date)}`;
}

const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The day a memo was written, as an open memo's title: "Tuesday, December 8", with the year when it is not this
 * one ("March 3, 2024"). */
export function dayTitle(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = local(time);
  return date.getUTCFullYear() === local(now).getUTCFullYear()
    ? `${WEEKDAYS[date.getUTCDay()]}, ${LONG_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`
    : `${LONG_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/** An open memo's time on a phone, short enough to share a line with its audience: "Wed, Dec 9 at 14:16", with the
 * year when it is not this one ("Mar 3, 2024 at 14:05"). */
export function shortDayTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = local(time);
  const day =
    date.getUTCFullYear() === local(now).getUTCFullYear()
      ? `${WEEKDAYS[date.getUTCDay()].slice(0, 3)}, ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`
      : `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
  return `${day} at ${clock(date)}`;
}

/** The group a memo's day falls in, as Notes groups a list: "Today", "Yesterday", "Previous 7 Days",
 * "Previous 30 Days", then its month ("November", with the year when it is not this one: "March 2024"). */
export function dayGroup(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = local(time);
  const days = dayNumber(now) - dayNumber(time);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Previous 7 Days";
  if (days < 30) return "Previous 30 Days";
  const month = LONG_MONTHS[date.getUTCMonth()];
  return date.getUTCFullYear() === local(now).getUTCFullYear() ? month : `${month} ${date.getUTCFullYear()}`;
}
