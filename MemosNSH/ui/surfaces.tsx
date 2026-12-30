// Surfaces and small parts: `Card`, `ListRow`, `SectionHeader`, `Chip`, `Badge`, `Avatar`, `Separator`.

import { type JSX, Text, View } from "nsh";
import type { IOSProps } from "nsh/types";
import { Avatar as NshAvatar, Badge as NshBadge, Card as NshCard, Item, Separator as NshSeparator, Toggle } from "nsh-ui";
import { IconButtonShapeContext, Pressable } from "./Button";
import { Icon, type IconName } from "./Icon";
import { glass, glassFill, type GlassKind, liquidGlass } from "./glass";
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
  /** A phone's inset-grouped list (Settings, Tags): iOS 26's rounder grouped corners, flat and borderless. */
  grouped?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const surface = () =>
    `group ${props.grouped ? "rounded-(--radius-grouped) border-transparent" : props.selected ? "border-primary/65" : ""} ${props.elevated ? "shadow-md shadow-shadow" : ""} ${props.class ?? ""}`;
  if (!props.onPress) {
    return (
      <NshCard
        class={`${surface()} ${props.elevated !== undefined ? "transition duration-240 ease-settle motion-reduce:transition-none" : ""}`}
        style={continuous}
        testID={props.testID}
      >
        {props.children}
      </NshCard>
    );
  }
  // nsh-ui's card is not a control: one pressed as a whole is a button with a card's surface.
  return (
    <Pressable
      onPress={props.onPress}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      style={continuous}
      class={`flex-col items-stretch justify-start rounded-(--radius-card) border border-card-border bg-card hover:bg-card-hover active:scale-98 active:bg-card-hover motion-reduce:active:scale-100 ${surface()}`}
    >
      {props.children}
    </Pressable>
  );
}

const continuous = { borderCurve: "continuous" } as const;

/** A row that opens something or changes a setting: an icon in a fixed slot, a label (and a value), a trailing
 * chevron or accessory. Rows wash on hover and deepen when pressed; they do not scale. */
export function ListRow(props: {
  label: string;
  icon?: IconName;
  /** The icon's tint at rest (muted by default): a tag's Memos Blue. */
  iconTone?: "primary";
  /** In place of the icon: an avatar. */
  leading?: JSX.Element;
  /** A value or count at the trailing edge, muted. */
  detail?: string;
  /** Leads to another page: a chevron at the end. */
  chevron?: boolean;
  /** A second line under the label, muted (a server under a name). */
  subtitle?: string;
  /** The current destination (a sidebar): washed in the primary color. */
  selected?: boolean;
  /** A desktop sidebar's row: 28 points and 13-point text, as macOS source lists. */
  dense?: boolean;
  /** The chosen one of a set of options that is not a destination (a sidebar's Space): its icon and a trailing check
   * in the primary color, no wash, so it never competes with the current destination. */
  checked?: boolean;
  destructive?: boolean;
  /** The label alone, centered (iOS Settings' Sign Out). */
  centered?: boolean;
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
            size={pointer ? (props.dense ? 15 : 16) : 18}
            tone={props.destructive ? "destructive" : props.selected || props.checked ? "primary" : (props.iconTone ?? "muted")}
          />
        </View>
      </If>
      <View class="flex-1 min-w-0">
        <Text
          class={`truncate ${props.centered ? "text-center" : ""} ${pointer ? "text-[13px]" : "text-base"} ${props.subtitle ? "font-medium" : ""} ${
            props.destructive ? "text-destructive" : "text-foreground"
          }`}
        >
          {props.label}
        </Text>
        <If when={props.subtitle}>
          <Text class="truncate text-xs text-muted-foreground">{props.subtitle}</Text>
        </If>
      </View>
      <If when={props.detail}>
        {/* A phone's value reads at the row's size, as iOS lists set it; the desktop's is quieter. */}
        <Text class={`text-muted-foreground tabular-nums ${pointer ? "text-xs" : "text-base"}`}>{props.detail}</Text>
      </If>
      <If when={props.checked}>
        <Icon name="check" size={pointer ? 14 : 16} tone="primary" />
      </If>
      {props.accessory}
      <If when={props.chevron}>
        <Icon name="chevron-right" size={pointer ? 14 : 16} tone="faint" />
      </If>
    </>
  );
  const box = `flex-row items-center gap-2.5 rounded-(--radius) ${pointer ? (props.dense ? "min-h-7 px-2" : "min-h-8 px-2") : "min-h-11 px-3"} ${props.class ?? ""}`;
  if (!props.onPress) return <Item class={`${box} flex-nowrap py-0`}>{content}</Item>;
  return (
    <Pressable
      onPress={props.onPress}
      selected={props.selected || props.checked}
      accessibilityLabel={[props.label, props.subtitle, props.detail].filter(Boolean).join(", ")}
      testID={props.testID}
      // The current destination: a neutral fill with its icon in the accent color (macOS 26's source lists), kept under
      // the pointer so the row just pressed still reads as chosen.
      class={`${box} justify-start active:scale-100 ${props.selected ? "bg-selection hover:bg-selection-hover active:bg-pressed" : "bg-transparent hover:bg-hover active:bg-pressed"}`}
    >
      {content}
    </Pressable>
  );
}

