// Attachment files. Their bytes need the session's credentials, so the app fetches them itself and shows them from
// object URLs, kept for the session (a timeline shows the same pictures again as it scrolls).

import type { Attachment } from "../api/types";
import { fetchFile, resolveUrl } from "./session";

/** Whether the app shows the file as a picture. */
export const isImage = (file: Attachment) => /^image\/(png|jpe?g|gif|webp|heic|heif|bmp)$/i.test(file.type);

/** The file's address on its server: an external link as it is, else `/file/attachments/{id}/{filename}`. */
export function fileUrl(file: Attachment, thumbnail = false): string {
  if (file.externalLink) return file.externalLink;
  const path = `/file/${file.name}/${encodeURIComponent(file.filename)}${thumbnail ? "?thumbnail=true" : ""}`;
  return resolveUrl(path);
}

const MAX_KEPT = 120;
const kept = new Map<string, Promise<string>>();

/** An object URL of the file's picture (its thumbnail when asked), loaded once per session. Rejects when the server
 * does not give it. */
export function imageSource(file: Attachment, thumbnail: boolean): Promise<string> {
  const key = `${file.name}|${thumbnail ? "thumb" : "full"}`;
  let source = kept.get(key);
  if (source) {
    // Used again: the newest, the last to go.
    kept.delete(key);
    kept.set(key, source);
  } else {
    const loading = load(file, thumbnail);
    source = loading;
    loading.catch(() => {
      if (kept.get(key) === loading) kept.delete(key);
    });
    kept.set(key, loading);
    // The oldest go first once many are kept.
    if (kept.size > MAX_KEPT) {
      const [oldest, url] = kept.entries().next().value as [string, Promise<string>];
      kept.delete(oldest);
      void url.then((u) => URL.revokeObjectURL(u), () => undefined);
    }
  }
  return source;
}

async function load(file: Attachment, thumbnail: boolean): Promise<string> {
  const url = fileUrl(file, thumbnail);
  const response = file.externalLink ? await fetch(url) : await fetchFile(url);
  if (!response.ok) throw new Error(`The server didn’t send ${file.filename} (${response.status}).`);
  return URL.createObjectURL(await response.blob());
}

/** Forgets every loaded file (signing out). */
export function resetFiles() {
  for (const url of kept.values()) void url.then((u) => URL.revokeObjectURL(u), () => undefined);
  kept.clear();
}
