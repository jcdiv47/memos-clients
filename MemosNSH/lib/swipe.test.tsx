// The trackpad's swipe back, step by step: AppKit's phases in, the page's moves out.
import { expect, test } from "nsh/test";
import { createSwipeTracker, type SwipeStep } from "./swipe";

/** A tracker over an 800-point page, recording what it orders. */
function pad(options: { accepts?: boolean } = {}) {
  const log: string[] = [];
  let at = 0;
  let time = 0;
  let stopAt = 0;
  const tracker = createSwipeTracker({
    width: () => 800,
    accepts: () => options.accepts ?? true,
    effects: {
      move: (x) => {
        at = x;
      },
      leave: (v) => log.push(`leave ${v > 0 ? "flung" : "still"}`),
      settle: () => {
        at = 0;
        log.push("settle");
      },
      stop: async () => {
        log.push("stop");
        return stopAt;
      },
    },
  });
  const step = (phase: string, dx = 0, dy = 0, momentum = "", dt = 16) => {
    time += dt;
    tracker.step({ phase, momentum, dx, dy, x: 400, y: 300, time } satisfies SwipeStep);
  };
  return {
    tracker,
    log,
    at: () => at,
    began: () => step("began"),
    mayBegin: () => step("mayBegin"),
    move: (dx: number, dy = 0, dt = 16) => step("changed", dx, dy, "", dt),
    ended: () => step("ended"),
    cancelled: () => step("cancelled"),
    momentum: (dx: number) => step("", dx, 0, "changed"),
    stopsAt: (x: number) => {
      stopAt = x;
    },
  };
}

test("swipe: the page follows the fingers right, and stays where they rest", () => {
  const p = pad();
  p.began();
  for (let i = 0; i < 5; i++) p.move(40);
  // The first few points only pick the direction.
  expect(p.at()).toBe(160);
  // Resting: no events, nothing moves, nothing decided.
  expect(p.log).toEqual([]);
  for (let i = 0; i < 5; i++) p.move(-10, 0, 40);
  expect(p.at()).toBe(110);
  // Never left of where it started.
  for (let i = 0; i < 20; i++) p.move(-40);
  expect(p.at()).toBe(0);
});

test("swipe: lifted past 40% it leaves; short of it, it springs back", () => {
  const far = pad();
  far.began();
  for (let i = 0; i < 12; i++) far.move(30, 0, 40);
  far.ended();
  expect(far.log).toEqual(["leave flung"]);

  const short = pad();
  short.began();
  for (let i = 0; i < 6; i++) short.move(30, 0, 40);
  // Rested before lifting: no speed left.
  short.move(0, 0, 200);
  short.ended();
  expect(short.log).toEqual(["settle"]);
});

test("swipe: a flick decides by its direction wherever the page is", () => {
  const right = pad();
  right.began();
  for (let i = 0; i < 4; i++) right.move(20);
  right.ended();
  expect(right.log).toEqual(["leave flung"]);

  const back = pad();
  back.began();
  for (let i = 0; i < 20; i++) back.move(30, 0, 40);
  for (let i = 0; i < 4; i++) back.move(-30);
  back.ended();
  expect(back.log).toEqual(["settle"]);
});

test("swipe: vertical scrolls, leftward swipes and swipes outside the page never take it", () => {
  const vertical = pad();
  vertical.began();
  for (let i = 0; i < 10; i++) vertical.move(3, 30);
  vertical.ended();
  expect(vertical.at()).toBe(0);
  expect(vertical.log).toEqual([]);

  const left = pad();
  left.began();
  for (let i = 0; i < 10; i++) left.move(-30);
  left.ended();
  expect(left.log).toEqual([]);

  const outside = pad({ accepts: false });
  outside.began();
  for (let i = 0; i < 10; i++) outside.move(30);
  outside.ended();
  expect(outside.log).toEqual([]);
});

test("swipe: the glide after lifting is not the fingers", () => {
  const p = pad();
  p.began();
  for (let i = 0; i < 5; i++) p.move(10, 0, 40);
  p.move(0, 0, 200);
  p.ended();
  for (let i = 0; i < 10; i++) p.momentum(40);
  expect(p.log).toEqual(["settle"]);
});

test("swipe: fingers landing on a settling page catch it where it is", async () => {
  const p = pad();
  p.began();
  for (let i = 0; i < 6; i++) p.move(30, 0, 40);
  p.move(0, 0, 200);
  p.ended();
  expect(p.log).toEqual(["settle"]);
  // Caught at 120 on its way back, then pushed on past 40%.
  p.stopsAt(120);
  p.mayBegin();
  p.began();
  p.move(50);
  await Promise.resolve();
  await Promise.resolve();
  expect(p.at()).toBe(170);
  for (let i = 0; i < 6; i++) p.move(40, 0, 40);
  p.move(0, 0, 200);
  p.ended();
  expect(p.log).toEqual(["settle", "stop", "leave still"]);
});

test("swipe: once leaving, nothing catches the page", () => {
  const p = pad();
  p.tracker.leave();
  p.mayBegin();
  p.began();
  p.move(40);
  p.ended();
  expect(p.log).toEqual(["leave still"]);
  expect(p.tracker.leaving()).toBe(true);
});
