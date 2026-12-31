// What someone wrote, rendered: Memos' Markdown with `#tags` as chips that open their timeline and task boxes that
// check off in place.

import { context, Text, token, View } from "nsh";
import { type MarkdownExtension, type MarkdownOptions, TextView } from "nsh/base";
import { TAG_PATTERN_RUST, taskProgress } from "../lib/markdown";
import { openTag } from "../nav";
import type { Memo } from "../api/types";
import { checkTask, describe } from "../store/memos";
import { currentUser } from "../store/session";
import { Chip, haptics, pointer, toastError } from "../ui";

// The space before a tag goes with the tag (drawn as the chip's own margin), so a struck-through task's line ends at its
// last word rather than running on under the gap before the chip.
const extensions: MarkdownExtension[] = [{ name: "tag", pattern: `[ \t]?${TAG_PATTERN_RUST}[ \t]?` }];

/** A return in a memo is a line break, as on Memos' web page. */
const options: MarkdownOptions = { preserveLineBreaks: true };

/** What the user searched for: memos under it mark where their text matches (the search page provides it). */
export const SearchHighlight = context<string>("");

/** Code, link targets, bare URLs and tags: where a search's mark would change what the Markdown means. */
const PROTECTED = /(```[\s\S]*?```|`[^`\n]*`|\]\([^)]*\)|https?:\/\/\S+|#[^\s#]+)/;

/** `markdown` with each case-insensitive occurrence of each word of `query` marked (`<mark>`, drawn in the theme's `highlight`),
 * outside code, link targets, URLs and tags. */
export function markMatches(markdown: string, query: string): string {
  // Each word on its own, as search matches them.
  const needle = query
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  if (!needle) return markdown;
  const find = new RegExp(needle, "gi");
  return markdown
    .split(PROTECTED)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(find, (m) => `<mark>${m.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</mark>`)))
    .join("");
}

const classes = {
  root: `gap-2 leading-relaxed text-card-foreground ${pointer ? "text-sm" : "text-base"}`,
  heading: "font-semibold text-card-foreground",
  // A card's headings stay under the page title's size: they head a memo, not the page.
  heading1: `${pointer ? "text-[17px]" : "text-xl"} tracking-tight mt-0.5`,
  heading2: `${pointer ? "text-[15.5px]" : "text-lg"} tracking-tight mt-0.5`,
  heading3: `${pointer ? "text-sm" : "text-base"} tracking-tight`,
  blockquote: "border-l-2 border-primary/35 pl-3.5 text-muted-foreground",
  code: `rounded-(--radius-tight) bg-well px-1.5 py-0.5 font-mono ${pointer ? "text-xs" : "text-sm"}`,
  codeBlock: "rounded-(--radius-inner) border border-border bg-paper-2",
  codeBlockCode: `p-3 font-mono leading-normal ${pointer ? "text-xs" : "text-sm"}`,
  listItem: pointer ? "gap-1.5" : "gap-2",
  // Phones: a box a finger finds, centered on its line.
  taskMarker: `${pointer ? "size-4" : "mt-[3.5px] size-[18px]"} items-center justify-center rounded-[4px] border border-faint/70`,
  // Phones: room between list rows, so a finger finds the right box.
  list: pointer ? "" : "gap-2.5",
  taskMarkerChecked: "border-primary bg-primary text-primary-foreground",
  link: "text-primary",
  // A marker's wash under the match: the text keeps its own color, so a match inside a link stays a link.
  highlight: "rounded-[3px] bg-highlight px-0.5",
  table: "overflow-hidden rounded-(--radius-inner) border border-border",
  tableHead: "bg-well",
  tableCell: "px-3 py-1.5",
  rule: "border-t border-border my-1",
  image: "rounded-(--radius-inner)",
};

/** The open memo on the desktop: the same parts, its text a step larger for reading at length. */
const desktopReading = {
  ...classes,
  root: classes.root.replace("gap-2", "gap-3").replace("text-sm", "text-[15.5px]").replace("leading-relaxed", "leading-[1.65]"),
  heading1: "text-[22px] tracking-tight mt-0.5",
  heading2: "text-lg tracking-tight mt-1",
  listItem: "gap-2",
  // A box to match the larger reading text, centered on its first line.
  taskMarker: "mt-0.5 size-[18px] items-center justify-center rounded-[4px] border border-faint/70",
};

/** The open memo on a phone: iOS's 17-point reading body, with room between its blocks. */
const phoneReading = {
  ...classes,
  root: classes.root.replace("gap-2", "gap-3").replace("text-base", "text-[17px]").replace("leading-relaxed", "leading-[1.55]"),
  heading1: "text-2xl tracking-tight mt-0.5",
  heading2: "text-xl tracking-tight mt-1",
  heading3: "text-[17px] tracking-tight",
  // A box to match the 17-point text, centered on its first line.
  taskMarker: "mt-[4px] size-[19px] items-center justify-center rounded-[4px] border border-faint/70",
  list: "gap-3",
};

const readingClasses = pointer ? desktopReading : phoneReading;

/** A comment on a phone: a step under its author's name, as a conversation reads. */
const commentClasses = { ...classes, root: classes.root.replace("text-base", "text-[15px]") };

/** Whether the signed-in user may change `memo` (a Space member's memo is theirs to change, not ours). */
export const isOwn = (memo: Memo) => memo.creator === currentUser().name || memo.creator === "users/local";

/**
 * A memo's content. `memo` is the memo's name: its tasks check off through the store (optimistically, rolled back
 * with a message if the server refuses). `selectable` for the detail view, where people copy from it.
 */
export function MemoContent(props: {
  memo: string;
  content: string;
  selectable?: boolean;
  /** Its tasks show but do not check off: a comment, or a memo someone else wrote. */
  readOnly?: boolean;
  /** The open memo, read at length: a step larger. */
  reading?: boolean;
  /** A comment: on phones a step smaller, under its author's name. */
  comment?: boolean;
  class?: string;
}) {
  const query = SearchHighlight().trim();
  return (
    <TextView
      // Under a search, the words that matched are marked as a highlighter would (the theme's `highlight`).
      markdown={query ? markMatches(props.content, query) : props.content}
      extensions={extensions}
      options={options}
      links="open"
      // Fenced code is colored by its language and `$…$` typeset by the text view itself. A long line scrolls
      // sideways without a bar, as the SwiftUI app's code does.
      codeBlockScrollbar={false}
      selectable={props.selectable}
      class={props.class}
      classes={props.reading ? readingClasses : props.comment && !pointer ? commentClasses : classes}
      // The done box's ✓ is drawn by the text view in its own color, not the class's: white on the solid blue, as
      // every solid fill's label, in both appearances.
      styles={{ taskMarkerChecked: { color: token("primary-foreground") } }}
      renderCustom={(node) => {
        const tag = node.attributes?.["1"];
        if (node.name !== "tag" || !tag) return <Text>{node.text ?? ""}</Text>;
        const chip = <Chip
            label={`#${tag}`}
            size={props.reading ? "md" : "sm"}
            onPress={() => {
              haptics.impact("light");
              openTag(tag);
            }}
          />;
        // The spaces around a tag are the chip's margins, a little narrower than a space: its own padding reads as air.
        const before = /^\s/.test(node.text ?? "");
        const after = /\s$/.test(node.text ?? "");
        return before || after ? <View class={`${before ? "pl-1" : ""} ${after ? "pr-0.5" : ""}`}>{chip}</View> : chip;
      }}
      onTaskPress={
        props.readOnly
          ? undefined
          : ({ index, checked }) => {
              // Checking the last open task is a small success; any other check is a tick.
              const progress = taskProgress(props.content);
              if (checked && progress.total > 0 && progress.done + 1 === progress.total) haptics.notify("success");
              else haptics.selection();
              checkTask(props.memo, index, checked).catch((error) => toastError("Couldn’t update the task.", describe(error)));
            }
      }
    />
  );
}
