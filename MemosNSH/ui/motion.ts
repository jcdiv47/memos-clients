// The app's motion tokens (DESIGN.md, "Motion tokens"): every transition, motion and layout animation takes its
// duration, curve, distance and scale from here.

import { LayoutAnimation, reduceMotion } from "nsh";

/** Durations, ms. */
export const duration = {
  /** A hover wash, a color change. */
  instant: 120,
  /** A press, a control's state. */
  fast: 180,
  /** Moving into place: a selection sliding, a glyph swapping, a popup leaving. */
  base: 240,
  /** Reveals: a popup or dialog opening. */
  slow: 360,
  /** Unhurried entrances: the timeline's first wave. */
  slower: 500,
} as const;

/** Distances, points. */
export const distance = { label: 4, popup: 8, item: 16 } as const;

/** Scales. */
export const scale = { press: 0.97, iconPress: 0.95, cardPress: 0.98, enter: 0.97 } as const;

/** Class strings for the transitions of the ui layer: the duration and curve of each kind of change, switched off
 * with reduced motion. */
export const transition = {
  /** Hover and selection washes. */
  wash: "transition-colors duration-120 ease-out motion-reduce:transition-none",
  /** A press's scale, with the colors beside it. */
  press: "transition-all duration-180 ease-settle motion-reduce:transition-none",
  /** Opacity changes between two states. */
  fade: "transition-opacity duration-240 ease-move motion-reduce:transition-none",
} as const;

/** The entrance and exit classes of every anchored popup (menus, selects, tooltips): it grows from 0.97 and slides
 * 8 points from its trigger, and leaves faster. */
export const popupMotion = {
  base: "transition-all duration-240 ease-exit motion-reduce:transition-none",
  starting: "opacity-0 scale-97 -translate-y-2",
  ending: "opacity-0 scale-97",
} as const;

/** Animates the next layout change (an item added, removed or moved) over `base`; nothing with reduced motion. */
export function glideNextLayout() {
  if (reduceMotion()) return;
  LayoutAnimation.configureNext({
    duration: duration.base,
    create: { type: "easeOut", property: "opacity" },
    update: { type: "easeInEaseOut" },
    delete: { type: "easeIn", property: "opacity", duration: duration.fast },
  });
}
