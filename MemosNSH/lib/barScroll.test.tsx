// The bottom bar minimizing as a list scrolls: reading down, back up, the ends, and lists too short to bother.
import { expect, test } from "nsh/test";
import { createBarScrollTracker } from "./barScroll";

const MAX = 2000;

/** Scrolls `tracker` through `offsets`, answering whether it ended minimized. */
function scrollThrough(tracker: ReturnType<typeof createBarScrollTracker>, offsets: number[], maxOffset = MAX) {
  let minimized = tracker.minimized;
  for (const offset of offsets) minimized = tracker.update({ offset, maxOffset });
  return minimized;
}

test("bar: reading down past a nudge minimizes it, a nudge does not", () => {
  const tracker = createBarScrollTracker();
  expect(scrollThrough(tracker, [0, 30])).toBe(false);
  expect(scrollThrough(tracker, [80])).toBe(true);
  // Back up to restore it, then a 30-point nudge down keeps it whole; 44 points minimizes it.
  expect(scrollThrough(tracker, [500, 470])).toBe(false);
  expect(scrollThrough(tracker, [500])).toBe(false);
  expect(scrollThrough(tracker, [514])).toBe(true);
});

test("bar: scrolling back up 20 points restores it", () => {
  const tracker = createBarScrollTracker();
  expect(scrollThrough(tracker, [0, 100, 400, 800])).toBe(true);
  expect(scrollThrough(tracker, [790])).toBe(true);
  expect(scrollThrough(tracker, [775])).toBe(false);
  // And reading down again minimizes it once more.
  expect(scrollThrough(tracker, [800, 830])).toBe(true);
});

test("bar: whole near the top and the end, and past either", () => {
  const tracker = createBarScrollTracker();
  scrollThrough(tracker, [0, 200, 600]);
  expect(scrollThrough(tracker, [MAX - 30])).toBe(false);
  scrollThrough(tracker, [MAX - 300, 300, 600, 900]);
  expect(scrollThrough(tracker, [MAX + 40])).toBe(false);
  scrollThrough(tracker, [MAX - 300, 400, 700, 1000]);
  expect(scrollThrough(tracker, [-60])).toBe(false);
  scrollThrough(tracker, [0, 400, 800]);
  expect(scrollThrough(tracker, [20])).toBe(false);
});

test("bar: a list too short to need the room keeps it whole", () => {
  const tracker = createBarScrollTracker();
  expect(scrollThrough(tracker, [0, 40, 80, 100], 100)).toBe(false);
});

test("bar: reset starts over at the top of another list", () => {
  const tracker = createBarScrollTracker();
  expect(scrollThrough(tracker, [0, 200, 600])).toBe(true);
  tracker.reset();
  expect(tracker.minimized).toBe(false);
  expect(scrollThrough(tracker, [10, 40])).toBe(false);
  expect(scrollThrough(tracker, [60])).toBe(true);
});

test("bar: expand restores it where the list is", () => {
  const tracker = createBarScrollTracker();
  scrollThrough(tracker, [0, 200, 600]);
  tracker.expand();
  expect(tracker.minimized).toBe(false);
  // Reading on from there takes the full distance again.
  expect(scrollThrough(tracker, [620])).toBe(false);
  expect(scrollThrough(tracker, [650])).toBe(true);
});
