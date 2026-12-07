// A memo's files, by name and kind. Their contents need the session's credentials, so the app lists them rather than
// loading them; a memo of only files still shows what it holds.

import { Text, View } from "nsh";
import type { Attachment } from "../api/types";
import { Icon, type IconName } from "../ui";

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

export function Attachments(props: { attachments: Attachment[] }) {
  return (
    <View class="flex-row flex-wrap gap-2">
      <Each of={props.attachments} key={(a) => a.name}>
        {(file) => (
          <View
            class="max-w-full flex-row items-center gap-2 rounded-(--radius-inner) bg-well px-3 py-2"
            accessibilityLabel={`Attachment ${file().filename}`}
          >
            <Icon name={iconOf(file().type)} tone="muted" />
            <Text class="shrink truncate text-sm text-foreground">{file().filename}</Text>
            <If when={sizeOf(file().size)}>
              <Text class="text-xs text-muted-foreground tabular-nums">{sizeOf(file().size)}</Text>
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}
