// How the app writes dates: relative while recent, then a short date.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const pad = (n: number) => String(n).padStart(2, "0");

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** `14:05` in the device's time zone. */
export function clockTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** When a memo was written, as a timeline shows it: "Just now", "12m ago", "3h ago", "Yesterday 14:05",
 * "Monday 14:05" (this week), "Mar 3" (this year), "Mar 3, 2024". */
export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = new Date(time);
  const seconds = Math.round((now - time) / 1000);
  if (seconds < 60 && seconds > -60) return "Just now";
  if (seconds > 0 && seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  const today = startOfDay(new Date(now));
  const day = startOfDay(date);
  const days = Math.round((today - day) / 86_400_000);
  // Later today (a clock ahead of this device's, a time set by hand): the time itself, never "-1h ago".
  if (days === 0) return seconds > 0 ? `${Math.floor(seconds / 3600)}h ago` : clockTime(date);
  if (days === 1) return `Yesterday ${clockTime(date)}`;
  if (days > 1 && days < 7) return `${WEEKDAYS[date.getDay()]} ${clockTime(date)}`;
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return sameYear
    ? `${MONTHS[date.getMonth()]} ${date.getDate()}`
    : `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

/** The full date and time, for a tooltip or the detail page: "Mar 3, 2024 at 14:05". */
export function fullTime(iso: string | undefined): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = new Date(time);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()} at ${clockTime(date)}`;
}

const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The day a memo was written, as an open memo's title: "Tuesday, December 8", with the year when it is not this
 * one ("March 3, 2024"). */
export function dayTitle(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = new Date(time);
  return date.getFullYear() === new Date(now).getFullYear()
    ? `${WEEKDAYS[date.getDay()]}, ${LONG_MONTHS[date.getMonth()]} ${date.getDate()}`
    : `${LONG_MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

/** An open memo's time on a phone, short enough to share a line with its audience: "Wed, Dec 9 at 14:16", with the
 * year when it is not this one ("Mar 3, 2024 at 14:05"). */
export function shortDayTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = new Date(time);
  const day =
    date.getFullYear() === new Date(now).getFullYear()
      ? `${WEEKDAYS[date.getDay()].slice(0, 3)}, ${MONTHS[date.getMonth()]} ${date.getDate()}`
      : `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
  return `${day} at ${clockTime(date)}`;
}

/** The group a memo's day falls in, as Notes groups a list: "Today", "Yesterday", "Previous 7 Days",
 * "Previous 30 Days", then its month ("November", with the year when it is not this one: "March 2024"). */
export function dayGroup(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = new Date(time);
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Previous 7 Days";
  if (days < 30) return "Previous 30 Days";
  const month = LONG_MONTHS[date.getMonth()];
  return date.getFullYear() === new Date(now).getFullYear() ? month : `${month} ${date.getFullYear()}`;
}
