// A memo's files: pictures as thumbnails that open whole in a lightbox, other files by name, kind and size. Their
// bytes need the session's credentials, so the app loads them itself (`store/files`).

import { platform, resource, signal, View } from "nsh";
import type { Attachment } from "../api/types";
import { fileUrl, imageSource, isImage, isViewable, openSaved, saveFile } from "../store/files";
import { describe } from "../store/memos";
import { fileHeaders } from "../store/session";
import { Button, DocumentViewer, FileChip, fileSize, Lightbox, pointer, Thumbnail, toast, toastError } from "../ui";

/** The pictures of the memo being looked at and which one shows, or null (one viewer for the whole app, outside any
 * list cell). */
const viewer = signal<{ pictures: Attachment[]; index: number } | null>(null);
const viewing = () => {
  const v = viewer();
  return v ? (v.pictures[v.index] ?? null) : null;
};

/** One picture's thumbnail; pressed, the viewer shows it whole. */
function Picture(props: { file: Attachment; siblings: Attachment[] }) {
  const thumb = resource(
    () => props.file,
    (file) => imageSource(file, true),
  );
  return (
    <Thumbnail
      src={thumb() ?? null}
      failed={thumb.state() === "errored"}
      label={props.file.filename}
      onPress={() => viewer.set({ pictures: props.siblings, index: Math.max(0, props.siblings.findIndex((p) => p.name === props.file.name)) })}
      testID={`attachment-${props.file.name}`}
    />
  );
}

/** The app's picture viewer: mounted once beside the toasts. The whole picture loads once it is asked for, its
 * thumbnail standing in meanwhile. */
export function PictureViewer() {
  // Each result names its picture: a resource keeps its last value while it loads again or after it fails, so a
  // value is shown only while it is the viewed picture's.
  const load = (thumbnail: boolean) =>
    resource(
      () => viewing(),
      async (file) => (file ? { name: file.name, url: await imageSource(file, thumbnail) } : null),
    );
  const thumb = load(true);
  const full = load(false);
  const urlOf = (res: typeof thumb) => {
    const value = res();
    return res.state() === "ready" && value && value.name === viewing()?.name ? value.url : null;
  };
  return (
    <Lightbox
      open={!!viewing()}
      onOpenChange={(open) => {
        if (!open) viewer.set(null);
      }}
      position={viewer() ? { index: viewer()!.index, count: viewer()!.pictures.length } : undefined}
      onStep={(by) =>
        viewer.update((v) => (v ? { ...v, index: Math.min(v.pictures.length - 1, Math.max(0, v.index + by)) } : v))
      }
      title={viewing()?.filename ?? ""}
      src={urlOf(full) ?? urlOf(thumb)}
      failed={full.state() === "errored" && !urlOf(thumb)}
      testID="picture-viewer"
    />
  );
}

/** The file open in the document viewer, or null. */
const document = signal<Attachment | null>(null);

/** Saves the file in Downloads (desktops) and says where, with a way to it in the Finder. */
async function download(file: Attachment) {
  try {
    const path = await saveFile(file, "downloads");
    toast({
      title: "Saved to Downloads",
      description: path.split("/").pop(),
      action: canOpen ? { label: "Show in Finder", onPress: () => void openSaved(path, true).catch(() => undefined) } : undefined,
    });
  } catch (error) {
    toastError(`Couldn’t save ${file.filename}.`, describe(error));
  }
}

/** Opens the file with its own app (macOS): a copy in the app's folder, handed to the system. */
async function openWithApp(file: Attachment) {
  try {
    await openSaved(await saveFile(file, "app"));
  } catch (error) {
    toastError(`Couldn’t open ${file.filename}.`, describe(error));
  }
}

/** macOS opens a saved file with its app (`open`). */
const canOpen = platform.os === "macos";

/** Opens a file: in the viewer when the web engine shows it; on the Mac otherwise with its own app. */
function openFile(file: Attachment) {
  if (isViewable(file)) document.set(file);
  else if (canOpen) void openWithApp(file);
  else if (pointer) void download(file);
  else toast({ title: "This file can’t be opened here", description: "Open it in Memos on the web or on a Mac." });
}

/** The app's document viewer, beside the picture viewer. */
export function DocumentViewerHost() {
  const headers = resource(
    () => document(),
    async (file) => (file && !file.externalLink ? await fileHeaders() : {}),
  );
  return (
    <DocumentViewer
      open={!!document() && headers.state() === "ready"}
      onOpenChange={(open) => {
        if (!open) document.set(null);
      }}
      title={document()?.filename ?? ""}
      src={document() ? fileUrl(document()!) : null}
      headers={headers() ?? undefined}
      actions={
        pointer ? (
          <>
            <If when={canOpen}>
              <Button label="Open" variant="ghost" size="sm" onPress={() => document() && void openWithApp(document()!)} />
            </If>
            <Button label="Save to Downloads" variant="ghost" size="sm" icon="download" onPress={() => document() && void download(document()!)} />
          </>
        ) : undefined
      }
      testID="document-viewer"
    />
  );
}

/** Closes the viewers (signing out). */
export const closePictureViewer = () => {
  viewer.set(null);
  document.set(null);
};

export function Attachments(props: { attachments: Attachment[] }) {
  const pictures = () => props.attachments.filter(isImage);
  const others = () => props.attachments.filter((file) => !isImage(file));
  return (
    <View class="gap-2">
      <If when={pictures().length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={pictures()} key={(a) => a.name}>
            {(file) => <Picture file={file()} siblings={pictures()} />}
          </Each>
        </View>
      </If>
      <If when={others().length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={others()} key={(a) => a.name}>
            {(file) => (
              <FileChip
                name={file().filename}
                type={file().type}
                size={fileSize(file().size)}
                onPress={() => openFile(file())}
                testID={`attachment-${file().name}`}
              />
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}
