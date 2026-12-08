// Pictures: `Thumbnail` (a picture in a memo, pressed to see it whole) and `Lightbox` (one picture over everything).

import { createMotion, Image, type JSX, platform, Text, View } from "nsh";
import { Button as BaseButton, Dialog as BaseDialog } from "nsh/base";
import { IconButton } from "./Button";
import { Skeleton } from "./feedback";
import { Icon } from "./Icon";
import { liquidGlass } from "./glass";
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
  testID?: string;
}) {
  const size = pointer ? "size-28" : "size-24";
  return (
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
        {(src) => <FadingImage src={src()} class="size-full" fit="cover" />}
      </If>
    </BaseButton>
  );
}

function FadingImage(props: { src: string; class: string; fit: "cover" | "contain"; passThrough?: boolean }) {
  const fade = createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: duration.base, easing: "easeOut" } });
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
  testID?: string;
}) {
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
    </BaseDialog>
  );
}
