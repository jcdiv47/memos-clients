import { Tabs, TabsList, TabsTrigger } from "nsh-ui";
import { Icon, type IconName } from "./Icon";
import { haptics } from "./haptics";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

/**
 * A choice of a few equal options in one silhouette (Server / Token, Light / Dark / System): nsh-ui's segmented tab
 * list, its selection sliding to the chosen segment. A radio group for screen readers, since it sets a value rather
 * than turning panels; the arrow keys move between segments.
 */
export function Segmented<T extends string>(props: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** What the choice is about, for screen readers. */
  label: string;
  /** `deep`: standing on the grouped page's deeper paper, the track takes its own tone so it shows there, the raised
   * selection still above it in both appearances. */
  track?: "deep";
  class?: string;
}) {
  return (
    <Tabs
      value={props.value}
      onChange={({ value }) => {
        if (value === props.value) return;
        haptics.selection();
        props.onChange(value as T);
      }}
      class={props.class}
    >
      <TabsList role="radiogroup" accessibilityLabel={props.label} class={props.track === "deep" ? "bg-segmented-track" : ""}>
        <Each of={props.options} key={(o) => o.value}>
          {(option) => (
            <TabsTrigger value={option().value} accessibilityLabel={option().label} class="flex-1">
              <If when={option().icon}>
                <Icon name={option().icon!} size={14} tone={props.value === option().value ? "default" : "muted"} />
              </If>
              {option().label}
            </TabsTrigger>
          )}
        </Each>
      </TabsList>
    </Tabs>
  );
}
