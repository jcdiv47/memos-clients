// The two families' control sizes: compact with a pointer, touch-sized on phones. The heights, padding and type are
// the theme's (`control-height`, `control-height-touch`, `text-control`), read by nsh-ui's components; here are the
// app's three sizes in nsh-ui's names, and what the app draws beside them.

import { platform } from "nsh";
import type { ButtonProps } from "nsh-ui";

/** A pointer and a keyboard: macOS, Windows, Linux, desktop browsers. */
export const pointer = platform.desktop;

export type Size = "sm" | "md" | "lg";

const names: Record<Size, NonNullable<ButtonProps["size"]>> = { sm: "xs", md: "md", lg: "lg" };

/** `size` in nsh-ui's names: the app's small is its extra small (24 points with a pointer, 36 under a finger). */
export function controlSize(size: Size = "md") {
  return names[size];
}

interface Dimensions {
  /** A square control's side, for what lines up with one or is the system's to draw. */
  square: string;
  /** An icon's size in points. */
  icon: number;
}

const desktop: Record<Size, Dimensions> = {
  sm: { square: "size-6", icon: 14 },
  md: { square: "size-8", icon: 16 },
  lg: { square: "size-9", icon: 16 },
};

const touch: Record<Size, Dimensions> = {
  sm: { square: "size-9", icon: 16 },
  md: { square: "size-11", icon: 20 },
  lg: { square: "size-12", icon: 22 },
};

/** The dimensions of `size` on this device. */
export function dimensions(size: Size = "md"): Dimensions {
  return (pointer ? desktop : touch)[size];
}

/** How far a small touch target takes presses past its edges, so a finger gets 44 points. */
export const touchSlop = pointer ? undefined : 6;
