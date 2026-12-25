// What the flow tests share. Each *.test.tsx file runs on its own engine, side by side with the others, so the flows are
// split over several files: a new test goes in the one for its subject, and a file that grows slow is split again.

import { open } from "nsh/test";

/** Tests that scroll a long timeline: a few seconds here, four times that on a CI runner. */
export const SLOW_ON_CI = 60_000;

export const SEED = [
  "## This week\n\n- [ ] Write the changelog\n- [x] Draft the capture spec #work",
  "Morning light over the harbor. #walks",
  "A quote I liked. #quote",
];

/** The home title's menu, the system's: headless, no press opens it, so a test reads the items it was given and emits
 * the choice. The native view under the title has no test id, so it is found by its items. */
export function titleMenu(app: Awaited<ReturnType<typeof open>>): string {
  for (let id = 1; id < 20_000; id++) {
    try {
      const native = app.nativeProps(`view:${id}`);
      if (native && JSON.stringify(native.props).includes("All Spaces")) return `view:${id}`;
    } catch {
      // Not a native view.
    }
  }
  throw new Error("the title has no menu");
}

export const desktop = { platform: "macos" as const, width: 1280, height: 800 };

export const SPACES = [
  { name: "spaces/studio", title: "Studio", icon: { emoji: "🎨" } },
  { name: "spaces/family", title: "Family", icon: { emoji: "🌳" } },
];
export const SPACE_MEMOS = [
  { content: "Glaze test tiles #studio", space: "spaces/studio" },
  { content: "Kiln is free Thursday", space: "spaces/studio", creator: "users/mira", visibility: "SPACE" },
  { content: "Grandma's birthday dinner", space: "spaces/family" },
  "A note in no Space",
];

/** A comment on the harbor memo, by someone else: Memos 26.11.2 lists it with memos unless filtered out. */
export const WITH_COMMENT = [...SEED, { content: "What a walk", parent: "memos/seed1", creator: "users/mira", visibility: "PROTECTED" }];
