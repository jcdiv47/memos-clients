// Previews of web links, as the server reads the pages (`GetLinkMetadata`), kept for the session by address. A page
// with no title, or one the server won't or can't read, has none; so does every link while the device is offline or
// on the on-device library.

import { network, signal, untracked } from "nsh";
import type { LinkMetadata } from "../api/types";
import { backend } from "./session";

/** Each address asked about: its preview, or null when it has none. Absent while unknown. */
const previews = signal<Record<string, LinkMetadata | null>>({});
const asking = new Map<string, Promise<void>>();
/** Bumped when the account changes: an answer for the last one is dropped. */
let generation = 0;

/** The preview of `url` once known, null when it has none, undefined while unknown (tracked). */
export const linkPreview = (url: string): LinkMetadata | null | undefined => previews()[url];

/** Asks the server about `url`, once per session (again after a failure that may pass, such as being offline). */
export function loadLinkPreview(url: string): Promise<void> {
  if (url in untracked(previews)) return Promise.resolve();
  const pending = asking.get(url);
  if (pending) return pending;
  const source = untracked(backend);
  if (!source || source.kind !== "server" || !untracked(network).online) return Promise.resolve();
  const started = generation;
  const task = (async () => {
    let found: LinkMetadata | null;
    try {
      const metadata = await source.linkMetadata(url);
      found = metadata?.title?.trim() ? { ...metadata, url: metadata.url || url } : null;
    } catch (error) {
      // The server answered that it won't read the page: there is no preview. Not reaching it may pass.
      if ((error as { code?: string }).code === "network") return;
      found = null;
    } finally {
      asking.delete(url);
    }
    if (started !== generation) return;
    previews.update((all) => ({ ...all, [url]: found }));
  })();
  asking.set(url, task);
  return task;
}

/** Forgets every preview (another account). */
export function resetLinkPreviews() {
  generation += 1;
  asking.clear();
  previews.set({});
}
