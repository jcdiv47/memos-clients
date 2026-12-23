// `memos-native` on the web (nsh.json's `resolve.alias`), where browsers report no trackpad phases: a page is left by
// Esc or its back button. Without its Rust, the web app runs on NSH's own runtime, trimmed to what the app uses.

import type { TrackpadModule } from "memos-native";

export const Trackpad: TrackpadModule = { start: () => undefined, onScroll: () => () => undefined };
