// Liquid Glass: the material of what you do, floating over what you wrote (DESIGN.md, "Glass"). On iOS 26 and
// macOS 26 and later the system draws it; elsewhere a frosted fill stands in. The material brings its own edge, depth
// and tint from what is behind it, so a glass surface takes no fill, border or shadow of its own where it is drawn.

import { platform, token } from "nsh";
import type { ViewStyle } from "nsh/types";

const major = Number.parseInt(platform.version, 10);

/** The system draws Liquid Glass here (iOS 26, macOS 26 and later). */
export const liquidGlass = (platform.os === "ios" || platform.os === "macos") && !platform.catalyst && major >= 26;

/** How much of what is behind shows through: `regular` for controls and bars, `clear` over pictures. */
export type GlassKind = "regular" | "clear";

/** The style of a glass surface: the system's material, or a blur under the fallback fill (`glassFill`). `tint`
 * colors the material (a prominent button's solid accent, white glyph on it in both appearances). */
export function glass(kind: GlassKind = "regular", tint?: "primary-solid"): ViewStyle {
  if (!liquidGlass) return { backdropFilter: "blur(20px)" };
  return tint ? { glassEffect: kind, glassTintColor: token(tint) } : { glassEffect: kind };
}

/** The classes a glass surface takes where the system draws no glass: a translucent card with an edge and depth.
 * Nothing where it does. */
export const glassFill = liquidGlass ? "" : "border border-border/60 bg-card/80 shadow-lg shadow-shadow";

/** As `glassFill`, for a prominent (primary-tinted) glass control. */
export const glassProminentFill = liquidGlass ? "" : "bg-primary-solid";
