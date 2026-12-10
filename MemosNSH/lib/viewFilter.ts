// A saved view's filter: written from a search (its words, tag and quick filters) as the CEL the web writes, and read
// back into words for the view's row ("#idea · Open tasks"). A filter written by hand on the web reads back as null:
// the row shows it as written.

import type { MemoFilter } from "../api/types";
import { celString } from "../store/backend";
import { FILTERS, filterClauses } from "./filters";

/** An emoji leading a title ("🔖 Bookmarks", as the web names views it has no icon for), and the words after it. */
export function leadingEmoji(title: string): { emoji: string; rest: string } | null {
  const m = /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*)\s+(\S.*)$/u.exec(title.trim());
  return m ? { emoji: m[1], rest: m[2] } : null;
}

/** What a search asks, to save as a view. */
export interface ViewSearch {
  text?: string;
  tag?: string;
  filters?: readonly MemoFilter[];
}

/** "This week" as a view keeps it: measured from the server's `now` whenever the view opens, not from the day it was
 * saved (search's own clause names a date). */
const ROLLING_WEEK = 'created_ts >= now - duration("168h")';

/** A filter's clause in a view: search's, but "This week" rolling. */
const viewClause = (filter: MemoFilter) => (filter === "week" ? ROLLING_WEEK : filterClauses([filter])[0]);

/** The CEL of a search, as a view keeps it: the user's own memos are the timeline's to add, not the view's. */
export function viewFilter(search: ViewSearch): string {
  const parts: string[] = [];
  if (search.tag) parts.push(`tag in [${celString(search.tag)}]`);
  const text = search.text?.trim();
  if (text) for (const word of text.split(/\s+/)) parts.push(`content.contains(${celString(word)})`);
  parts.push(...(search.filters ?? []).map(viewClause));
  return parts.join(" && ");
}

/** A title for a view of `search`, to start its name with: its words, its tag, or its first filter. */
export function suggestedTitle(search: ViewSearch): string {
  const text = search.text?.trim();
  if (text) return text.charAt(0).toUpperCase() + text.slice(1);
  if (search.tag) return `#${search.tag}`;
  const first = (search.filters ?? [])[0];
  return first ? (FILTERS.find((f) => f.id === first)?.label ?? "") : "";
}

const CLAUSE_LABELS: Record<string, string> = Object.fromEntries(FILTERS.map((f) => [viewClause(f.id), f.label]));

function unquote(literal: string): string | null {
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(literal.trim());
  return m ? m[1].replace(/\\(.)/g, "$1") : null;
}

/** A filter in words ("#idea · “harbor” · Open tasks"), or null when it holds a clause search could not have written. */
export function summarizeFilter(filter: string): string | null {
  const trimmed = filter.trim();
  if (!trimmed) return "All memos";
  const tags: string[] = [];
  const words: string[] = [];
  const kinds: string[] = [];
  for (const raw of trimmed.split(" && ")) {
    const clause = raw.trim();
    let m: RegExpExecArray | null;
    if ((m = /^tag in \[(.+)\]$/.exec(clause))) {
      const tag = unquote(m[1]);
      if (tag === null) return null;
      tags.push(`#${tag}`);
    } else if ((m = /^content\.contains\((.+)\)$/.exec(clause))) {
      const word = unquote(m[1]);
      if (word === null) return null;
      words.push(word);
    } else if (CLAUSE_LABELS[clause]) kinds.push(CLAUSE_LABELS[clause]);
    else return null;
  }
  return [...tags, ...(words.length ? [`“${words.join(" ")}”`] : []), ...kinds].join(" · ");
}
