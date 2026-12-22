// Lists that go on by themselves in the composer: return in a bullet, a numbered item or a task starts the next one, and
// return in an empty one ends the list.

import { inFence } from "./markdown";

/** What follows a return in a list item: the next item's marker, or the text without the empty item it ends. */
export type ListEdit = { kind: "continue"; marker: string } | { kind: "end"; text: string; cursor: number };

/** Indent, marker (a bullet, or a number of up to three digits: "2026. " is a year), its space, a task's box, the rest. */
const ITEM = /^([ \t]*)(?:([-*+])|(\d{1,3})([.)]))([ \t]+)(\[[ xX]\](?:[ \t]+|$))?(.*)$/;
/** `- - -` and `* * *` are rules, not items. */
const RULE = /^\s*([-*])(?:\s*\1){2,}\s*$/;

/** The edit a return calls for, `cursor` being just after the line break it typed; null outside a list and in code. */
export function listEditAfterReturn(text: string, cursor: number): ListEdit | null {
  if (text[cursor - 1] !== "\n") return null;
  const lineStart = cursor < 2 ? 0 : text.lastIndexOf("\n", cursor - 2) + 1;
  const line = text.slice(lineStart, cursor - 1);
  const item = ITEM.exec(line);
  if (!item || RULE.test(line) || inFence(text, lineStart)) return null;
  const [, indent, bullet, number, delimiter, space, box, content] = item;

  // Nothing written in it, before the cursor or after: the list is over, and the line is plain again.
  const after = text[cursor];
  if (!content.trim() && (after === undefined || after === "\n")) {
    return { kind: "end", text: text.slice(0, lineStart) + text.slice(cursor), cursor: lineStart };
  }
  const marker = bullet ?? `${Number(number) + 1}${delimiter}`;
  // The next task is still to do, whatever this one is.
  return { kind: "continue", marker: `${indent}${marker}${space}${box ? "[ ] " : ""}` };
}
