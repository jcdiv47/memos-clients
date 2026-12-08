import { createAnimatedValue, effect, reduceMotion, signal, Text, untracked, View } from "nsh";
import { Toggle, ToggleGroup } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { duration } from "./motion";
import { pointer } from "./size";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

/**
 * A choice of a few equal options in one silhouette (Server / Token, Light / Dark / System). One selection fill, raised
 * off the well (lighter than it in both appearances), slides to the chosen segment (`base`, ease-in-out; it jumps with reduced motion). The arrow keys move between
 * segments; Space or Return chooses.
 */
export function Segmented<T extends string>(props: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** What the choice is about, for screen readers. */
  label: string;
  class?: string;
}) {
  const width = signal(0);
  const x = createAnimatedValue(0);
  const count = () => Math.max(1, props.options.length);
  const indexOf = (value: T) => Math.max(0, props.options.findIndex((o) => o.value === value));
  const segment = () => (width() - 4) / count();
  // The fill follows the owner's value: it slides when the value changes, and jumps when the width does.
  let placedWidth = 0;
  effect(() => {
    const to = indexOf(props.value) * segment();
    const w = width();
    if (w !== placedWidth || untracked(reduceMotion)) {
      placedWidth = w;
      x.set(to);
    } else {
      void x.timing(to, { duration: duration.base, easing: "easeInOut" });
    }
  });
  return (
    <ToggleGroup
      axis="horizontal"
      accessibilityLabel={props.label}
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      class={`flex-row rounded-(--radius) bg-well p-0.5 ${props.class ?? ""}`}
    >
      <View
        accessibilityElementsHidden
        class="absolute top-0.5 bottom-0.5 left-0.5 rounded-(--radius-tight) bg-raised shadow-sm shadow-shadow"
        style={{ width: segment(), opacity: width() > 0 ? 1 : 0, transform: [{ translateX: x }] }}
      />
      <Each of={props.options} key={(o) => o.value}>
        {(option) => (
          <Toggle
            pressed={props.value === option().value}
            onChange={() => {
              if (props.value !== option().value) props.onChange(option().value);
            }}
            accessibilityLabel={option().label}
            class={`group flex-1 flex-row items-center justify-center gap-1.5 rounded-(--radius-tight) px-3 ${pointer ? "min-h-7" : "min-h-9"} focus-visible:outline-2 focus-visible:outline-ring`}
          >
            <If when={option().icon}>
              <Icon name={option().icon!} size={14} tone={props.value === option().value ? "default" : "muted"} />
            </If>
            <Text
              // One weight for both states: only the color changes, so a label never reflows as the selection moves.
              class={`truncate text-sm font-medium transition-colors duration-180 motion-reduce:transition-none ${props.value === option().value ? "text-foreground" : "text-muted-foreground"}`}
            >
              {option().label}
            </Text>
          </Toggle>
        )}
      </Each>
    </ToggleGroup>
  );
}
