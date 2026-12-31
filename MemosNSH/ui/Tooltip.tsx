import { Kbd, Tooltip } from "nsh-ui";

/** The app's tooltip, for an element's `tooltip` prop: `tooltip={<Hint text="Pin" />}`. Shown on the desktops when the
 * pointer rests on the element or the keyboard focuses it; phones show none, so it never carries what a touch user
 * needs. A `shortcut` (as `keymap.label` writes it) follows the label in a key cap.
 * A component, so it is made once and only its text follows a recycled card's memo: built by a function call it was
 * a third of the work of scrolling the Mac's timeline. */
export function Hint(props: { text: string; placement?: "top" | "bottom" | "left" | "right"; shortcut?: string }) {
  return (
    <Tooltip placement={props.placement ?? "bottom"}>
      {props.text}
      {props.shortcut ? <Kbd>{props.shortcut}</Kbd> : null}
    </Tooltip>
  );
}