/** A button that opens a menu choosing what a list shows (the sidebar's Space): its mark, its name, and up-and-down
 * chevrons, as macOS's pop-up scope buttons. Pass it as a `Menu`'s trigger. */
export function ScopeButton(props: { label: string; leading: JSX.Element; accessibilityLabel?: string; testID?: string; class?: string }) {
  return (
    <Pressable
      hasPopup
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      testID={props.testID}
      style={continuous}
      // A source list's row that opens a menu: borderless at rest like the rows under it, its chevrons saying it opens;
      // washed under the pointer and while its menu is open.
      class={`flex-row items-center gap-2.5 rounded-(--radius-inner) ${pointer ? "min-h-8 px-2" : "min-h-11 px-3"} justify-start hover:bg-hover active:scale-100 active:bg-pressed aria-expanded:bg-selection ${props.class ?? ""}`}
    >
      <View class={`items-center justify-center ${pointer ? "w-4" : "w-6"}`}>{props.leading}</View>
      <View class="min-w-0 flex-1">
        <Text class={`truncate font-semibold text-foreground ${pointer ? "text-[13px]" : "text-base"}`}>{props.label}</Text>
      </View>
      <Icon name="chevrons-up-down" size={pointer ? 13 : 16} tone="faint" />
    </Pressable>
  );
}

/** A heading over a group of rows or cards, with an optional trailing action. */
export function SectionHeader(props: { title: string; trailing?: JSX.Element; class?: string }) {
  return (
    <View class={`flex-row items-center justify-between gap-2 ${props.class ?? ""}`}>
      {/* macOS 26's sidebar and settings group titles: small, bold, quiet, in sentence case. */}
      <Text role="header" class={`font-semibold text-muted-foreground ${pointer ? "text-xs" : "text-[13px]"}`}>
        {props.title}
      </Text>
      {props.trailing}
    </View>
  );
}

/** A tag, in the primary color on its wash. Pressable when it filters. */
export function Chip(props: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  /** `md`: in larger reading text (the open memo), a step up so it sits on the line. */
  size?: "sm" | "md";
  testID?: string;
}) {
  const md = () => props.size === "md";
  const text = <Text class={`leading-snug font-medium text-primary ${md() ? (pointer ? "text-[13px]" : "text-[14px]") : pointer ? "text-[12px]" : "text-[13px]"}`}>{props.label}</Text>;
  // A slim label that sits in running text without boxing it in: the tight radius of tags, not a pill.
  const box = `flex-row items-center rounded-(--radius-tight) ${md() ? "px-1.5 py-px" : "px-1.5 py-px"}`;
  if (!props.onPress) return <View class={`${box} bg-primary-wash`}>{text}</View>;
  return (
    <Pressable
      onPress={props.onPress}
      selected={props.selected}
      accessibilityLabel={`Tag ${props.label}`}
      testID={props.testID}
      hitSlop={pointer ? undefined : 8}
      class={`${box} ${props.selected ? "bg-primary-wash-strong" : "bg-primary-wash"} hover:bg-primary-wash-strong active:bg-primary-wash-strong`}
    >
      {text}
    </Pressable>
  );
}

/** One of a few scopes, side by side (the phone's Spaces over the timeline, Search's quick filters): a capsule a
 * finger finds. On iOS 26+ Liquid Glass, non-tag pills use interactive Liquid Glass (tinted in primary when chosen);
 * elsewhere a flat fill stands in. Choosing changes fill and color, never size, so the row never reflows. */
