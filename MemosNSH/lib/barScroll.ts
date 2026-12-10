// When a floating bottom bar minimizes, from a list's scrolling, apart from any view (the Swift app's
// `BottomBarScrollTracker`): reading down minimizes it, a deliberate scroll back up restores it, and so does
// coming near either end of the list. A list too short to need the room never minimizes it, and rubber-banding past
// an end counts as being at that end.

/** Where a list is: how far it has scrolled, and how far it can. */
export interface BarScrollPosition {
  offset: number;
  maxOffset: number;
}

/** Shorter than this past its viewport, a list keeps the bar whole. */
const MIN_SCROLLABLE_RANGE = 120;
/** Within this of the top, the bar is whole. */
const TOP_REVEAL_ZONE = 24;
/** Within this of the end, the bar is whole: the last memo reads with its actions in reach. */
const BOTTOM_REVEAL_ZONE = 44;
/** How far a scroll down travels before the bar minimizes: past a nudge, a read. */
const COLLAPSE_DISTANCE = 44;
/** How far a scroll up travels before the bar comes back: less, since going back up is looking for something. */
const EXPAND_DISTANCE = 20;

export interface BarScrollTracker {
  /** Takes the list's new position; answers whether the bar is minimized now. */
  update(position: BarScrollPosition): boolean;
  /** Restores the bar where the list is, as if a scroll up had just begun there. */
  expand(): void;
  /** Restores the bar for a list starting over from its top (another feed in its place). */
  reset(): void;
  readonly minimized: boolean;
}

export function createBarScrollTracker(): BarScrollTracker {
  let minimized = false;
  /** Where the current run in one direction started. */
  let anchor = 0;
  let last = 0;
  let direction: -1 | 0 | 1 = 0;

  /** Whole, and starting over from `at`. */
  const restore = (at: number) => {
    minimized = false;
    anchor = at;
    last = at;
    direction = 0;
  };

  return {
    get minimized() {
      return minimized;
    },
    expand() {
      minimized = false;
      direction = 0;
      anchor = last;
    },
    reset() {
      restore(0);
    },
    update({ offset, maxOffset }) {
      if (maxOffset < MIN_SCROLLABLE_RANGE) restore(0);
      // Pulled past the top (and a pull to refresh).
      else if (offset < 0) restore(0);
      // Pulled past the end: the end of the list.
      else if (offset > maxOffset) restore(maxOffset);
      else if (offset <= TOP_REVEAL_ZONE || maxOffset - offset <= BOTTOM_REVEAL_ZONE) restore(offset);
      else {
        const delta = offset - last;
        if (Math.abs(delta) <= 0.5) return minimized;
        const now = delta > 0 ? 1 : -1;
        if (now !== direction) {
          anchor = last;
          direction = now;
        }
        if (now > 0 && !minimized && offset - anchor >= COLLAPSE_DISTANCE) minimized = true;
        else if (now < 0 && minimized && anchor - offset >= EXPAND_DISTANCE) minimized = false;
        last = offset;
      }
      return minimized;
    },
  };
}
