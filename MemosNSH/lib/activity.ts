// The Library's activity: how many memos were written each day, as a heatmap of weeks, and the streak of days in a
// row with one. As `MemoActivity.swift` of the iOS app: levels by the rank of each day's count among the active days,
// and today not breaking the streak until it is over.

import { dayKey } from "./filters";

export interface HeatDay {
  /** `YYYY-MM-DD`, local. */
  day: string;
  count: number;
  /** 0 (none) to 4 (among the busiest days). */
  level: 0 | 1 | 2 | 3 | 4;
  /** After today: drawn as nothing. */
  future: boolean;
}

/** Memos per local day. */
export function countByDay(times: readonly number[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of times) {
    const key = dayKey(new Date(t));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Each distinct count's level, 1 to 4, by its rank among the distinct counts of active days: the least 1, the most 4. */
export function levelsOf(counts: Iterable<number>): Map<number, 1 | 2 | 3 | 4> {
  const distinct = [...new Set([...counts].filter((c) => c > 0))].sort((a, b) => a - b);
  const levels = new Map<number, 1 | 2 | 3 | 4>();
  distinct.forEach((count, rank) => {
    // The busiest days always reach the deepest blue; the rest spread evenly below it.
    const level = distinct.length === 1 ? 4 : ((1 + Math.round((rank * 3) / (distinct.length - 1))) as 1 | 2 | 3 | 4);
    levels.set(count, level);
  });
  return levels;
}

/** `weeks` columns of seven days (Sunday first), the last holding today. */
export function heatmap(times: readonly number[], today: Date, weeks = 27): HeatDay[][] {
  const counts = countByDay(times);
  const levels = levelsOf(counts.values());
  const todayKey = dayKey(today);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  start.setDate(start.getDate() - start.getDay() - (weeks - 1) * 7);
  const columns: HeatDay[][] = [];
  let future = false;
  for (let w = 0; w < weeks; w += 1) {
    const column: HeatDay[] = [];
    for (let d = 0; d < 7; d += 1) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d);
      const key = dayKey(date);
      const count = future ? 0 : (counts.get(key) ?? 0);
      column.push({ day: key, count, level: count > 0 ? (levels.get(count) ?? 1) : 0, future });
      if (key === todayKey) future = true;
    }
    columns.push(column);
  }
  return columns;
}

/** Days in a row with a memo, ending today (or yesterday, while today has none yet). */
export function streak(times: readonly number[], today: Date): number {
  const counts = countByDay(times);
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!counts.has(dayKey(day))) day.setDate(day.getDate() - 1);
  let run = 0;
  while (counts.has(dayKey(day))) {
    run += 1;
    day.setDate(day.getDate() - 1);
  }
  return run;
}

/** How many distinct days have a memo. */
export function activeDays(times: readonly number[]): number {
  return countByDay(times).size;
}
