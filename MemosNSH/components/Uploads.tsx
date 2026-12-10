// The files of a memo being written: picked, pasted or dropped, uploaded at once (so Save is quick), shown as
// thumbnails and chips that can be removed. The composer owns one `Uploads` per editor.

import { batch, cleanup, Picker, resource, signal, untracked, View } from "nsh";
import type { Attachment } from "../api/types";
import { describe } from "../store/memos";
import { discardUpload, imageSource, type LocalFile, uploadFile } from "../store/files";
import { canLocate, canTakePhoto, CaptureError, takePhoto } from "../lib/capture";
import { FileChip, fileSize, IconButton, pointer, SystemMenu, Thumbnail, toastError } from "../ui";

/** A file of the composer: uploading, uploaded (`attachment`), or failed. */
interface PendingFile {
  key: string;
  name: string;
  type: string;
  size: number;
  status: "uploading" | "ready" | "failed";
  attachment?: Attachment;
  /** A local object URL of a picture, for its thumbnail before the server has it. */
  preview?: string;
}

let keys = 0;

/** The composer's files: those the memo had (`initial`), and those added since. */
export function createUploads(initial: Attachment[]) {
  const files = signal<PendingFile[]>(
    initial.map((a) => ({ key: `k${++keys}`, name: a.filename, type: a.type, size: Number(a.size ?? 0), status: "ready", attachment: a })),
  );
  const had = new Set(initial.map((a) => a.name));
  let kept = false;

  const patch = (key: string, change: Partial<PendingFile>) =>
    files.update((list) => list.map((f) => (f.key === key ? { ...f, ...change } : f)));

  /** Uploads each file, showing it at once. */
  function add(local: (LocalFile & { size: number; preview?: string })[]) {
    for (const file of local) {
      const key = `k${++keys}`;
      files.update((list) => [...list, { key, name: file.name, type: file.type, size: file.size, status: "uploading", preview: file.preview }]);
      uploadFile(file).then(
        (attachment) => {
          // Removed while it uploaded: the server's copy goes too.
          if (!untracked(files).some((f) => f.key === key)) discardUpload(attachment.name);
          else patch(key, { status: "ready", attachment });
        },
        (error) => {
          patch(key, { status: "failed" });
          toastError(`Couldn’t upload ${file.name}.`, describe(error));
        },
      );
    }
  }

  function remove(key: string) {
    const file = untracked(files).find((f) => f.key === key);
    files.update((list) => list.filter((f) => f.key !== key));
    if (file?.preview) URL.revokeObjectURL(file.preview);
    // A file this composer uploaded, never saved with a memo.
    if (file?.attachment && !had.has(file.attachment.name)) discardUpload(file.attachment.name);
  }

  // Leaving without saving: the uploads no memo took are forgotten on the server.
  cleanup(() => {
    for (const file of untracked(files)) {
      if (file.preview) URL.revokeObjectURL(file.preview);
      if (!kept && file.attachment && !had.has(file.attachment.name)) discardUpload(file.attachment.name);
    }
  });

  return {
    files: () => files(),
    add,
    remove,
    /** The uploaded files, in order (tracked). */
    attachments: () => files().flatMap((f) => (f.status === "ready" && f.attachment ? [f.attachment] : [])),
    /** A file is still uploading (tracked). */
    busy: () => files().some((f) => f.status === "uploading"),
    /** The files differ from the memo's (tracked). */
    changed: () => {
      const now = files().flatMap((f) => (f.status === "ready" && f.attachment ? [f.attachment.name] : []));
      return now.length !== had.size || now.some((name) => !had.has(name));
    },
    /** A memo took the files: they are no longer the composer's to forget. Starts empty again for the next memo. */
    keep() {
      kept = true;
      batch(() => {
        for (const file of untracked(files)) if (file.preview) URL.revokeObjectURL(file.preview);
        files.set([]);
      });
      had.clear();
      kept = false;
    },
  };
}

export type Uploads = ReturnType<typeof createUploads>;

/** A `File` (pasted, dropped, picked) as the uploads take it, with a local preview of a picture. */
export function fromFile(file: File): LocalFile & { size: number; preview?: string } {
  return {
    name: file.name || (file.type.startsWith("image/") ? `Pasted image.${file.type.split("/")[1] ?? "png"}` : "File"),
    type: file.type || "application/octet-stream",
    size: file.size,
    bytes: () => file.bytes(),
    preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
  };
}