export function Pill(props: { label: string; leading?: JSX.Element; selected?: boolean; /** A tag: Memos Blue on its wash, as tags are everywhere. */ tone?: "tag"; onPress: () => void; testID?: string }) {
  const isGlass = () => !pointer && liquidGlass && props.tone !== "tag";
  const pillStyle = () =>
    isGlass()
      ? props.selected
        ? glass("regular", "primary", true)
        : glass("regular", undefined, true)
      : continuous;
  const surface = () => {
    if (isGlass()) return "border-transparent bg-transparent active:bg-transparent";
    if (props.selected) return "border-transparent bg-primary active:bg-primary/90";
    if (props.tone === "tag") return "border-transparent bg-primary-wash active:bg-primary-wash-strong";
    return "border-card-border bg-card active:bg-well";
  };
  return (
    <Toggle
      variant="outline"
      size="xs"
      pressed={props.selected ?? false}
      onChange={() => props.onPress()}
      accessibilityLabel={props.label}
      testID={props.testID}
      hitSlop={6}
      style={pillStyle()}
      class={`gap-1.5 rounded-full px-3.5 ${surface()}`}
      labelClass={props.selected ? "text-primary-foreground" : props.tone === "tag" ? "text-primary" : "text-foreground"}
    >
      {props.leading ?? null}
      {props.label}
    </Toggle>
  );
}

/** A reaction: its emoji and how many left it, the user's own on Memos Blue's wash. Pressable where it toggles (an open
 * memo); a quiet label on a card. Its count changes in place (`tabular-nums`), never its size. */
export function ReactionChip(props: { emoji: string; count: number; mine?: boolean; onPress?: () => void; testID?: string }) {
  const label = () => `${props.emoji} ${props.count}${props.mine ? ", yours" : ""}`;
  const box = () =>
    `flex-row items-center gap-1 rounded-full border ${pointer ? "h-6 px-2" : "h-7 px-2.5"} ${
      props.mine ? "border-primary/35 bg-primary-wash" : "border-card-border bg-well"
    }`;
  const content = (
    <>
      <Text accessibilityElementsHidden class={`leading-none ${pointer ? "text-[13px]" : "text-[15px]"}`}>{props.emoji}</Text>
      <Text class={`tabular-nums font-medium ${pointer ? "text-xs" : "text-[13px]"} ${props.mine ? "text-primary" : "text-muted-foreground"}`}>{String(props.count)}</Text>
    </>
  );
  if (!props.onPress)
    return (
      <View accessibilityLabel={label()} class={box()}>
        {content}
      </View>
    );
  return (
    <Toggle
      variant="outline"
      pressed={props.mine ?? false}
      onChange={() => props.onPress?.()}
      accessibilityLabel={label()}
      testID={props.testID}
      hitSlop={pointer ? 0 : 6}
      class={`${box()} hover:bg-hover`}
    >
      {content}
    </Toggle>
  );
}

/** One emoji choice inside a reaction picker: a round target that washes on hover and press, highlighted on Memos
 * Blue's wash when the user has already left it. */
export function ReactionOption(props: { emoji: string; mine?: boolean; onPress: () => void; testID?: string }) {
  return (
    <Toggle
      size="md"
      pressed={props.mine ?? false}
      onChange={() => props.onPress()}
      accessibilityLabel={`${props.emoji}${props.mine ? ", yours" : ""}`}
      testID={props.testID}
      class={`min-w-0 rounded-full p-0 ${pointer ? "size-8" : "size-10"} ${props.mine ? "border border-primary/35 bg-primary-wash" : ""}`}
    >
      <Text accessibilityElementsHidden class={`leading-none ${pointer ? "text-[18px]" : "text-[22px]"}`}>
        {props.emoji}
      </Text>
    </Toggle>
  );
}

/** A short state beside a title (Pinned, Archived): neutral unless it means something. */
export function Badge(props: { label: string; icon?: IconName; tone?: "neutral" | "primary" }) {
  const primary = () => props.tone === "primary";
  return (
    <NshBadge variant="secondary" class={primary() ? "bg-primary-wash text-primary" : "bg-well text-muted-foreground"} labelClass="font-normal">
      <If when={props.icon}>
        <Icon name={props.icon!} size={12} tone={primary() ? "primary" : "muted"} />
      </If>
      {props.label}
    </NshBadge>
  );
}

/** One letter for a single name, the first two words' for more. */
function initials(name: string): string {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = (w: string) => Array.from(w)[0] ?? "";
  return (words.length === 1 ? first(words[0]) : first(words[0]) + first(words[1])).toUpperCase();
}

