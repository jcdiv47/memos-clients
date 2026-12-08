// A memo's files: pictures as thumbnails that open whole in a lightbox, other files by name, kind and size. Their
// bytes need the session's credentials, so the app loads them itself (`store/files`).

import { resource, signal, Text, View } from "nsh";
import type { Attachment } from "../api/types";
import { imageSource, isImage } from "../store/files";
import { Icon, type IconName, Lightbox, Thumbnail } from "../ui";

function iconOf(type: string): IconName {
  if (type.startsWith("image/")) return "file-image";
  if (type.startsWith("audio/")) return "file-audio-2";
  if (type.startsWith("text/") || type.includes("pdf") || type.includes("document")) return "file-text";
  return "file";
}

function sizeOf(size: string | number | undefined): string {
  const bytes = Number(size ?? 0);
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The picture shown whole over the app, or null (one viewer for the whole app, outside any list cell). */
const viewing = signal<Attachment | null>(null);

/** One picture's thumbnail; pressed, the viewer shows it whole. */
function Picture(props: { file: Attachment }) {
  const thumb = resource(
    () => props.file,
    (file) => imageSource(file, true),
  );
  return (
    <Thumbnail
      src={thumb() ?? null}
      failed={thumb.state() === "errored"}
      label={props.file.filename}
      onPress={() => viewing.set(props.file)}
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
        if (!open) viewing.set(null);
      }}
      title={viewing()?.filename ?? ""}
      src={urlOf(full) ?? urlOf(thumb)}
      failed={full.state() === "errored" && !urlOf(thumb)}
      testID="picture-viewer"
    />
  );
}

/** Closes the viewer (signing out). */
export const closePictureViewer = () => viewing.set(null);

function FileRow(props: { file: Attachment }) {
  return (
    <View
      class="max-w-full flex-row items-center gap-2 rounded-(--radius-inner) bg-well px-3 py-2"
      accessibilityLabel={`Attachment ${props.file.filename}${sizeOf(props.file.size) ? `, ${sizeOf(props.file.size)}` : ""}`}
    >
      <Icon name={iconOf(props.file.type)} tone="muted" />
      <Text class="shrink truncate text-sm text-foreground">{props.file.filename}</Text>
      <If when={sizeOf(props.file.size)}>
        <Text class="text-xs text-muted-foreground tabular-nums">{sizeOf(props.file.size)}</Text>
      </If>
    </View>
  );
}

export function Attachments(props: { attachments: Attachment[] }) {
  const pictures = () => props.attachments.filter(isImage);
  const others = () => props.attachments.filter((file) => !isImage(file));
  return (
    <View class="gap-2">
      <If when={pictures().length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={pictures()} key={(a) => a.name}>
            {(file) => <Picture file={file()} />}
          </Each>
        </View>
      </If>
      <If when={others().length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={others()} key={(a) => a.name}>
            {(file) => <FileRow file={file()} />}
          </Each>
        </View>
      </If>
    </View>
  );
}
