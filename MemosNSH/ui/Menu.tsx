// Menus, nsh-ui's: `Menu` (a trigger's drop-down) and `ContextMenu` (the object under the pointer), one kind of row in
// both. Phones show them as sheets; where iOS has a menu of its own (`UIMenu`), `SystemMenu`, `TitleMenu` and
// `ContextMenu`'s `items` open that one, through `nsh/base`.

import { type JSX, signal, Text, View, type ViewRef } from "nsh";
import { ContextMenu as SystemContextMenu, MenuButton as BaseMenuButton, type MenuButtonItem } from "nsh/base";
import {
  ContextMenu as NshContextMenu,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  Popover as NshPopover,
} from "nsh-ui";
import { Icon, type IconName } from "./Icon";
import { haptics } from "./haptics";
import { dimensions, pointer } from "./size";

/** The side of its trigger a popup opens on. */
export type PopupPlacement = "top" | "bottom" | "left" | "right";

/** A drop-down of commands under its trigger (an `IconButton` or `Button` with `hasPopup`). */
export function Menu(props: {
  trigger: JSX.Element;
  children: JSX.Element;
  placement?: PopupPlacement;
  align?: "start" | "center" | "end";
  /** Layout only: the popup's width (a menu as wide as its trigger, the sidebar's Space switcher). */
  popupWidth?: string;
  /** Layout only: the box around the trigger (`w-full` for one as wide as its column). */
  class?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <DropdownMenu
      trigger={props.trigger}
      placement={props.placement}
      align={props.align ?? "end"}
      class={props.class}
      contentClass={props.popupWidth}
      onOpenChange={({ open }) => props.onOpenChange?.(open)}
    >
      {props.children}
    </DropdownMenu>
  );
}

/** Content anchored to a trigger: a compact floating surface over the page, flipping to the other side when only that
 * one has room. `trigger` draws the button, given what its press does where that isn't the popover's own to hear. */
export function Popover(props: {
  trigger: (toggle?: () => void) => JSX.Element;
  children: JSX.Element;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  placement?: PopupPlacement;
  align?: "start" | "center" | "end";
  /** Extra classes for the floating box (padding, corner radius). */
  popupClass?: string;
}) {
  const anchor = signal<ViewRef | null>(null);
  // A press on an open popover's button is a press outside first, which closes it: the button's own must not reopen it.
  let closedAt = 0;
  const change = (open: boolean) => {
    if (!open) closedAt = Date.now();
    props.onOpenChange(open);
  };
  const popover = (trigger?: JSX.Element) => (
    <NshPopover
      open={props.open}
      onOpenChange={({ open }) => change(open)}
      trigger={trigger}
      anchor={trigger ? undefined : anchor()}
      placement={props.placement ?? "bottom"}
      align={props.align ?? "start"}
      class={`w-auto ${props.popupClass ?? ""}`}
    >
      {props.children}
    </NshPopover>
  );
  if (pointer) return popover(props.trigger());
  // Phones: beside the popover rather than in its slot, whose box iOS reads out in the button's place, without a name.
  return (
    <>
      <View ref={(view) => anchor.set(view)}>
        {props.trigger(() => {
          if (!props.open && Date.now() - closedAt < 300) return;
          change(!props.open);
        })}
      </View>
      {popover()}
    </>
  );
}

/** Commands for the object under the pointer (a right click) or a held finger. With `items`, phones show the
 * system's own menu instead (iOS: the object lifts over the blurred screen, the menu in Liquid Glass), reporting the
 * chosen item's id to `onSelect`; the children stay the menu of the desktops. */
export function ContextMenu(props: {
  trigger: JSX.Element;
  children: JSX.Element;
  disabled?: boolean;
  items?: MenuButtonItem[];
  onSelect?: (id: string) => void;
}) {
  if (!pointer && props.items) {
    return (
      <SystemContextMenu
        trigger={props.trigger}
        disabled={props.disabled}
        items={props.items}
        onSelect={(e: { id?: string }) => {
          if (e.id) props.onSelect?.(e.id);
        }}
      >
        {props.children}
      </SystemContextMenu>
    );
  }
  return (
    <NshContextMenu trigger={props.trigger} disabled={props.disabled ?? false}>
      {props.children}
    </NshContextMenu>
  );
}