/** A person: their picture, or their initials on the primary wash (the theme's `avatar-fallback`). */
export function Avatar(props: { name: string; src?: string | null; size?: "xs" | "sm" | "md" | "lg" }) {
  return (
    <NshAvatar
      name={props.name}
      src={props.src ?? undefined}
      size={props.size ?? "md"}
      // A single name gives one letter, as Contacts draws it ("mira" is "M", not "MI"); two words give two.
      fallback={<Text class="font-semibold">{initials(props.name)}</Text>}
    />
  );
}

/** A hairline between regions; the region's owner draws it once. */
export function Separator(props: { vertical?: boolean; /** Between rows inside a card: quieter than the card's own edge. */ quiet?: boolean; class?: string }) {
  return <NshSeparator orientation={props.vertical ? "vertical" : "horizontal"} class={`${props.quiet ? "bg-card-border" : ""} ${props.class ?? ""}`} />;
}

/** Glass for what you do: a floating bar of controls over content (the phone's capture bar, a toolbar's group of
 * buttons). Apple's Liquid Glass on iOS and macOS 26, a blurred translucent card elsewhere. Its controls are plain
 * (`ghost`, `prompt`, a `primary` commit): never glass on glass, never glass on content. `capsule` hugs a row of
 * icon buttons (a toolbar group); `panel` is a bar with room for a field. */
export function GlassBar(props: {
  children: JSX.Element;
  shape?: "panel" | "capsule" | "pill";
  /** `clear` over rich media (the lightbox); `regular` elsewhere. */
  kind?: GlassKind;
  /** Interactive glass for bars that act as a single pressable control (Search trigger). */
  interactive?: boolean;
  ios?: IOSProps;
  class?: string;
  testID?: string;
}) {
  // A capsule's round buttons sit concentric with its ends: one even 2-point inset, and the same gap between them. A
  // pill is a single line (a field and its round button) whose ends are round too, the button concentric at 4 points.
  const shape = () =>
    props.shape === "capsule" ? "rounded-full p-0.5 gap-0.5" : props.shape === "pill" ? "rounded-full p-1 gap-1" : "rounded-(--radius-panel) p-1 gap-1";
  return (
    <View
      class={`flex-row items-center ${shape()} ${glassFill} ${props.class ?? ""}`}
      style={[{ borderCurve: "continuous" }, glass(props.kind ?? "regular", undefined, props.interactive)]}
      ios={props.ios}
      testID={props.testID}
    >
      {/* A capsule is round: so are the buttons in it, concentric with its ends. */}
      <IconButtonShapeContext.Provider value={props.shape === "capsule" || props.shape === "pill" ? "round" : "square"}>{props.children}</IconButtonShapeContext.Provider>
    </View>
  );
}

/**
 * The soft scroll edge under a floating toolbar (macOS 26): no bar, no rule. The page's own paper rises behind the
 * toolbar's words and glass and fades out over `fade` points below it, so what scrolls under them dissolves into
 * the page instead of being cut at a line, and the title never competes with the text beneath it. Paper on paper, it
 * shows as no shape of its own; it appears once something is under it (`visible`).
 *
 * A fade rather than a blur: NSH draws a masked backdrop blur on macOS with almost no strength, and an unmasked one
 * is the system material, whose foot is a hard edge again.
 */
export function ScrollEdge(props: {
  /** The toolbar's height: the paper is solid over most of it. */
  height: number;
  /** How far past the toolbar the fade runs out. */
  fade?: number;
  visible: boolean;
  class?: string;
}) {
  const fade = () => props.fade ?? 24;
  // Solid under the title's row, nearly so at the toolbar's foot, then easing out to nothing.
  const mask = () =>
    `linear-gradient(to bottom, rgb(0 0 0 / 1) 0px, rgb(0 0 0 / 1) ${Math.round(props.height * 0.7)}px, rgb(0 0 0 / 0.85) ${props.height}px, rgb(0 0 0 / 0.3) ${props.height + Math.round(fade() * 0.55)}px, rgb(0 0 0 / 0) ${props.height + fade()}px)`;
  return (
    <View
      accessibilityElementsHidden
      class={`absolute top-0 right-0 left-0 bg-background transition-opacity duration-180 ease-settle motion-reduce:transition-none ${
        props.visible ? "opacity-100" : "opacity-0"
      } ${props.class ?? ""}`}
      style={{ height: props.height + fade(), pointerEvents: "none", maskImage: mask() }}
    />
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
