import { context, type JSX, View } from "nsh";
import { Button as NshButton, type ButtonProps as NshButtonProps } from "nsh-ui";
import { Icon, type IconName, type IconTone } from "./Icon";
import { glass, glassFill, type GlassKind, glassProminentFill, liquidGlass } from "./glass";
import { controlSize, dimensions, pointer, type Size, touchSlop } from "./size";
import { Hint } from "./Tooltip";

/**
 * `primary`: the one default commit of a decision area (Save, Sign in). `secondary`: an ordinary visible action.
 * `ghost`: a quiet toolbar or inline action. `outline`: an action that needs an edge with less weight. `danger`: a
 * destructive action outside an alert. `prompt`: an invitation that reads like an empty field ("Capture a thought…")
 * and opens where the writing happens. `glass`: a control floating over content (a toolbar's, a bar's), on Liquid
 * Glass; `glassProminent`: the one commit among floating controls, on glass tinted with the primary color.
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "outline" | "danger" | "prompt" | "glass" | "glassProminent" | "tinted";

/** On the system's glass the material answers the finger: the button adds no wash of its own. */
const bare = "bg-transparent hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent";

/** Each variant as nsh-ui draws it, what the app adds to it, and the tint of its icon. */
const looks: Record<ButtonVariant, { variant: NonNullable<NshButtonProps["variant"]>; class: string; label: string; icon: IconTone }> = {
  primary: { variant: "default", class: "", label: "", icon: "onPrimary" },
  secondary: { variant: "secondary", class: "", label: "", icon: "default" },
  ghost: { variant: "ghost", class: "", label: "", icon: "muted" },
  outline: { variant: "outline", class: "", label: "", icon: "default" },
  danger: { variant: "destructive", class: "", label: "", icon: "destructive" },
  prompt: { variant: "ghost", class: "justify-start", label: "font-normal text-muted-foreground", icon: "muted" },
  glass: { variant: "ghost", class: liquidGlass ? bare : `${glassFill} hover:bg-hover active:bg-pressed`, label: "text-foreground", icon: "default" },
  glassProminent: { variant: "default", class: liquidGlass ? bare : glassProminentFill, label: "", icon: "onPrimary" },
  // A suggestion to take (a date written out): the tag chips' wash and ink, quieter than a commit.
  tinted: { variant: "ghost", class: "bg-primary-wash hover:bg-primary-wash-strong active:bg-primary-wash-strong", label: "text-primary", icon: "primary" },
};

const isGlass = (variant: ButtonVariant) => variant === "glass" || variant === "glassProminent";

/** The material of the glass variants (none for the others). */
function material(variant: ButtonVariant, kind: GlassKind = "regular") {
  if (variant === "glass") return glass(kind, undefined, true);
  if (variant === "glassProminent") return glass(kind, "primary", true);
  return undefined;
}

/** The shape of an icon button: `square` (the app's control radius) or `round`, where the button sits in something
 * round itself (a glass capsule, a pane's rounded corner), so its wash keeps the curve around it. */
export type IconButtonShape = "square" | "round";

/** The shape icon buttons take inside a surface: a glass capsule provides `round`. */
export const IconButtonShapeContext = context<IconButtonShape>("square");

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  /** Glass translucency for `glass` / `glassProminent`: `clear` over rich media/pictures. */
  glassKind?: GlassKind;
  size?: Size;
  /** An icon before the label. */
  icon?: IconName;
  /** Its action is running: a spinner replaces the icon, presses are refused, the size stays. */
  loading?: boolean;
  disabled?: boolean;
  /** Chosen, or what it opens is open. */
  selected?: boolean;
  /** For a menu's trigger: what it opens is shown. */
  expanded?: boolean;
  hasPopup?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  /** Layout only: width, flex, margins, alignment. */
  class?: string;
  onPress?: () => void;
}

