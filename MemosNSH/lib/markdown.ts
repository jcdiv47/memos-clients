// Memos' Markdown conventions the app needs outside the renderer: `#tags` and task lists.

/** A `#tag` in text: `#` not after a letter, digit or `_`, then letters, digits, `_`, `-` and `/` (sub-tags). The
 * Rust-regex form `TextView` takes for its `pattern` extension (`\B#`: no word character before the `#`) and the JS
 * form below match the same text: the JS one leaves what comes before the `#` to `afterWord`, as a lookbehind for it
 * runs at every character and took a millisecond for a page of text. */
export const TAG_PATTERN_RUST = String.raw`\B#([\p{L}\p{N}_/-]+)`;
const TAG_PATTERN = /#([\p{L}\p{N}_/-]+)/gu;
const WORD_END = /[\p{L}\p{N}_]$/u;

/** Whether the character before `at` belongs to a word: a `#` there (`a#b`) starts no tag. */
const afterWord = (text: string, at: number) => at > 0 && WORD_END.test(text.slice(Math.max(0, at - 2), at));

/** Lines inside fenced code blocks, which carry no tags or tasks. */
function* proseLines(content: string): Generator<{ line: string; index: number }> {
  const lines = content.split("\n");
  let fence: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (fence === null) fence = marker[0];
      else if (marker[0] === fence) fence = null;
      continue;
    }
    if (fence === null) yield { line, index };
  }
}

/** Whether the line starting at `lineStart` is inside a fenced code block (```) or a math block ($$). */
export function inFence(text: string, lineStart: number): boolean {
  let open: string | null = null;
  for (const line of text.slice(0, lineStart).split("\n")) {
    const fence = /^\s*(```|~~~|\$\$)/.exec(line)?.[1];
    if (!fence) continue;
    if (open === null) open = fence;
    else if (open === fence) open = null;
  }
  return open !== null;
}

/** The distinct tags of a memo's content, in order of appearance. */
export function extractTags(content: string): string[] {
  const tags: string[] = [];
  if (!content.includes("#")) return tags;
  for (const { line } of proseLines(content)) {
    if (!line.includes("#")) continue;
    const withoutCode = line.replace(/`[^`]*`/g, "");
    // `exec` rather than `matchAll`, which compiles the pattern again on every call.
    TAG_PATTERN.lastIndex = 0;
    for (let match = TAG_PATTERN.exec(withoutCode); match; match = TAG_PATTERN.exec(withoutCode)) {
      if (afterWord(withoutCode, match.index)) continue;
      const tag = match[1].replace(/[/-]+$/, "");
      if (tag && !/^\d+$/.test(tag) && !tags.includes(tag)) tags.push(tag);
    }
  }
  return tags;
}

/** Whether `tag` is `filter` or one of its sub-tags (`work/ios` matches `work`). */
export function matchesTag(tag: string, filter: string): boolean {
  return tag === filter || tag.startsWith(`${filter}/`);
}

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\].*)$/;

/** The content with its `index`th task (from 0, in reading order, as `TextView`'s `onTaskPress` counts them) set to
 * `checked`. The content as it was when there is no such task. */
export function setTask(content: string, index: number, checked: boolean): string {
  const lines = content.split("\n");
  let seen = 0;
  for (const { line, index: at } of proseLines(content)) {
    const match = TASK.exec(line);
    if (!match) continue;
    if (seen === index) {
      lines[at] = `${match[1]}${checked ? "x" : " "}${match[3]}`;
      return lines.join("\n");
    }
    seen += 1;
  }
  return content;
}

/** How many tasks a memo has, and how many are done. */
export function taskProgress(content: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  // Most memos have no task: one look for a box spares reading them line by line.
  if (!/\[[ xX]\]/.test(content)) return { done, total };
  for (const { line } of proseLines(content)) {
    const match = TASK.exec(line);
    if (!match) continue;
    total += 1;
    if (match[2] !== " ") done += 1;
  }
  return { done, total };
}

/** A one-line title for a memo: its first heading or first line, without Markdown markers. */
export function memoTitle(content: string, max = 80): string {
  for (const { line } of proseLines(content)) {
    const text = line
      .replace(/^\s{0,3}#{1,6}\s+/, "")
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "")
      .replace(/^>\s?/, "")
      .replace(/[*_~`]/g, "")
      .replace(/!\[[^\]]*]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)]\([^)]*\)/g, "$1")
      .replace(TAG_PATTERN, (tag, _name, at: number, whole: string) => (afterWord(whole, at) ? tag : ""))
      .replace(/\s+/g, " ")
      .trim();
    if (text) return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }
  return "";
}

const WEB_LINK = /https?:\/\/[^\s<>()[\]"'`]+/i;

/** The first web address in a memo's words, outside code: a bare URL or a Markdown link's target, without the
 * punctuation that ends a sentence after it. Null when there is none. */
export function firstWebLink(content: string): string | null {
  for (const { line } of proseLines(content)) {
    const match = WEB_LINK.exec(line.replace(/`[^`]*`/g, ""));
    if (!match) continue;
    const url = match[0].replace(/[.,;:!?*_~]+$/, "");
    // At least a host with a dot, or a name with a port (`localhost:5230`).
    if (/^https?:\/\/[^/?#]*[.:][^/?#]/i.test(url)) return url;
  }
  return null;
}
