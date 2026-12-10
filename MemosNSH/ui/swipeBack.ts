// Swipe back with two fingers on a Mac's trackpad, as Safari and Finder go back (`lib/swipe` decides; this moves the
// page): the page follows the fingers to the right, stays where they rest, and on lifting leaves or springs back.
//
// AppKit's phases come from `memos-native` (NSH's `onWheel` has no phases, so it cannot tell fingers resting from
// fingers lifted). Elsewhere nothing reports a swipe and the page leaves by `dismiss` (Esc, its back button) only.

import { type AnimatedValue, createAnimatedValue, platform, reduceMotion, untracked } from "nsh";
import { Trackpad } from "memos-native";
import { createSwipeTracker } from "../lib/swipe";
import { spring } from "./motion";

const macos = platform.os === "macos";
if (macos) Trackpad.start();

export interface SwipeBack {
  /** How far the page has moved right, in points: bind it to the page's `translateX`. */
  offset: AnimatedValue;
  /** Slides the page out to the right, then calls `onBack` (Esc, the back button, the mouse's back button). */
  dismiss(): void;
}

export function createSwipeBack(options: {
  /** The page's width (tracked or not): where it leaves to. */
  width: () => number;
  /** Where a swipe may start, in the window's coordinates; null while unknown. */
  area: () => { x: number; y: number; width: number; height: number } | null;
  /** Whether a swipe may start now (not while the page is opening, say). */
  enabled?: () => boolean;
  /** The page left: drop it. */
  onBack: () => void;
}): SwipeBack {
  const offset = createAnimatedValue(0);
  const width = () => untracked(options.width);
  const still = () => untracked(reduceMotion);

  const tracker = createSwipeTracker({
    width,
    accepts: (x, y) => {
      const a = untracked(options.area);
      const enabled = options.enabled ? untracked(options.enabled) : true;
      return enabled && !!a && x >= a.x && x <= a.x + a.width && y >= a.y && y <= a.y + a.height;
    },
    effects: {
      move: (x) => offset.set(x),
      leave: (velocity) => {
        if (still()) {
          offset.set(width());
          options.onBack();
          return;
        }
        // From the fingers' speed, so the page never slows down under them.
        void offset.spring(width(), { ...spring.snappy, velocity }).then(() => options.onBack());
      },
      settle: (velocity) => {
        if (still()) {
          offset.set(0);
          tracker.settled();
          return;
        }
        void offset.spring(0, { ...spring.snappy, velocity }).then(({ finished }) => {
          if (finished) tracker.settled();
        });
      },
      stop: () => offset.stop().then(({ value }) => value),
    },
  });

  // Heard while the page shows; the listener goes with it.
  if (macos) Trackpad.onScroll((e) => tracker.step(e));

  return { offset, dismiss: () => tracker.leave() };
}
