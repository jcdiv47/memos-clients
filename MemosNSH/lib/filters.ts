// Search's quick filters and the Library's days: the same question asked of the server (a CEL clause) and of the memos
// the app already holds (a test), so a timeline re-filters what it shows exactly as the server chose it.

import type { Memo, MemoFilter } from "../api/types";
import { memoTime } from "../api/types";
import { taskProgress } from "./markdown";

const WEEK_MS = 7 * 24 * 3600_000;

/** The filters search offers, in the order it shows them, with their labels and icons. */
export const FILTERS: { id: MemoFilter; label: string; icon: "circle-check" | "calendar" | "paperclip" | "list-todo" | "link" | "code" | "pin" }[] = [
  { id: "openTasks", label: "Open tasks", icon: "circle-check" },
  { id: "week", label: "This week", icon: "calendar" },
  { id: "files", label: "Files", icon: "paperclip" },
  { id: "tasks", label: "Tasks", icon: "list-todo" },
  { id: "links", label: "Links", icon: "link" },
  { id: "code", label: "Code", icon: "code" },
  { id: "pinned", label: "Pinned", icon: "pin" },
];

/** A local day (`YYYY-MM-DD`) as the epoch milliseconds of its start and of the next day's. */
export function dayBounds(day: string): { start: number; end: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const start = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.getTime(), end: end.getTime() };
}

/** The local day (`YYYY-MM-DD`) of a time. */
export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The CEL clauses of the filters and the day. The server compares `created_ts` with epoch seconds, on both APIs. */
export function filterClauses(filters: readonly MemoFilter[] = [], day?: string, now = Date.now()): string[] {
  const clauses: string[] = [];
  for (const filter of filters) {
    switch (filter) {
      case "openTasks":
        clauses.push("has_incomplete_tasks");
        break;
      case "tasks":
        clauses.push("has_task_list");
        break;
      case "links":
        clauses.push("has_link");
        break;
      case "code":
        clauses.push("has_code");
        break;
      case "files":
        clauses.push("has_attachments");
        break;
      case "pinned":
        clauses.push("pinned");
        break;
      case "week":
        clauses.push(`created_ts > ${Math.floor((now - WEEK_MS) / 1000)}`);
        break;
    }
  }
  const bounds = day ? dayBounds(day) : null;
  if (bounds) clauses.push(`created_ts >= ${Math.floor(bounds.start / 1000)} && created_ts < ${Math.floor(bounds.end / 1000)}`);
  return clauses;
}

const LINK = /\bhttps?:\/\/\S+|\[[^\]]*\]\([^)]+\)/;
const CODE = /```|`[^`\n]+`/;

/** Whether a memo answers every filter and lies on the day: the server's `property` where it sent one, else the text. */
export function matchesFilters(memo: Memo, filters: readonly MemoFilter[] = [], day?: string, now = Date.now()): boolean {
  // Most feeds have neither, and ask this of every memo they hold at each change.
  if (filters.length === 0 && !day) return true;
  const created = Date.parse(memo.createTime ?? memoTime(memo));
  for (const filter of filters) {
    switch (filter) {
      case "openTasks": {
        const p = taskProgress(memo.content);
        if (!(memo.property?.hasIncompleteTasks ?? p.done < p.total)) return false;
        break;
      }
      case "tasks":
        if (!(memo.property?.hasTaskList ?? taskProgress(memo.content).total > 0)) return false;
        break;
      case "links":
        if (!(memo.property?.hasLink ?? LINK.test(memo.content))) return false;
        break;
      case "code":
        if (!(memo.property?.hasCode ?? CODE.test(memo.content))) return false;
        break;
      case "files":
        if ((memo.attachments?.length ?? 0) === 0) return false;
        break;
      case "pinned":
        if (!memo.pinned) return false;
        break;
      case "week":
        if (Number.isNaN(created) || created <= now - WEEK_MS) return false;
        break;
    }
  }
  if (day) {
    const bounds = dayBounds(day);
    if (bounds && (Number.isNaN(created) || created < bounds.start || created >= bounds.end)) return false;
  }
  return true;
}
