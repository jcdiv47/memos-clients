// Surfaces and small parts: `Card`, `ListRow`, `SectionHeader`, `Chip`, `Badge`, `Avatar`, `Separator`.

import { type JSX, Text, View } from "nsh";
import { Avatar as BaseAvatar, Button as BaseButton } from "nsh/base";
import { IconButtonShapeContext } from "./Button";
import { Icon, type IconName } from "./Icon";
import { glass, glassFill } from "./glass";
import { transition } from "./motion";
import { pointer } from "./size";

/** Paper for what someone wrote: a card with a hairline edge and continuous corners. With `onPress` it is a press
 * target that settles to 0.98 and washes on hover; `selected` gives it the primary edge; `elevated` (an open or
 * focused card) lifts it off the page with a soft shadow, its edge and shadow easing in. */
export function Card(props: {
  children: JSX.Element;
  onPress?: () => void;
  selected?: boolean;
  /** Lifted off the page: an open or focused card. */
  elevated?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const surface = () =>
    `rounded-(--radius-card) border bg-card ${props.selected ? "border-primary/65" : "border-border"} ${props.elevated ? "shadow-md shadow-shadow" : ""} ${props.class ?? ""}`;
  if (!props.onPress) {
    return (
      <View
        class={`${surface()} ${props.elevated !== undefined ? "transition duration-240 ease-settle motion-reduce:transition-none" : ""}`}
        style={continuous}
        testID={props.testID}
      >
        {props.children}
      </View>
    );
  }
  return (
    <BaseButton
      onPress={props.onPress}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      style={continuous}
      class={`${surface()} ${transition.press} hover:border-faint/60 active:scale-98 motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
    >
      {props.children}
    </BaseButton>
  );
}

const continuous = { borderCurve: "continuous" } as const;

/** A row that opens something or changes a setting: an icon in a fixed slot, a label (and a value), a trailing
 * chevron or accessory. Rows wash on hover and deepen when pressed; they do not scale. */
export function ListRow(props: {
  label: string;
  icon?: IconName;
  /** In place of the icon: an avatar. */
  leading?: JSX.Element;
  /** A value or count at the trailing edge, muted. */
  detail?: string;
  /** Leads to another page: a chevron at the end. */
  chevron?: boolean;
  /** The current destination (a sidebar). */
  selected?: boolean;
  destructive?: boolean;
  accessory?: JSX.Element;
  onPress?: () => void;
  testID?: string;
  class?: string;
}) {
  const content = (
    <>
      {props.leading}
      <If when={props.icon && !props.leading}>
        <View class={`items-center justify-center ${pointer ? "w-4" : "w-6"}`}>
          <Icon
            name={props.icon!}
            size={pointer ? 16 : 20}
            tone={props.destructive ? "destructive" : props.selected ? "primary" : "muted"}
          />
        </View>
      </If>
      <Text
        class={`flex-1 truncate ${pointer ? "text-sm" : "text-base"} ${
          props.destructive ? "text-destructive" : "text-foreground"
        }`}
      >
        {props.label}
      </Text>
      <If when={props.detail}>
        <Text class="text-xs text-muted-foreground tabular-nums">{props.detail}</Text>
      </If>
      {props.accessory}
      <If when={props.chevron}>
        <Icon name="chevron-right" size={pointer ? 14 : 16} tone="faint" />
      </If>
    </>
  );
  const box = `flex-row items-center gap-2.5 rounded-(--radius) ${pointer ? "min-h-8 px-2" : "min-h-11 px-3"} ${props.class ?? ""}`;
  if (!props.onPress) return <View class={box}>{content}</View>;
  return (
    <BaseButton
      onPress={props.onPress}
      selected={props.selected}
      accessibilityLabel={props.detail ? `${props.label}, ${props.detail}` : props.label}
      testID={props.testID}
      class={`${box} ${transition.wash} hover:bg-hover active:bg-pressed selected:bg-primary-wash focus-visible:outline-2 focus-visible:outline-ring`}
    >
      {content}
    </BaseButton>
  );
}

/** A heading over a group of rows or cards, with an optional trailing action. */
export function SectionHeader(props: { title: string; trailing?: JSX.Element; class?: string }) {
  return (
    <View class={`flex-row items-center justify-between gap-2 ${props.class ?? ""}`}>
      <Text role="header" class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {props.title}
      </Text>
      {props.trailing}
    </View>
  );
}

/** A tag, in the primary color on its wash. Pressable when it filters. */
export function Chip(props: { label: string; selected?: boolean; onPress?: () => void; testID?: string }) {
  const text = <Text class="text-xs font-medium text-primary">{props.label}</Text>;
  const box = "flex-row items-center rounded-(--radius-tight) px-1.5 py-0.5";
  if (!props.onPress) return <View class={`${box} bg-primary-wash`}>{text}</View>;
  return (
    <BaseButton
      onPress={props.onPress}
      selected={props.selected}
      accessibilityLabel={`Tag ${props.label}`}
      testID={props.testID}
      hitSlop={pointer ? undefined : 8}
      class={`${box} bg-primary-wash ${transition.press} hover:bg-primary-wash-strong active:scale-95 motion-reduce:active:scale-100 selected:bg-primary-wash-strong focus-visible:outline-2 focus-visible:outline-ring`}
    >
      {text}
    </BaseButton>
  );
}

/** A short state beside a title (Pinned, Archived): neutral unless it means something. */
export function Badge(props: { label: string; icon?: IconName; tone?: "neutral" | "primary" }) {
  const primary = () => props.tone === "primary";
  return (
    <View class={`flex-row items-center gap-1 rounded-(--radius-tight) px-1.5 py-0.5 ${primary() ? "bg-primary-wash" : "bg-well"}`}>
      <If when={props.icon}>
        <Icon name={props.icon!} size={12} tone={primary() ? "primary" : "muted"} />
      </If>
      <Text class={`text-xs ${primary() ? "text-primary" : "text-muted-foreground"}`}>{props.label}</Text>
    </View>
  );
}

/** A person: their picture, or their initials on the primary wash. */
export function Avatar(props: { name: string; src?: string | null; size?: "sm" | "md" | "lg" }) {
  const size = () => ({ sm: "size-6", md: "size-8", lg: "size-12" })[props.size ?? "md"];
  const text = () => ({ sm: "text-xs", md: "text-xs", lg: "text-base" })[props.size ?? "md"];
  return (
    <BaseAvatar
      name={props.name}
      src={props.src ?? null}
      class={`overflow-hidden rounded-full ${size()}`}
      imageClass="size-full transition-opacity duration-240 ease-move motion-reduce:transition-none"
      fallbackClass={`items-center justify-center bg-primary-wash ${text()} font-semibold text-primary`}
    />
  );
}

/** A hairline between regions; the region's owner draws it once. */
export function Separator(props: { vertical?: boolean; class?: string }) {
  return <View accessibilityElementsHidden class={`${props.vertical ? "w-px self-stretch" : "h-px"} bg-border ${props.class ?? ""}`} />;
}

/** Glass for what you do: a floating bar of controls over content (the phone's capture bar, a toolbar's group of
 * buttons). Apple's Liquid Glass on iOS and macOS 26, a blurred translucent card elsewhere. Its controls are plain
 * (`ghost`, `prompt`, a `primary` commit): never glass on glass, never glass on content. `capsule` hugs a row of
 * icon buttons (a toolbar group); `panel` is a bar with room for a field. */
export function GlassBar(props: { children: JSX.Element; shape?: "panel" | "capsule"; class?: string; testID?: string }) {
  // A capsule's round buttons sit concentric with its ends: one even 2-point inset, and the same gap between them.
  const shape = () => (props.shape === "capsule" ? "rounded-full p-0.5 gap-0.5" : "rounded-(--radius-panel) p-1 gap-1");
  return (
    <View
      class={`flex-row items-center ${shape()} ${glassFill} ${props.class ?? ""}`}
      style={[{ borderCurve: "continuous" }, glass()]}
      testID={props.testID}
    >
      {/* A capsule is round: so are the buttons in it, concentric with its ends. */}
      <IconButtonShapeContext.Provider value={props.shape === "capsule" ? "round" : "square"}>{props.children}</IconButtonShapeContext.Provider>
    </View>
  );
}

/** A floating panel of glass (the desktop's sidebar): its rows sit on the material. */
export function GlassPanel(props: { children: JSX.Element; class?: string; accessibilityLabel?: string }) {
  return (
    <View
      class={`rounded-(--radius-panel) ${glassFill} ${props.class ?? ""}`}
      style={[{ borderCurve: "continuous" }, glass()]}
      accessibilityLabel={props.accessibilityLabel}
    >
      {props.children}
    </View>
  );
}