/** One command of a menu: its icon in a fixed slot, its label, and its shortcut at the end. */
export function MenuItem(props: {
  label: string;
  icon?: IconName;
  shortcut?: string;
  destructive?: boolean;
  disabled?: boolean;
  checked?: boolean;
  /** In the icon's slot, in place of an icon (a Space's emoji). The check of a `checked` item then goes to the end,
   * as a `Select`'s does, so the labels stay in one column. */
  leading?: JSX.Element;
  onSelect: () => void;
  testID?: string;
}) {
  const iconSize = pointer ? 14 : 20;
  // In a box of its own: nsh-ui takes a row's first text for its label, and a Space's emoji is a text.
  const leading = () => (props.leading ? <View class="items-center justify-center">{props.leading}</View> : null);
  const shortcut = () => (pointer && props.shortcut ? <DropdownMenuShortcut>{props.shortcut}</DropdownMenuShortcut> : null);
  if (props.checked !== undefined)
    return (
      <DropdownMenuCheckboxItem
        checked={props.checked}
        onChange={() => props.onSelect()}
        disabled={props.disabled ?? false}
        accessibilityLabel={props.label}
        testID={props.testID}
      >
        {leading()}
        {props.label}
        {shortcut()}
      </DropdownMenuCheckboxItem>
    );
  return (
    <DropdownMenuItem
      variant={props.destructive ? "destructive" : "default"}
      onSelect={() => props.onSelect()}
      disabled={props.disabled ?? false}
      accessibilityLabel={props.label}
      testID={props.testID}
    >
      {leading() ?? (props.icon ? <Icon name={props.icon} size={iconSize} tone={props.destructive ? "destructive" : "muted"} /> : null)}
      {props.label}
      {shortcut()}
    </DropdownMenuItem>
  );
}

/** A line between groups of a menu. */
export function MenuSeparator() {
  return <DropdownMenuSeparator />;
}

/** A title over a flat group of a menu's items; not an item itself. */
export function MenuLabel(props: { label: string }) {
  return <DropdownMenuLabel>{props.label}</DropdownMenuLabel>;
}

/** A button that opens the system's own menu: on iOS a `UIMenu` in Liquid Glass, with the system's motion, checks,
 * sections and destructive items (SF Symbols as icons); the platform's menu at the pointer on the desktops, which use
 * `Menu` instead. The chosen item's id goes to `onSelect`. */
export function SystemMenu(props: {
  items: MenuButtonItem[];
  onSelect: (id: string) => void;
  /** What the button does, for screen readers. */
  label: string;
  icon: IconName;
  /** The glyph's tint (muted by default; `default` on glass, where muted reads dim). */
  tone?: "default" | "faint";
  title?: string;
  testID?: string;
  /** Layout only: margins pulling its target into a row (a card's ⋯). */
  class?: string;
}) {
  // A full touch target on phones, pulled into the row so it lays out as a small button.
  const dims = dimensions(pointer ? "sm" : "md");
  return (
    <BaseMenuButton
      items={props.items}
      title={props.title}
      onSelect={({ id }) => props.onSelect(id)}
      accessibilityLabel={props.label}
      testID={props.testID}
      class={`${dims.square} items-center justify-center rounded-full ${props.class ?? ""}`}
    >
      <Icon name={props.icon} size={pointer ? dims.icon : 18} tone={props.tone ?? "muted"} />
    </BaseMenuButton>
  );
}

/** A page's title that opens the system's menu to choose what the page shows, one choice checked, as iOS's own title
 * menus: the title in the bar's type with a small chevron after it. Phones only, in a `NavPage`'s `headerTitle`. */
export function TitleMenu(props: {
  title: string;
  /** What it chooses and the choice now, for screen readers. */
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  testID?: string;
}) {
  return (
    <BaseMenuButton
      items={[
        {
          id: "options",
          label: "",
          inline: true,
          singleSelection: true,
          items: props.options.map((o) => ({ id: o.value, label: o.label, checked: o.value === props.value })),
        },
      ]}
      onSelect={({ id }) => {
        if (id === props.value) return;
        haptics.selection();
        props.onChange(id);
      }}
      accessibilityLabel={props.label}
      testID={props.testID}
      // Narrow enough to clear the bar's buttons on both sides, as the title is centered: a long name truncates.
      class="min-h-11 max-w-48 flex-row items-center justify-center gap-1 px-2"
    >
      <Text class="shrink truncate text-[17px] font-semibold text-foreground">{props.title}</Text>
      <Icon name="chevron-down" size={14} tone="muted" />
    </BaseMenuButton>
  );
}
