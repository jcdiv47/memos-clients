// Selection controls: `Switch` and `Select`.

import { Text, View } from "nsh";
import { Select as BaseSelect, Switch as BaseSwitch } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { sheetSurface } from "./Menu";
import { popupMotion } from "./motion";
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
    <BaseSwitch
      checked={props.checked}
      disabled={props.disabled}
      onChange={({ checked }) => props.onChange(checked)}
      accessibilityLabel={props.label}
      testID={props.testID}
      class={`flex-row-reverse items-center gap-3 ${pointer ? "min-h-8" : "min-h-11"} disabled:opacity-50`}
      trackClass={`rounded-full bg-well-active p-0.5 transition-colors duration-180 ease-settle motion-reduce:transition-none checked:bg-primary ${pointer ? "w-8" : "w-12"}`}
      thumbClass={`rounded-full bg-card shadow-sm shadow-shadow transition-transform duration-180 ease-settle motion-reduce:transition-none ${pointer ? "size-4 checked:translate-x-3" : "size-7 checked:translate-x-4"}`}
    >
      <View class="flex-1 gap-0.5">
        <Text class={`text-foreground ${pointer ? "text-sm" : "text-base"}`}>{props.label}</Text>
        <If when={props.description}>
          <Text class="text-xs text-muted-foreground">{props.description}</Text>
        </If>
      </View>
    </BaseSwitch>
  );
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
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
  disabled?: boolean;
  testID?: string;
  class?: string;
}) {
  const current = () => props.options.find((o) => o.value === props.value);
  const ghost = () => props.variant === "ghost";
  return (
    <BaseSelect
      items={props.options.map((o) => ({ value: o.value, title: o.label }))}
      value={props.value}
      onChange={({ value }) => {
        if (value && value !== props.value) props.onChange(value as T);
      }}
      accessibilityLabel={props.label}
      disabled={props.disabled}
      testID={props.testID}
      offset={4}
      popupClass={pointer ? `min-w-44 rounded-(--radius) border border-border bg-popover p-1 shadow-lg shadow-shadow ${popupMotion.base}` : sheetSurface}
      popupStartingClass={popupMotion.starting}
      popupEndingClass={popupMotion.ending}
      backdropClass="bg-scrim"
      itemClass={`group flex-row items-center gap-2 rounded-(--radius-tight) ${pointer ? "min-h-7 px-2" : "min-h-11 px-3"} focus:bg-hover selected:bg-primary-wash disabled:opacity-50`}
      renderItem={(entry) => {
        const option = props.options.find((o) => o.value === entry.value);
        return (
          <View class="flex-1 flex-row items-center gap-2">
            <If when={option?.icon}>
              <Icon name={option!.icon!} size={pointer ? 14 : 18} tone="muted" />
            </If>
            <View class="flex-1">
              <Text class={`text-foreground ${pointer ? "text-sm" : "text-base"} group-selected:font-medium`}>{entry.title}</Text>
              <If when={option?.description}>
                <Text class="text-xs text-muted-foreground">{option!.description}</Text>
              </If>
            </View>
          </View>
        );
      }}
      trigger={
        <View
          class={`flex-row items-center gap-1.5 rounded-(--radius) transition-colors duration-120 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-ring ${
            ghost() ? "px-2 hover:bg-hover active:bg-pressed" : "border border-input bg-card px-2.5 hover:bg-hover"
          } ${pointer ? "min-h-8" : "min-h-11"} ${props.class ?? ""}`}
        >
          <If when={current()?.icon}>
            <Icon name={current()!.icon!} size={pointer ? 14 : 16} tone="muted" />
          </If>
          <Text class={`truncate ${ghost() ? "" : "flex-1"} ${pointer ? "text-sm" : "text-base"} ${ghost() ? "text-muted-foreground" : "text-foreground"}`}>
            {current()?.label ?? ""}
          </Text>
          <Icon name="chevron-down" size={14} tone="muted" />
        </View>
      }
    />
  );
}
