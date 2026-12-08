// Menus: one popup surface and one row geometry for `Menu` (a trigger's drop-down) and `ContextMenu` (the object
// under the pointer or a held finger). Phones show both as sheets, by `nsh/base`.

import { type JSX, Text, View } from "nsh";
import {
  ContextMenu as BaseContextMenu,
  Menu as BaseMenu,
  MenuItem as BaseMenuItem,
  MenuSeparator as BaseMenuSeparator,
} from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { popupMotion } from "./motion";
import { pointer } from "./size";

/** The surface every popup shares: menus, selects, popovers. */
export const popupSurface = `min-w-48 rounded-(--radius) border border-border bg-popover p-1 shadow-lg shadow-shadow ${popupMotion.base}`;
/** The surface of a popup shown as a sheet on phones: rounded at its top, clear of the home indicator. */
export const sheetSurface = "rounded-t-(--radius-card) bg-popover px-2 pt-2 pb-[env(safe-area-inset-bottom)]";
const popupProps = {
  popupStartingClass: popupMotion.starting,
  popupEndingClass: popupMotion.ending,
  backdropClass: "bg-scrim",
} as const;

/** A drop-down of commands under its trigger (an `IconButton` or `Button` with `hasPopup`). */
export function Menu(props: {
  trigger: JSX.Element;
  children: JSX.Element;
  placement?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <BaseMenu
      trigger={props.trigger}
      placement={props.placement}
      align={props.align ?? "end"}
      offset={4}
      popupClass={pointer ? popupSurface : sheetSurface}
      onOpenChange={({ open }) => props.onOpenChange?.(open)}
      {...popupProps}
    >
      {props.children}
    </BaseMenu>
  );
}

/** Commands for the object under the pointer (a right click) or a held finger. */
export function ContextMenu(props: { trigger: JSX.Element; children: JSX.Element; disabled?: boolean }) {
  return (
    <BaseContextMenu trigger={props.trigger} disabled={props.disabled} popupClass={pointer ? popupSurface : sheetSurface} {...popupProps}>
      {props.children}
    </BaseContextMenu>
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
  onSelect: () => void;
  testID?: string;
}) {
  return (
    <BaseMenuItem
      onSelect={props.onSelect}
      destructive={props.destructive}
      disabled={props.disabled}
      checked={props.checked}
      accessibilityLabel={props.label}
      testID={props.testID}
      class={`group flex-row items-center gap-2 rounded-(--radius-tight) ${pointer ? "min-h-7 px-2" : "min-h-12 px-3"} hover:bg-hover focus:bg-hover active:bg-pressed data-destructive:hover:bg-destructive-wash data-destructive:focus:bg-destructive-wash disabled:opacity-50 transition-colors duration-120 motion-reduce:transition-none`}
    >
      <View class={`items-center justify-center ${pointer ? "w-4" : "w-6"}`}>
        <If when={props.checked !== undefined} else={props.icon ? <Icon name={props.icon} size={pointer ? 14 : 20} tone={props.destructive ? "destructive" : "muted"} /> : null}>
          <If when={props.checked}>
            <Icon name="check" size={pointer ? 14 : 20} tone="primary" />
          </If>
        </If>
      </View>
      <Text class={`flex-1 truncate ${pointer ? "text-sm" : "text-base"} ${props.destructive ? "text-destructive" : "text-popover-foreground"}`}>{props.label}</Text>
      <If when={pointer && props.shortcut}>
        <Text class="text-xs text-faint">{props.shortcut}</Text>
      </If>
    </BaseMenuItem>
  );
}

/** A line between groups of a menu. */
export function MenuSeparator() {
  return <BaseMenuSeparator class="mx-1 my-1 h-px bg-border" />;
}

/** A title over a flat group of a menu's items; not an item itself. */
export function MenuLabel(props: { label: string }) {
  return (
    <Text role="header" class={`px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground ${pointer ? "" : "px-3"}`}>
      {props.label}
    </Text>
  );
}
