// Files and pictures: `Thumbnail` (a picture in a memo, pressed to see it whole), `FileChip` (a file by name, kind and
// size), `Lightbox` (one picture over everything), `LinkCard` (a web page's preview). In the composer, thumbnails and chips show their upload and take a
// remove button.

import { createMotion, effect, Image, type JSX, keymap, platform, signal, Text, untracked, View, WebView } from "nsh";
import { Button as BaseButton, Dialog as BaseDialog } from "nsh/base";
import { IconButton } from "./Button";
import { Skeleton, Spinner } from "./feedback";
import { Icon, type IconName } from "./Icon";
import { liquidGlass } from "./glass";
import { Card, GlassBar } from "./surfaces";
import { duration, transition } from "./motion";
import { pointer } from "./size";

/** A picture as a square tile: a pulse while it loads, a picture glyph if it cannot, the picture fading in once it
 * arrives. Pressing it shows the picture whole. */
export function Thumbnail(props: {
  /** Its object or network URL, null while it loads. */
  src: string | null;
  failed?: boolean;
  /** What the picture is, for screen readers (its file name). */
  label: string;
  onPress: () => void;
  /** The composer's smaller tile. */
  size?: "md" | "sm";
  /** Uploading: dimmed under a spinner. */
  busy?: boolean;
  /** A remove button on its corner (the composer). */
  onRemove?: () => void;
  testID?: string;
}) {
  const size = props.size === "sm" ? (pointer ? "size-16" : "size-18") : pointer ? "size-28" : "size-24";
  const tile = (
    <BaseButton
      onPress={props.onPress}
      accessibilityLabel={props.label}
      testID={props.testID}
      class={`${size} overflow-hidden rounded-(--radius-inner) border border-border bg-well ${transition.press} hover:opacity-90 active:scale-97 motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
    >
      <If
        when={props.src}
        else={
          <If when={props.failed} else={<Skeleton class="size-full rounded-none" />}>
            <View class="size-full items-center justify-center">
              <Icon name="file-image" tone="faint" size={pointer ? 20 : 24} />
            </View>
          </If>
        }
      >
        {(src) => <FadingImage src={src()} class={`size-full ${props.busy ? "opacity-50" : ""}`} fit="cover" />}
      </If>
      <If when={props.busy}>
        <View class="absolute inset-0 items-center justify-center" style={{ pointerEvents: "none" }}>
          <Spinner label={`Uploading ${props.label}`} />
        </View>
      </If>
    </BaseButton>
  );
  if (!props.onRemove) return tile;
  return (
    <View>
      {tile}
      <RemoveButton label={`Remove ${props.label}`} onPress={props.onRemove} />
    </View>
  );
}

/** ← and → step through the pictures while the lightbox shows. */
function StepKeys(props: { onStep: (by: -1 | 1) => void }) {
  keymap.bind({ left: () => props.onStep(-1), right: () => props.onStep(1) }, { when: "notEditing" });
  return null;
}

/** The small round × on a tile's or a chip's corner. */
function RemoveButton(props: { label: string; onPress: () => void }) {
  return (
    <BaseButton
      onPress={props.onPress}
      accessibilityLabel={props.label}
      hitSlop={pointer ? 4 : 10}
      class={`absolute -top-1.5 -right-1.5 size-5 items-center justify-center rounded-full border border-card bg-foreground ${transition.press} active:scale-90 motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <Icon name="x" size={12} tone="inverseInk" />
    </BaseButton>
  );
}

/** A file by its kind's icon, name and size. In the composer: a spinner while it uploads, the destructive tone if it
 * failed, a remove button. */
export function FileChip(props: {
  name: string;
  /** Its media type, for the icon. */
  type: string;
  /** "2 MB", or nothing. */
  size?: string;
  busy?: boolean;
  failed?: boolean;
  onRemove?: () => void;
  /** Opens it (a viewer, or the Downloads folder). */
  onPress?: () => void;
  testID?: string;
}) {
  const label = () => `Attachment ${props.name}${props.size ? `, ${props.size}` : ""}${props.failed ? ", failed to upload" : ""}`;
  const box = () => `max-w-full flex-row items-center gap-2 rounded-(--radius-inner) px-3 py-2 ${props.failed ? "bg-destructive-wash" : "bg-well"}`;
  const content = () => (
    <>
      <If when={props.busy} else={<Icon name={props.failed ? "circle-alert" : fileIcon(props.type)} tone={props.failed ? "destructive" : "muted"} />}>
        <Spinner label={`Uploading ${props.name}`} />
      </If>
      <Text class="shrink truncate text-sm text-foreground">{props.name}</Text>
      <If when={props.size}>
        <Text class="text-xs text-muted-foreground tabular-nums">{props.size}</Text>
      </If>
      <If when={props.onRemove}>
        <BaseButton
          onPress={() => props.onRemove?.()}
          accessibilityLabel={`Remove ${props.name}`}
          hitSlop={pointer ? 4 : 10}
          class={`-mr-1 size-5 items-center justify-center rounded-full hover:bg-hover active:bg-pressed ${transition.wash} focus-visible:outline-2 focus-visible:outline-ring`}
        >
          <Icon name="x" size={12} tone="muted" />
        </BaseButton>
      </If>
    </>
  );
  if (!props.onPress) {
    return (
      <View class={box()} accessibilityLabel={label()} testID={props.testID}>
        {content()}
      </View>
    );
  }
  return (
    <BaseButton
      onPress={props.onPress}
      accessibilityLabel={label()}
      testID={props.testID}
      class={`${box()} ${transition.press} hover:bg-well-hover active:scale-97 motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
    >
      {content()}
    </BaseButton>
  );
}

/** A place in the composer: a pin and its name, with a spinner while the device finds it and a remove button, in a
 * file chip's well so it sits among the files. */
export function PlaceChip(props: { name: string; busy?: boolean; onRemove?: () => void; testID?: string }) {
  return (
    <View
      class="max-w-full flex-row items-center gap-2 rounded-(--radius-inner) bg-well px-3 py-2"
      accessibilityLabel={props.busy ? "Finding where you are" : `Location, ${props.name}`}
      testID={props.testID}
    >
      <If when={props.busy} else={<Icon name="map-pin" tone="muted" />}>
        <Spinner label="Finding where you are" />
      </If>
      <Text class="shrink truncate text-sm text-foreground">{props.name}</Text>
      <If when={props.onRemove}>
        <BaseButton
          onPress={() => props.onRemove?.()}
          accessibilityLabel="Remove the location"
          hitSlop={pointer ? 4 : 10}
          class={`-mr-1 size-5 items-center justify-center rounded-full hover:bg-hover active:bg-pressed ${transition.wash} focus-visible:outline-2 focus-visible:outline-ring`}
        >
          <Icon name="x" size={12} tone="muted" />
        </BaseButton>
      </If>
    </View>
  );
}

/** Where a memo was written, under it: a small pin and the place, in the metadata's tone. */
export function PlaceLabel(props: { name: string; testID?: string }) {
  return (
    <View class="flex-row items-center gap-1.5 self-start" accessibilityLabel={`Location, ${props.name}`} testID={props.testID}>
      <Icon name="map-pin" size={pointer ? 12 : 14} tone="muted" />
      <Text class={`shrink truncate text-muted-foreground ${pointer ? "text-xs" : "text-sm"}`}>{props.name}</Text>
    </View>
  );
}

/** A file kind's icon. */
export function fileIcon(type: string): IconName {
  if (type.startsWith("image/")) return "file-image";
  if (type.startsWith("audio/")) return "file-audio-2";
  if (type.startsWith("text/") || type.includes("pdf") || type.includes("document")) return "file-text";
  return "file";
}

/** A size in bytes as people read it: "820 B", "14 KB", "2.4 MB". */
export function fileSize(size: string | number | undefined): string {
  const bytes = Number(size ?? 0);
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A picture that fades in as it arrives, and again (with a slight settle from 0.985) each time its `src` changes, as
 * the lightbox steps to the next picture. */
function FadingImage(props: { src: string; class: string; fit: "cover" | "contain"; passThrough?: boolean }) {
  const fade = createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: duration.base, easing: "easeOut" } });
  let shown: string | undefined;
  effect(() => {
    const src = props.src;
    if (shown !== undefined && src !== shown) {
      untracked(() => void fade.play({ keyframes: { opacity: [0, 1], scale: [0.985, 1] }, duration: duration.fast, easing: "easeOut" }));
    }
    shown = src;
  });
  return (
    <View class={props.class} style={[fade.style, props.passThrough ? { pointerEvents: "none" } : {}]}>
      <Image src={props.src} class="size-full" style={{ objectFit: props.fit }} accessibilityElementsHidden />
    </View>
  );
}

/** One picture over everything, as large as fits, on a dark ground; its name and a close button above it. Escape,
 * the close button or (on the desktops) a click on the ground around the picture close it. */
export function Lightbox(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Its URL, null while it loads. */
  src: string | null;
  failed?: boolean;
  /** Actions beside the close button. */
  actions?: JSX.Element;
  /** Where this picture is among the memo's, when it has several: arrows (and ← → on the desktops) step through. */
  position?: { index: number; count: number };
  onStep?: (by: -1 | 1) => void;
  testID?: string;
}) {
  const many = () => (props.position?.count ?? 0) > 1;
  return (
    <BaseDialog
      open={props.open}
      onOpenChange={(e) => props.onOpenChange(e.open)}
      accessibilityLabel={props.title}
      animation="fade"
      presentation="fullScreen"
      statusBar={{ foreground: "light", animated: true }}
      backdropClass={platform.desktop ? "bg-lightbox" : undefined}
      class={`size-full gap-3 ${platform.desktop ? "px-6 pt-14 pb-6" : "bg-lightbox-solid px-2 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"}`}
      // On the desktops a click on the ground goes through to the backdrop, which closes the lightbox.
      style={platform.desktop ? { pointerEvents: "box-none" } : undefined}
      testID={props.testID}
      backdropTestID={props.testID ? `${props.testID}-backdrop` : undefined}
    >
      <View class="flex-row items-center gap-2 px-2" style={{ pointerEvents: "box-none" }}>
        <Text class="flex-1 truncate text-sm font-medium text-lightbox-foreground">{props.title}</Text>
        {props.actions}
        <IconButton
          icon="x"
          label="Close"
          shortcut="Esc"
          variant="glass"
          glassKind="clear"
          shape="round"
          // Glass over the dark ground takes light content; the fallback card keeps the ink.
          tone={liquidGlass ? "inverse" : "default"}
          onPress={() => props.onOpenChange(false)}
          testID="lightbox-close"
        />
      </View>
      <View class="flex-1 items-center justify-center" style={{ pointerEvents: "box-none" }}>
        <If
          when={props.src}
          else={
            <If when={props.failed} else={<Skeleton class="size-40 rounded-(--radius-inner) opacity-40" />}>
              <View class="items-center gap-2">
                <Icon name="file-image" tone="inverse" size={32} />
                <Text class="text-sm text-lightbox-foreground">This picture didn’t load.</Text>
              </View>
            </If>
          }
        >
          {(src) => <FadingImage src={src()} class="size-full" fit="contain" passThrough />}
        </If>
      </View>
      <If when={many() && props.open}>
        <StepKeys onStep={(by) => props.onStep?.(by)} />
        <View class="items-center" style={{ pointerEvents: "box-none" }}>
          <GlassBar shape="capsule" kind="clear">
            <IconButton
              icon="chevron-left"
              label="Previous picture"
              shortcut="←"
              variant="ghost"
              tone={liquidGlass ? "inverse" : "default"}
              disabled={props.position!.index === 0}
              onPress={() => props.onStep?.(-1)}
              testID="lightbox-previous"
            />
            <Text class={`px-1 text-sm tabular-nums ${liquidGlass ? "text-lightbox-foreground" : "text-foreground"}`}>
              {`${props.position!.index + 1} of ${props.position!.count}`}
            </Text>
            <IconButton
              icon="chevron-right"
              label="Next picture"
              shortcut="→"
              variant="ghost"
              tone={liquidGlass ? "inverse" : "default"}
              disabled={props.position!.index === props.position!.count - 1}
              onPress={() => props.onStep?.(1)}
              testID="lightbox-next"
            />
          </GlassBar>
        </View>
      </If>
    </BaseDialog>
  );
}

/** A file the system's web engine shows (a PDF, text, a page, audio; Office documents on iOS) in a sheet of paper over
 * the app, loaded with `headers` (the session's token); its name, `actions` and a close button above it. */
export function DocumentViewer(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Its URL, and the headers it loads with. */
  src: string | null;
  headers?: Record<string, string>;
  actions?: JSX.Element;
  testID?: string;
}) {
  const failed = signal<string | null>(null);
  // A failure belongs to one document: opening another (or this one again) starts clean.
  effect(() => {
    void props.src;
    void props.open;
    untracked(() => failed.set(null));
  });
  return (
    <BaseDialog
      open={props.open}
      onOpenChange={(e) => props.onOpenChange(e.open)}
      accessibilityLabel={props.title}
      animation={platform.desktop ? "fade" : "slide"}
      presentation="pageSheet"
      grabber
      backdropClass={platform.desktop ? "bg-scrim" : undefined}
      class={
        platform.desktop
          ? "m-auto h-[88%] w-[92%] max-w-240 overflow-hidden rounded-(--radius-card) border border-border bg-background shadow-xl shadow-shadow"
          : "size-full bg-background"
      }
      testID={props.testID}
    >
      <If
        when={pointer}
        else={
          <View class="min-h-11 flex-row items-center gap-2 px-4 pt-5 pb-3">
            <View class="w-12 items-start">
              <IconButton icon="x" label="Close" variant="glass" shape="round" onPress={() => props.onOpenChange(false)} testID="document-close" />
            </View>
            <Text role="header" class="flex-1 truncate text-center text-[17px] font-semibold text-foreground">{props.title}</Text>
            <View class="w-12 items-end">{props.actions}</View>
          </View>
        }
      >
        <View class="flex-row items-center gap-2 border-b border-border px-4 py-2">
          <Text class="flex-1 truncate text-sm font-semibold text-foreground">{props.title}</Text>
          {props.actions}
          <IconButton icon="x" label="Close" shortcut="Esc" variant="ghost" onPress={() => props.onOpenChange(false)} testID="document-close" />
        </View>
      </If>
      <If when={props.src && props.open}>
        <If
          when={!failed()}
          else={
            <View class="flex-1 items-center justify-center gap-2 p-6">
              <Icon name="circle-alert" tone="muted" size={24} />
              <Text class="text-center text-sm text-muted-foreground">{failed()}</Text>
            </View>
          }
        >
          <WebView
            ref={(view) => void view.load({ src: props.src!, headers: props.headers })}
            onError={(e) => failed.set(e.message || "This file didn’t open.")}
            zoomable
            class="flex-1 bg-background"
            testID={props.testID ? `${props.testID}-page` : undefined}
          />
        </If>
      </If>
    </BaseDialog>
  );
}

/** A web page's preview: the site's picture on a tile (its first letter while the picture loads, or when there is
 * none or it fails), the page's title in two lines at most, the site's host, and an arrow saying it leaves the app.
 * The whole card is pressed. */
export function LinkCard(props: {
  title: string;
  /** The site's host, shown under the title (`github.com`). */
  host: string;
  /** The page's picture, an absolute URL. */
  image?: string;
  onPress: () => void;
  testID?: string;
  class?: string;
}) {
  const failed = signal(false);
  const letter = () => (props.host.replace(/^www\./, "").charAt(0) || "·").toUpperCase();
  return (
    <Card onPress={props.onPress} accessibilityLabel={`Link preview: ${props.title}, ${props.host}`} testID={props.testID} class={`flex-row items-center gap-3 ${pointer ? "p-3" : "p-3.5"} ${props.class ?? ""}`}>
      <View class={`${pointer ? "size-10" : "size-11"} items-center justify-center overflow-hidden rounded-(--radius-inner) bg-well`} accessibilityElementsHidden>
        <Text class="font-serif text-lg font-semibold text-muted-foreground">{letter()}</Text>
        <If when={props.image && !failed()}>
          <Image
            src={props.image!}
            class="absolute inset-0 size-full"
            style={{ objectFit: "cover" }}
            fadeDuration={duration.base}
            onError={() => failed.set(true)}
            accessibilityElementsHidden
          />
        </If>
      </View>
      <View class="flex-1 gap-0.5">
        <Text class={`line-clamp-2 font-semibold text-foreground ${pointer ? "text-[13px] leading-snug" : "text-[15px] leading-snug"}`}>{props.title}</Text>
        <Text class={`truncate text-muted-foreground ${pointer ? "text-xs" : "text-[13px]"}`}>{props.host}</Text>
      </View>
      <Icon name="arrow-up-right" size={pointer ? 15 : 17} tone="muted" />
    </Card>
  );
}
