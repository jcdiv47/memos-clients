import { Text } from "nsh";
import { Tooltip as BaseTooltip } from "nsh/base";
import { popupMotion } from "./motion";

/** The app's tooltip bubble, for an element's `tooltip` prop: `tooltip={hint("Pin")}`. Shown on the desktops when the
 * pointer rests on the element or the keyboard focuses it; phones show none, so it never carries what a touch user
 * needs. */
export function hint(text: string, placement: "top" | "bottom" | "left" | "right" = "bottom") {
  return (
    <BaseTooltip
      placement={placement}
      offset={6}
      class={`rounded-(--radius-tight) border border-border bg-popover px-2 py-1 shadow-md shadow-shadow ${popupMotion.base}`}
      startingClass="opacity-0 scale-97"
      endingClass="opacity-0"
    >
      <Text class="text-xs text-popover-foreground">{text}</Text>
    </BaseTooltip>
  );
}
