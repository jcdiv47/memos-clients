// Lists that go on by themselves in the composer.
import { expect, test } from "nsh/test";
import { listEditAfterReturn } from "./lists";

/** The text after a return at `|`, the cursor marked the same way. */
function afterReturn(marked: string): string {
  const at = marked.indexOf("|");
  const text = `${marked.slice(0, at)}\n${marked.slice(at + 1)}`;
  const edit = listEditAfterReturn(text, at + 1);
  if (!edit) return `${text.slice(0, at + 1)}|${text.slice(at + 1)}`;
  if (edit.kind === "end") return `${edit.text.slice(0, edit.cursor)}|${edit.text.slice(edit.cursor)}`;
  return `${text.slice(0, at + 1)}${edit.marker}|${text.slice(at + 1)}`;
}

function check(cases: [string, string][]) {
  for (const [before, after] of cases) expect([before, afterReturn(before)]).toEqual([before, after]);
}

test("lists: the next item starts with the same marker", () => {
  check([
    ["- milk|", "- milk\n- |"],
    ["* milk|", "* milk\n* |"],
    ["  + milk|", "  + milk\n  + |"],
    ["1. one|", "1. one\n2. |"],
    ["9) nine|", "9) nine\n10) |"],
    ["- [ ] call|", "- [ ] call\n- [ ] |"],
    ["- [x] done|", "- [x] done\n- [ ] |"],
    ["1. [ ] one|", "1. [ ] one\n2. [ ] |"],
  ]);
});

test("lists: in the middle of the text", () => {
  check([
    ["- milk|\n- eggs", "- milk\n- |\n- eggs"],
    ["- milk| and eggs", "- milk\n- | and eggs"],
    ["- |milk", "- \n- |milk"],
    ["- milk\n|- eggs", "- milk\n\n|- eggs"],
  ]);
});

test("lists: an empty item ends the list", () => {
  check([
    ["- |", "|"],
    ["- milk\n- |", "- milk\n|"],
    ["- milk\n- |\nafter", "- milk\n|\nafter"],
    ["1. one\n2. |", "1. one\n|"],
    ["- [ ] call\n- [ ] |", "- [ ] call\n|"],
    ["- [ ]|", "|"],
  ]);
});

test("lists: other lines break as usual", () => {
  check([
    ["|", "\n|"],
    ["milk|", "milk\n|"],
    ["-milk|", "-milk\n|"],
    ["- - -|", "- - -\n|"],
    ["2026. A year|", "2026. A year\n|"],
    ["```\n- code|", "```\n- code\n|"],
  ]);
});