/** Asks the system's picker for files (or, on phones, photos) and adds them. */
async function pick(uploads: Uploads, kind: "files" | "photos") {
  try {
    if (kind === "photos") {
      const images = await Picker.pickImages({ multiple: true, limit: 20, maxDimension: 4096 });
      uploads.add(images.map((image) => fromFile(image.file)));
      return;
    }
    const picked = await Picker.pickFiles({ multiple: true, limit: 20, maxSize: 32 * 1024 * 1024 });
    const tooLarge = picked.filter((p) => p.status === "tooLarge" || !p.file);
    if (tooLarge.length > 0) toastError(`${tooLarge.map((p) => p.name).join(", ")} ${tooLarge.length === 1 ? "is" : "are"} larger than 32 MB.`);
    uploads.add(picked.flatMap((p) => (p.file ? [fromFile(p.file)] : [])));
  } catch (error) {
    toastError("Couldn’t open the picker.", describe(error));
  }
}

/** Takes a photo with the system's camera and adds it. */
async function shoot(uploads: Uploads) {
  try {
    const photo = await takePhoto();
    if (photo) uploads.add([fromFile(photo)]);
  } catch (error) {
    if (error instanceof CaptureError) toastError(error.message, error.detail);
    else toastError("Couldn’t take the photo.", describe(error));
  }
}

/** The button that adds files: the open dialog on the desktops; on phones the system's menu of Photos, the camera,
 * Files and the current location (each where the device has it). */
export function AttachButton(props: { uploads: Uploads; onLocate?: () => void }) {
  return (
    <If
      when={pointer}
      else={
        <SystemMenu
          label="Attach"
          icon="paperclip"
          // In the composer's glass bar on phones: full ink, as the bar's other tools.
          tone="default"
          items={[
            { id: "photos", label: "Photo Library", icon: "photo.on.rectangle" },
            ...(canTakePhoto() ? [{ id: "camera", label: "Take Photo", icon: "camera" }] : []),
            { id: "files", label: "Choose File", icon: "folder" },
            ...(canLocate() && props.onLocate ? [{ id: "location", label: "Current Location", icon: "location" }] : []),
          ]}
          onSelect={(id) => {
            if (id === "camera") void shoot(props.uploads);
            else if (id === "location") props.onLocate?.();
            else void pick(props.uploads, id === "photos" ? "photos" : "files");
          }}
          testID="composer-attach"
        />
      }
    >
      <IconButton icon="paperclip" label="Attach files" onPress={() => void pick(props.uploads, "files")} testID="composer-attach" />
    </If>
  );
}

/** A picture already on the server, shown from its thumbnail. */
function ServerPicture(props: { attachment: Attachment; onRemove: () => void }) {
  const src = resource(
    () => props.attachment,
    (a) => imageSource(a, true),
  );
  return (
    <Thumbnail
      size="sm"
      src={src() ?? null}
      failed={src.state() === "errored"}
      label={props.attachment.filename}
      onPress={() => undefined}
      onRemove={props.onRemove}
    />
  );
}

/** The composer's files: pictures as small tiles, other files as chips, each removable. */
export function UploadTray(props: { uploads: Uploads }) {
  return (
    <If when={props.uploads.files().length > 0}>
      <View class="flex-row flex-wrap gap-2 pt-1.5 pr-1.5" testID="composer-files">
        <Each of={props.uploads.files()} key={(f) => f.key}>
          {(file) => (
            <If
              when={file().type.startsWith("image/") && file().status !== "failed"}
              else={
                <FileChip
                  name={file().name}
                  type={file().type}
                  size={fileSize(file().size)}
                  busy={file().status === "uploading"}
                  failed={file().status === "failed"}
                  onRemove={() => props.uploads.remove(file().key)}
                />
              }
            >
              <If
                when={file().preview}
                else={<ServerPicture attachment={file().attachment!} onRemove={() => props.uploads.remove(file().key)} />}
              >
                {(preview) => (
                  <Thumbnail
                    size="sm"
                    src={preview()}
                    busy={file().status === "uploading"}
                    label={file().name}
                    onPress={() => undefined}
                    onRemove={() => props.uploads.remove(file().key)}
                  />
                )}
              </If>
            </If>
          )}
        </Each>
      </View>
    </If>
  );
}

