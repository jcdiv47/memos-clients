// What someone wrote, rendered: Memos' Markdown with `#tags` as chips that open their timeline and task boxes that
// check off in place.

import { Text } from "nsh";
import { type MarkdownExtension, TextView } from "nsh/base";
import { TAG_PATTERN_RUST, taskProgress } from "../lib/markdown";
import { openTag } from "../nav";
import type { Memo } from "../api/types";
import { checkTask, describe } from "../store/memos";
import { currentUser } from "../store/session";
import { Chip, haptics, pointer, toastError } from "../ui";

const extensions: MarkdownExtension[] = [{ name: "tag", pattern: TAG_PATTERN_RUST }];

const classes = {
  root: `gap-2 leading-relaxed text-card-foreground ${pointer ? "text-sm" : "text-base"}`,
  heading: "font-semibold text-card-foreground",
  heading1: "text-xl tracking-tight mt-0.5",
  heading2: "text-lg tracking-tight mt-0.5",
  heading3: "text-base tracking-tight",
  blockquote: "border-l-2 border-primary/35 pl-3.5 text-muted-foreground",
  code: "rounded-(--radius-tight) bg-well px-1.5 py-0.5 font-mono text-xs",
  codeBlock: "rounded-(--radius-inner) border border-border bg-paper-2",
  codeBlockCode: "p-3 font-mono text-xs leading-normal",
  listItem: "gap-1",
  taskMarker: "size-4 items-center justify-center rounded-(--radius-tight) border border-faint",
  taskMarkerChecked: "border-primary bg-primary text-primary-foreground",
  link: "text-primary",
  highlight: "rounded-(--radius-tight) bg-highlight",
  table: "rounded-(--radius-inner) border border-border",
  tableHead: "bg-well",
  tableCell: "px-3 py-1.5",
  rule: "border-t border-border my-1",
  image: "rounded-(--radius-inner)",
};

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
  class?: string;
}) {
  return (
    <TextView
      markdown={props.content}
      extensions={extensions}
      links="open"
      selectable={props.selectable}
      class={props.class}
      classes={classes}
      renderCustom={(node) => {
        const tag = node.attributes?.["1"];
        if (node.name !== "tag" || !tag) return <Text>{node.text ?? ""}</Text>;
        return <Chip
            label={`#${tag}`}
            onPress={() => {
              haptics.impact("light");
              openTag(tag);
            }}
          />;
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
