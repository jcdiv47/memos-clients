// What the app uses of `nsh-extra`, on the web (nsh.json's `resolve.alias`): the browser's share sheet and position,
// asked of the page (`web/host.js`). Linking the crate's Rust for these two calls makes every visitor download NSH's
// whole runtime. Failures carry the crate's codes, so the app words them the same.

import { host } from "nsh";
import type { CameraModule, LocationModule, ShareModule } from "nsh-extra";

type Answer<T> = { value: T } | { code: string; message: string };

async function ask<T>(name: string, data?: unknown): Promise<T> {
  // As long as the person takes: a share sheet or a permission prompt may stay open.
  const answer = await host.call<Answer<T>>(name, data, { timeout: 0 });
  if ("code" in answer) throw Object.assign(new Error(answer.message), { code: answer.code });
  return answer.value;
}

export const Camera: Pick<CameraModule, "available" | "takePhoto"> = {
  available: async () => false,
  takePhoto: async () => null,
};

export const Location: Pick<LocationModule, "available" | "current"> = {
  available: () => ask("memos.canLocate"),
  current: (options) => ask("memos.locate", options ?? {}),
};

export const Share: Pick<ShareModule, "available" | "show"> = {
  available: () => ask("memos.canShare"),
  show: ({ title, text, url }) => ask("memos.share", { title, text, url }),
};
