import { expect, test } from "nsh/test";
import { type Change, type ChangeOp, enqueue } from "./outboxQueue";

let n = 0;
const change = (memo: string, op: ChangeOp, extra: Partial<Change> = {}): Change =>
  ({ ...op, id: `c${(n += 1)}`, memo, createdAt: "2026-12-10T00:00:00Z", attempts: 0, ...extra }) as Change;

test("an edit of a memo not yet sent folds into its create", () => {
  const queue = enqueue([], change("memos/a", { op: "create" }));
  const next = enqueue(queue, change("memos/a", { op: "update", fields: ["pinned"] }));
  expect(next.map((c) => c.op)).toEqual(["create"]);
});

test("edits of one memo merge their fields, keeping the first edit's base", () => {
  let queue = enqueue([], change("memos/a", { op: "update", fields: ["content"], base: "first" }));
  queue = enqueue(queue, change("memos/a", { op: "update", fields: ["pinned", "content"], base: "second" }));
  expect(queue.length).toBe(1);
  const only = queue[0] as Change & { op: "update" };
  expect([...only.fields].sort()).toEqual(["content", "pinned"]);
  expect(only.base).toBe("first");
});

test("an edit never merges into the change being sent, nor into a refused one", () => {
  const sending = change("memos/a", { op: "update", fields: ["pinned"] });
  expect(enqueue([sending], change("memos/a", { op: "update", fields: ["state"] }), sending.id).length).toBe(2);
  const refused = change("memos/a", { op: "update", fields: ["pinned"] }, { failure: "no" });
  expect(enqueue([refused], change("memos/a", { op: "update", fields: ["state"] })).length).toBe(2);
});

test("deleting a memo never sent leaves nothing to send", () => {
  let queue = enqueue([], change("memos/a", { op: "create" }));
  queue = enqueue(queue, change("memos/b", { op: "update", fields: ["pinned"] }));
  queue = enqueue(queue, change("memos/a", { op: "delete" }));
  expect(queue.map((c) => `${c.memo} ${c.op}`)).toEqual(["memos/b update"]);
});

test("a delete replaces what waited for the memo, refused changes included", () => {
  let queue = enqueue([], change("memos/a", { op: "update", fields: ["content"], base: "x" }, { failure: "no" }));
  queue = enqueue(queue, change("memos/a", { op: "delete" }));
  expect(queue.map((c) => c.op)).toEqual(["delete"]);
});
