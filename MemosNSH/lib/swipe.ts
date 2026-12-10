// The decisions of a two-finger swipe back on a trackpad, from AppKit's phases, apart from any view: where the page
// is while the fingers move, whether it leaves or springs back when they lift, and catching it while it settles. The
// page follows the fingers to the right, stays where they rest, and on lifting leaves (past 40% of its width, or
// flicked right) or springs back (short of it, or pulled back left). `ui/swipeBack` moves the page as it says.

/** A step of a trackpad scroll, as `memos-native`'s `Trackpad` reports it. */
export interface SwipeStep {
  /** `"mayBegin"`, `"began"`, `"changed"`, `"stationary"`, `"ended"`, `"cancelled"`, or `""` in the momentum. */
  phase: string;
  /** The momentum's phase, `""` while the fingers are down. */
  momentum: string;
  /** The fingers' travel since the last step, points: positive to the right / down. */
  dx: number;
  dy: number;
  /** Where the pointer is in the window. */
  x: number;
  y: number;
  /** Milliseconds. */
  time: number;
}

/** What the page does: the tracker's orders to whoever draws it. */
export interface SwipeEffects {
  /** Put the page `x` points to the right, now (the fingers moved it). */
  move(x: number): void;
  /** The fingers let go to leave: slide out to the right, starting at `velocity` points per second. */
  leave(velocity: number): void;
  /** The fingers let go short: spring back to 0, starting at `velocity`. */
  settle(velocity: number): void;
  /** Fingers landed while the page settles: stop it, and answer where it stopped. */
  stop(): Promise<number>;
}

/** How far the fingers move before the swipe takes a direction, in points. */
export const SLOP = 6;
/** A swipe mostly across: its horizontal travel at least this many times its vertical. */
export const ACROSS = 1.5;
/** Past this share of the page's width, lifting the fingers leaves. */
export const COMMIT_SHARE = 0.4;
/** A flick this fast (points per second) decides by its direction, wherever the page is. */
export const FLICK = 320;
/** The span over which the release velocity is measured, ms. */
const VELOCITY_WINDOW = 90;

type State = "idle" | "pending" | "tracking" | "ignored" | "settling" | "leaving";

export interface SwipeTracker {
  /** Takes the trackpad's next step. */
  step(e: SwipeStep): void;
  /** Leaves without a swipe (Esc, a back button). */
  leave(): void;
  /** Whether the page is on its way out (nothing catches it then). */
  leaving(): boolean;
  /** The page came to rest after `settle`: the next fingers start a new swipe rather than catch it. */
  settled(): void;
}

export function createSwipeTracker(options: {
  /** The page's width: where it leaves to. */
  width: () => number;
  /** Whether a swipe may start at `(x, y)` in the window, now. */
  accepts: (x: number, y: number) => boolean;
  effects: SwipeEffects;
}): SwipeTracker {
  const fx = options.effects;
  let state: State = "idle";
  /** Where the page is, as the fingers put it. */
  let x = 0;
  /** The fingers' travel while the swipe has no direction yet. */
  let ax = 0;
  let ay = 0;
  /** A settling page being caught: the fingers' travel until it is known where it stopped. */
  let catching: Promise<void> | null = null;
  let caughtTravel = 0;
  let samples: { t: number; x: number }[] = [];

  const width = () => Math.max(1, options.width());

  function move(to: number, time: number) {
    x = Math.min(width(), Math.max(0, to));
    fx.move(x);
    samples.push({ t: time, x });
    while (samples.length > 2 && time - samples[0].t > VELOCITY_WINDOW) samples.shift();
  }

  /** Points per second to the right, over the last moments of the swipe. */
  function velocity(): number {
    if (samples.length < 2) return 0;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const dt = last.t - first.t;
    return dt > 0 ? ((last.x - first.x) / dt) * 1000 : 0;
  }

  function leave(v: number) {
    if (state === "leaving") return;
    state = "leaving";
    fx.leave(Math.max(v, 0));
  }

  function settle(v: number) {
    state = "settling";
    x = 0;
    fx.settle(Math.min(v, 0));
  }

  function release() {
    const v = velocity();
    const commit = v > FLICK ? true : v < -FLICK ? false : x > width() * COMMIT_SHARE;
    samples = [];
    if (commit) leave(v);
    else settle(v);
  }

  function step(e: SwipeStep) {
    // The glide after the fingers lifted: they already decided.
    if (e.momentum || state === "leaving") return;
    switch (e.phase) {
      case "mayBegin":
      case "began": {
        if (state === "settling") {
          // Caught mid-flight: the page stays under the fingers from where it is.
          state = "tracking";
          caughtTravel = 0;
          samples = [];
          const time = e.time;
          catching = fx.stop().then((at) => {
            catching = null;
            if (state === "tracking") move(at + caughtTravel, time);
          });
          return;
        }
        if (e.phase === "began" && state !== "tracking") {
          state = options.accepts(e.x, e.y) ? "pending" : "ignored";
          ax = 0;
          ay = 0;
        }
        return;
      }
      case "changed": {
        if (state === "pending") {
          ax += e.dx;
          ay += e.dy;
          if (Math.abs(ax) < SLOP && Math.abs(ay) < SLOP) return;
          if (ax > 0 && Math.abs(ax) >= Math.abs(ay) * ACROSS) {
            state = "tracking";
            x = 0;
            samples = [{ t: e.time, x: 0 }];
          } else {
            state = "ignored";
          }
          return;
        }
        if (state === "tracking") {
          if (catching) caughtTravel += e.dx;
          else move(x + e.dx, e.time);
        }
        return;
      }
      case "ended": {
        if (state === "tracking") {
          if (catching) void catching.then(() => state === "tracking" && release());
          else release();
        } else if (state !== "settling") state = "idle";
        return;
      }
      case "cancelled": {
        // Fingers rested on a settling page and lifted without moving: it settles on.
        if (state === "tracking") settle(0);
        else if (state !== "settling") state = "idle";
        return;
      }
      default:
        return;
    }
  }

  return {
    step,
    leave: () => leave(0),
    leaving: () => state === "leaving",
    settled: () => {
      if (state === "settling") state = "idle";
    },
  };
}
