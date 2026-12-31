// Selection controls: `Switch` and `Select`.

import { Text, View } from "nsh";
import { MenuButton as BaseMenuButton } from "nsh/base";
import { Field, FieldContent, FieldDescription, FieldLabel, Select as NshSelect, Switch as NshSwitch } from "nsh-ui";
import { Icon, type IconName } from "./Icon";
import { haptics } from "./haptics";
import type { PopupPlacement } from "./Menu";
import { pointer } from "./size";

/** A setting that takes effect at once, with its label (and an optional description) before the track. */
export function Switch(props: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <Field orientation="horizontal" disabled={props.disabled ?? false} class={`items-center ${pointer ? "min-h-8" : "min-h-11"} ${props.description && !pointer ? "py-1" : ""}`}>
      <FieldContent>
        <FieldLabel class="font-normal">{props.label}</FieldLabel>
        <If when={props.description}>
          <FieldDescription class="text-xs">{props.description!}</FieldDescription>
        </If>
      </FieldContent>
      <NshSwitch
        checked={props.checked}
        onChange={({ checked }) => {
          haptics.selection();
          props.onChange(checked);
        }}
        accessibilityLabel={props.label}
        testID={props.testID}
      />
    </Field>
  );
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
  /** Its icon in the system's menu on iOS, an SF Symbol's name. */
  symbol?: string;
  description?: string;
}

/** One value of a list, chosen from a popup as wide as the trigger (a sheet on phones). */
export function Select<T extends string>(props: {
  /** What the choice is about, for screen readers. */
  label: string;
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  /** Quiet: no field box, for toolbars (the composer's visibility). */
  variant?: "field" | "ghost";
  /** `sm`: a line of small type (a phone sheet's subtitle), its target still a finger's. */
  size?: "sm";
  /** Phones: the whole row is the button (iOS Settings' pop-up rows): this label at its leading edge, the value at
   * its trailing one. */
  rowLabel?: string;
  /** The side of the trigger its popup opens on (desktops; default `"bottom"`). */
  placement?: PopupPlacement;
  disabled?: boolean;
  testID?: string;
  class?: string;
}) {
  const current = () => props.options.find((o) => o.value === props.value);
  if (!pointer) {
    /** A small pull-down (a sheet's subtitle): a quiet pill, so it reads as a control beside plain words. */
    const pill = () => props.size === "sm";
    const small = () => pill() || !!props.rowLabel;
    /** What the button shows: the chosen option, and that it opens a list. */
    const trigger = (extra = "") => (
      <View
        style={{ borderCurve: "continuous" }}
        class={`flex-row items-center gap-1.5 ${pill() ? "min-h-8 rounded-full bg-well px-3 active:bg-well-active" : `min-h-11 ${props.variant === "ghost" ? "rounded-(--radius) px-2" : "rounded-(--radius-card) border border-input bg-field px-3"}`} ${extra}`}
      >
        <If when={current()?.icon}>
          <Icon name={current()!.icon!} size={small() ? 14 : 16} tone="muted" />
        </If>
        <Text class={`truncate ${props.variant === "ghost" ? "" : "flex-1"} ${pill() ? "text-sm text-foreground/85" : `text-base ${props.variant === "ghost" ? "text-muted-foreground" : "text-foreground"}`}`}>
          {current()?.label ?? ""}
        </Text>
        {/* UIKit's pop-up buttons draw up-and-down chevrons, quiet or not. */}
        <Icon name="chevrons-up-down" size={13} tone="muted" />
      </View>
    );
    // Phones: the system's own pull-down menu (UIMenu, in Liquid Glass on iOS 26), one choice checked, growing from
    // the trigger: never a drawn sheet over the keyboard.
    return (
      <BaseMenuButton
        items={[
          {
            id: "options",
            label: "",
            inline: true,
            singleSelection: true,
            items: props.options.map((o) => ({ id: o.value, label: o.label, icon: o.symbol, checked: o.value === props.value })),
          },
        ]}
        title={props.label}
        disabled={props.disabled}
        onSelect={({ id }) => {
          if (id && id !== props.value) {
            haptics.selection();
            props.onChange(id as T);
          }
        }}
        accessibilityLabel={`${props.label}: ${current()?.label ?? ""}`}
        testID={props.testID}
        // A slim pill drawn inside a 44-point target: the button's own box takes the finger, the pill shows.
        // A row (Settings' Default visibility) washes as a whole under the finger, across the card's width.
        class={`${pill() ? "min-h-11 justify-center" : ""} ${props.rowLabel ? "-mx-4 px-4 active:bg-pressed" : ""} ${props.class ?? ""}`}
      >
        <If when={props.rowLabel} else={trigger()}>
          <View class="min-h-11 flex-row items-center justify-between gap-3">
            <Text class="text-base text-foreground">{props.rowLabel}</Text>
            {trigger("-mr-2")}
          </View>
        </If>
      </BaseMenuButton>
    );
  }
  const ghost = () => props.variant === "ghost";
  /** Options with a line under their label want taller rows and a wider list, so the line does not wrap. */
  const described = () => props.options.some((o) => o.description);
  const optionOf = (value: string) => props.options.find((o) => o.value === value);
  return (
    <NshSelect
      items={props.options.map((o) => ({ value: o.value, title: o.label }))}
      value={props.value}
      onChange={({ value }) => {
        if (value && value !== props.value) props.onChange(value as T);
      }}
      variant={ghost() ? "unstyled" : "default"}
      size={props.size === "sm" ? "xs" : "md"}
      placement={props.placement}
      disabled={props.disabled ?? false}
      accessibilityLabel={props.label}
      triggerTestID={props.testID}
      class={props.class}
      triggerClass={ghost() ? "rounded-(--button-radius) px-2 text-muted-foreground hover:bg-hover aria-expanded:bg-selection focus-visible:outline-2 focus-visible:outline-ring" : ""}
      contentStyle={described() ? { minWidth: 256 } : undefined}
      itemStyle={described() ? { height: "auto", minHeight: 40, paddingTop: 6, paddingBottom: 6 } : undefined}
      renderValue={(entry) => (
        <View class="flex-row items-center gap-1.5">
          <If when={optionOf(entry.value)?.icon}>
            <Icon name={optionOf(entry.value)!.icon!} size={14} tone="muted" />
          </If>
          <Text class="shrink truncate">{entry.title}</Text>
        </View>
      )}
      renderItem={(entry) => (
        <View class="flex-1 flex-row items-center gap-2.5">
          <If when={optionOf(entry.value)?.icon}>
            <Icon name={optionOf(entry.value)!.icon!} size={14} tone="muted" />
          </If>
          <View class="flex-1 gap-0.5">
            <Text>{entry.title}</Text>
            <If when={optionOf(entry.value)?.description}>
              <Text class="text-[11px] text-muted-foreground">{optionOf(entry.value)!.description}</Text>
            </If>
          </View>
        </View>
      )}
    />
  );
}