/** nsh-ui's button in the app's variants, with an icon of the app's set. */
export function Button(props: ButtonProps) {
  const variant = () => props.variant ?? "secondary";
  const look = () => looks[variant()];
  return (
    <NshButton
      variant={look().variant}
      size={controlSize(props.size)}
      shape={isGlass(variant()) ? "round" : "square"}
      onPress={() => props.onPress?.()}
      loading={props.loading ?? false}
      disabled={props.disabled ?? false}
      selected={props.selected ?? false}
      expanded={props.expanded ?? false}
      hasPopup={props.hasPopup ?? false}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityHint={props.accessibilityHint}
      testID={props.testID}
      style={material(variant(), props.glassKind)}
      class={`${look().class} ${props.selected ? "bg-primary-wash" : ""} ${props.class ?? ""}`}
      labelClass={`shrink truncate ${props.disabled ? "" : props.selected ? "text-primary" : look().label}`}
    >
      <If when={props.icon && !props.loading}>
        <Icon name={props.icon!} size={dimensions(props.size).icon} tone={props.disabled ? "faint" : props.selected ? "primary" : look().icon} />
      </If>
      {props.label}
    </NshButton>
  );
}

export interface IconButtonProps {
  icon: IconName;
  /** What it does, for screen readers and its tooltip. */
  label: string;
  variant?: ButtonVariant;
  /** Glass translucency for `glass` / `glassProminent`: `clear` over rich media/pictures. */
  glassKind?: GlassKind;
  size?: Size;
  tone?: IconTone;
  disabled?: boolean;
  selected?: boolean;
  expanded?: boolean;
  hasPopup?: boolean;
  loading?: boolean;
  /** A shortcut the tooltip shows, as `keymap.label` writes it. */
  shortcut?: string;
  /** No tooltip (its meaning is obvious, or a menu shows it). */
  tooltip?: boolean;
  /** Its outline; by default the surface's (`IconButtonShapeContext`), square elsewhere. */
  shape?: IconButtonShape;
  /** Whether Tab stops at it; `false` for a command the keyboard reaches by its shortcut. */
  focusable?: boolean;
  testID?: string;
  class?: string;
  onPress?: () => void;
}

/** nsh-ui's icon-only button, with a tooltip on the desktops. */
export function IconButton(props: IconButtonProps) {
  // A prominent commit with nothing to commit steps back to plain glass with a faint glyph: never a blue that reads
  // as ready.
  const receded = () => props.variant === "glassProminent" && !!props.disabled && !props.loading;
  const variant = () => (receded() ? "glass" : (props.variant ?? "ghost"));
  const surfaceShape = IconButtonShapeContext();
  return (
    <NshButton
      iconOnly
      variant={looks[variant()].variant}
      size={controlSize(props.size)}
      shape={isGlass(variant()) || (props.shape ?? surfaceShape) === "round" ? "round" : "square"}
      onPress={() => props.onPress?.()}
      loading={props.loading ?? false}
      disabled={props.disabled ?? false}
      selected={props.selected ?? false}
      expanded={props.expanded ?? false}
      hasPopup={props.hasPopup ?? false}
      accessibilityLabel={props.label}
      focusable={props.focusable}
      testID={props.testID}
      hitSlop={touchSlop}
      tooltip={pointer && props.tooltip !== false ? <Hint text={props.label} shortcut={props.shortcut} /> : undefined}
      style={material(variant(), props.glassKind)}
      class={`${looks[variant()].class} ${props.class ?? ""}`}
    >
      <Icon name={props.icon} size={dimensions(props.size).icon} tone={props.disabled ? "faint" : (props.tone ?? (props.selected ? "primary" : looks[variant()].icon))} />
    </NshButton>
  );
}

/** Content that is pressed as a whole (a card, a row, a picture): nsh-ui's ghost button, its press, focus ring and
 * states, around the app's own layout. `class` lays it out and gives it its surface; it has no height, padding or type
 * of its own. */
export function Pressable(props: {
  children?: JSX.Element;
  onPress?: () => void;
  selected?: boolean;
  hasPopup?: boolean;
  accessibilityLabel?: string;
  hitSlop?: number;
  testID?: string;
  style?: NshButtonProps["style"];
  class?: string;
}) {
  return (
    <NshButton
      variant="ghost"
      onPress={() => props.onPress?.()}
      selected={props.selected ?? false}
      hasPopup={props.hasPopup ?? false}
      accessibilityLabel={props.accessibilityLabel}
      hitSlop={props.hitSlop}
      testID={props.testID}
      style={props.style}
      class={`h-auto p-0 font-normal whitespace-normal ${props.class ?? ""}`}
    >
      {props.children}
    </NshButton>
  );
}

/** A row of buttons that belong together (a dialog's footer). */
export function ButtonRow(props: { children: JSX.Element; class?: string }) {
  return <View class={`flex-row items-center justify-end gap-2 ${props.class ?? ""}`}>{props.children}</View>;
}
