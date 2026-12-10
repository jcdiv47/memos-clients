// Attachment files. Their bytes need the session's credentials, so the app fetches them itself and shows them from
// object URLs, kept for the session (a timeline shows the same pictures again as it scrolls).

import { exists, mkdir, writeFile } from "fs/promises";
import { homedir } from "os";
import proc, { run } from "process";
import { platform, untracked } from "nsh";
import { ApiError, type Attachment } from "../api/types";
import { backend, fetchFile, resolveUrl } from "./session";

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

/** What the user picked, pasted or dropped: a `File`, or a picked file's parts. */
export interface LocalFile {
  name: string;
  type: string;
  bytes: () => Promise<Uint8Array>;
}

/** Uploads a file to the signed-in server, unattached until a memo takes it. */
export async function uploadFile(file: LocalFile): Promise<Attachment> {
  const source = untracked(backend);
  if (!source) throw new ApiError("unauthenticated", "Sign in first.");
  return source.uploadAttachment({ filename: file.name || "file", type: file.type, bytes: await file.bytes() });
}

/** Forgets an uploaded file no memo took (the user removed it, or left without saving). Failures are ignored: the
 * server keeps an orphan at worst. */
export function discardUpload(name: string) {
  void untracked(backend)?.deleteAttachment(name).catch(() => undefined);
}

/** Whether a web view shows the file (WebKit: PDFs, text, web pages, audio and video; Office documents on iOS). */
export function isViewable(file: Attachment): boolean {
  return (
    /^(application\/pdf|text\/|audio\/|video\/|application\/json)/.test(file.type) ||
    (platform.os === "ios" && /officedocument|msword|ms-excel|ms-powerpoint|rtf|keynote|pages|numbers/.test(file.type))
  );
}

/** Opens a saved file with its default app, or shows it in the Finder (`reveal`) (macOS). */
export async function openSaved(path: string, reveal = false): Promise<void> {
  const folder = path.slice(0, path.lastIndexOf("/"));
  const { code, stderr } = await run("/usr/bin/open", reveal ? ["-R", path] : [path], { cwd: folder, timeoutMs: 10_000 });
  if (code !== 0) throw new Error(stderr.trim() || "No app opened the file.");
}

/** Where a file is saved: the user's Downloads, or the app's own folder (to open it with its app). */
export type SaveTo = "downloads" | "app";

/** Saves a file of the server (desktops); resolves with where it went. In Downloads, never over a file already
 * there ("report (2).pdf"); in the app's folder, the same file again replaces its copy. */
export async function saveFile(file: Attachment, to: SaveTo): Promise<string> {
  const response = file.externalLink ? await fetch(fileUrl(file)) : await fetchFile(fileUrl(file));
  if (!response.ok) throw new Error(`The server didn’t send ${file.filename} (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let folder: string;
  if (to === "app") {
    const dataDir = proc.dataDir;
    if (!dataDir) throw new Error("This device keeps no files for the app.");
    // One folder per attachment: two files of one name never meet.
    folder = `${dataDir}/Attachments/${file.name.replace(/^attachments\//, "")}`;
    await mkdir(folder, { recursive: true });
    const path = `${folder}/${file.filename}`;
    await writeFile(path, bytes);
    return path;
  }
  folder = `${homedir()}/Downloads`;
  const dot = file.filename.lastIndexOf(".");
  const stem = dot > 0 ? file.filename.slice(0, dot) : file.filename;
  const ext = dot > 0 ? file.filename.slice(dot) : "";
  let path = `${folder}/${file.filename}`;
  for (let n = 2; await exists(path); n += 1) path = `${folder}/${stem} (${n})${ext}`;
  await writeFile(path, bytes);
  return path;
}
