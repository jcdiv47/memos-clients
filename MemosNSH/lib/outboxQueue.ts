// The outbox's queue of changes waiting for the server (store/outbox.ts), and how a new change merges into it. Pure,
// so it is tested on its own; ported from the SwiftUI app's `PendingChange.enqueue`.

import type { MemoPatch } from "../api/types";

/** A field of a memo an edit changes. */
export type PatchField = keyof MemoPatch;

/** What a change does. An update names the fields it sends and, when it sends the text, the server's text it began
 * from (to find an edit made elsewhere meanwhile). */
export type ChangeOp = { op: "create" } | { op: "update"; fields: PatchField[]; base?: string } | { op: "delete" };

/** A change waiting for the server. */
export type Change = ChangeOp & {
  id: string;
  /** The memo, `memos/{id}`. */
  memo: string;
  createdAt: string;
  attempts: number;
  /** Why the server refused it for good: it stays until the user discards it. */
  failure?: string;
};

/** `queue` with `change` added, merged into what waits for the same memo where the result sends the same in fewer
 * requests. `inFlight` is the change being sent now, which nothing merges into. */
export function enqueue(queue: Change[], change: Change, inFlight?: string | null): Change[] {
  const mergeable = (c: Change) => c.memo === change.memo && c.id !== inFlight && !c.failure;
  switch (change.op) {
    case "update": {
      // A waiting create sends the memo's latest state anyway.
      if (queue.some((c) => mergeable(c) && c.op === "create")) return queue;
      let last = -1;
      for (let i = queue.length - 1; i >= 0; i -= 1) {
        if (mergeable(queue[i])) {
          last = i;
          break;
        }
      }
      const found = last >= 0 ? queue[last] : undefined;
      if (found?.op === "update") {
        const next = [...queue];
        next[last] = { ...found, fields: [...new Set([...found.fields, ...change.fields])], base: found.base ?? change.base };
        return next;
      }
      return [...queue, change];
    }
    case "delete": {
      const hadCreate = queue.some((c) => mergeable(c) && c.op === "create");
      // Nothing waiting for the memo matters once it is deleted, refused changes included.
      const rest = queue.filter((c) => !(c.memo === change.memo && c.id !== inFlight));
      // A memo that never reached the server needs no delete.
      if (hadCreate && !rest.some((c) => c.memo === change.memo)) return rest;
      return [...rest, change];
    }
    case "create":
      return [...queue, change];
  }
}

