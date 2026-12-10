// A calendar heatmap: weeks as columns of seven days, each day's square in Memos Blue as deep as its level. A day with
// something on it is a button (its date and count read out); the rest are quiet wells.

import { View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { transition } from "./motion";
import { pointer } from "./size";

export interface HeatmapDay {
  day: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  future: boolean;
}

const fills = ["bg-well", "bg-primary/35", "bg-primary/55", "bg-primary/75", "bg-primary"] as const;

export function Heatmap(props: {
  weeks: HeatmapDay[][];
  /** What a day is called for screen readers ("Mon, Dec 7: 3 memos"). */
  describeDay: (day: HeatmapDay) => string;
  onPressDay?: (day: HeatmapDay) => void;
  testID?: string;
}) {
  const cell = `aspect-square w-full ${pointer ? "rounded-[3px]" : "rounded-[2.5px]"}`;
  return (
    <View class={`flex-row ${pointer ? "gap-[3px]" : "gap-[2.5px]"}`} testID={props.testID}>
      <Each of={props.weeks} key={(week) => week[0]?.day ?? ""}>
        {(week) => (
          <View class={`flex-1 ${pointer ? "gap-[3px]" : "gap-[2.5px]"}`}>
            <Each of={week()} key={(d) => d.day}>
              {(day) => (
                <If
                  when={day().count > 0 && props.onPressDay}
                  else={<View accessibilityElementsHidden class={`${cell} ${day().future ? "bg-transparent" : fills[0]}`} />}
                >
                  <BaseButton
                    onPress={() => props.onPressDay?.(day())}
                    accessibilityLabel={props.describeDay(day())}
                    testID={`day-${day().day}`}
                    class={`${cell} ${fills[day().level]} ${transition.press} active:scale-90 motion-reduce:active:scale-100 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-ring`}
                  />
                </If>
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );
}

/** The heatmap's legend: Less, the five depths, More. */
export function HeatmapLegend() {
  return (
    <View accessibilityElementsHidden class="flex-row items-center gap-[3px]">
      {fills.map((fill) => (
        <View class={`size-2.5 rounded-[2px] ${fill}`} />
      ))}
    </View>
  );
}
