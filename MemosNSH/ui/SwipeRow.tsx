// A row that a finger slides aside to show its actions, as Mail and Notes do: a swipe right shows the leading ones, a
// swipe left the trailing ones, and a long swipe runs the one at the edge. The actions wait under the row, at its
// edges; the drag moves the row over them on the UI thread (`pan`), and this decides where it rests when the finger
// lifts. Phones only: with a pointer the same commands are in the row's menus.

import { type AnimatedNode, createAnimatedValue, effect, type JSX, reduceMotion, signal, Text, untracked, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { PanEvent } from "nsh/types";
import { Icon, type IconName, type IconTone } from "./Icon";
import { duration, spring } from "./motion";

export type SwipeSide = "leading" | "trailing";

export interface SwipeAction {
  id: string;
  label: string;
  icon: IconName;
  /** `primary`: a reversible change (Pin, Restore). `neutral`: tidying away (Archive). `destructive`: Delete. */
  tone: "primary" | "neutral" | "destructive";
  /** It takes the row out of the list (Archive, Restore): a long swipe carries the row off rather than back. */
  removes?: boolean;
  run: () => void;
  testID?: string;
}

/** An action's width, and the gap between the row and its actions and between actions, points. */
const ACTION = 76;
const GAP = 8;
/** How far a flick carries the row past where it was let go, seconds of its speed. */
const PROJECT = 0.15;
/** Over how many points past the long-swipe mark the edge action floods the row. */
const FLOOD = 24;
/** How long a row a long swipe carried off waits for the list to drop it before coming back (the change failed). */
const RETURN_AFTER = 800;

const looks: Record<SwipeAction["tone"], { fill: string; ink: string; icon: IconTone }> = {
  primary: { fill: "bg-primary-solid", ink: "text-primary-solid-foreground", icon: "onSolid" },
  neutral: { fill: "bg-muted-foreground", ink: "text-background", icon: "inverseInk" },
  destructive: { fill: "bg-destructive", ink: "text-destructive-foreground", icon: "onDestructive" },
};

const continuous = { borderCurve: "continuous" } as const;

function ActionButton(props: { action: SwipeAction; onPress: () => void; opacity?: AnimatedNode }) {
  const look = looks[props.action.tone];
  return (
    <BaseButton
      onPress={props.onPress}
      accessibilityLabel={props.action.label}
      testID={props.action.testID}
      style={{ ...continuous, width: ACTION, opacity: props.opacity ?? 1 }}
      class={`items-center justify-center gap-1 rounded-(--radius-card) ${look.fill} active:opacity-85`}
    >
      <Icon name={props.action.icon} size={20} tone={look.icon} />
      <Text class={`truncate text-xs font-medium ${look.ink}`}>{props.action.label}</Text>
    </BaseButton>
  );
}

/**
 * `leading` show under a swipe right and `trailing` under a swipe left, each list from the edge inward: its first
 * runs on a long swipe. Which side is open is the caller's (`open`, `onOpenChange`), so one row is open at a time and
 * a scroll or a press elsewhere closes it; a drag that starts reports `null`. `rowKey` names what the row shows: in a
 * recycled list cell, a new one puts the row back at rest at once.
 */
export function SwipeRow(props: {
  leading?: SwipeAction[];
  trailing?: SwipeAction[];
  open: SwipeSide | null;
  onOpenChange: (side: SwipeSide | null) => void;
  rowKey: string;
  children: JSX.Element;
  class?: string;
}) {
  const x = createAnimatedValue(0);
  const width = signal(0);
  /** The actions drawn under the row: one side's while it rests open or goes, both while a finger drags it. */
  const showing = signal<SwipeSide | "both" | null>(null);
  /** The row rests open: its actions come above it (nothing overlaps there), so a press reaches them wherever the
   * platform hit-tests a moved view by its untransformed frame (the headless tests do). */
  const raised = signal(false);
  let dragging = false;
  /** Where the row was last sent to rest (`null`: closed), so `open` coming back with it does not send it again. */
  let resting: SwipeSide | null = null;
  /** Bumped by everything that moves the row, so an animation's end that no longer matters is ignored. */
  let generation = 0;

  const leading = () => props.leading ?? [];
  const trailing = () => props.trailing ?? [];
  const actionsOf = (side: SwipeSide) => (side === "leading" ? leading() : trailing());
  /** How far the row moves to show a side's actions. */
  const reach = (side: SwipeSide) => actionsOf(side).length * (ACTION + GAP);
  /** Past this, letting go runs the edge action. */
  const longAt = (side: SwipeSide) => Math.max(reach(side) + ACTION, width() * 0.6);

  // The row moves only toward a side with actions: a drag toward the other one stays put.
  const shown = () => {
    const l = leading().length > 0;
    const t = trailing().length > 0;
    return x.interpolate({
      inputRange: [-1, 0, 1],
      outputRange: [t ? -1 : 0, 0, l ? 1 : 0],
      extrapolateLeft: t ? "extend" : "clamp",
      extrapolateRight: l ? "extend" : "clamp",
    });
  };

  /** 0 short of the long-swipe mark on `side`, 1 past it: the edge action's color takes the row's place. */
  const flood = (side: SwipeSide) => {
    const at = longAt(side);
    return side === "leading"
      ? x.interpolate({ inputRange: [at - FLOOD, at], outputRange: [0, 1] })
      : x.interpolate({ inputRange: [-at, -at + FLOOD], outputRange: [1, 0] });
  };

  const animate = (to: number, velocity = 0) => {
    const run = ++generation;
    raised.set(false);
    const done = untracked(reduceMotion) ? x.timing(to, { duration: duration.instant }) : x.spring(to, { ...spring.snappy, velocity });
    void done.then(({ finished }) => {
      if (!finished || run !== generation) return;
      if (to === 0) showing.set(null);
      else raised.set(true);
    });
  };

  const settle = (side: SwipeSide | null, velocity = 0) => {
    resting = side;
    if (side !== null) showing.set(side);
    animate(side === null ? 0 : side === "leading" ? reach("leading") : -reach("trailing"), velocity);
  };

  // A recycled cell showing another row: at rest, at once.
  effect(() => {
    void props.rowKey;
    generation += 1;
    dragging = false;
    resting = null;
    x.set(0);
    showing.set(null);
    raised.set(false);
  });

  // The caller closed it (another row opened, the list scrolled, a press elsewhere), or opened it.
  effect(() => {
    const side = props.open;
    if (dragging || side === resting) return;
    settle(side);
  });

  const run = (action: SwipeAction) => {
    props.onOpenChange(null);
    settle(null);
    action.run();
  };

  /** A long swipe: the edge action runs. A row it takes away leaves the way the finger went; if it is still here a
   * moment later (the change failed), it comes back. */
  const commit = (side: SwipeSide, velocity: number) => {
    const action = actionsOf(side)[0];
    resting = null;
    showing.set(side);
    props.onOpenChange(null);
    if (!action.removes) {
      animate(0, velocity);
      action.run();
      return;
    }
    const away = (side === "leading" ? 1 : -1) * (untracked(width) + GAP);
    const run = ++generation;
    raised.set(false);
    const key = props.rowKey;
    void x.timing(away, { duration: untracked(reduceMotion) ? duration.instant : duration.fast }).then(() => {
      if (run !== generation) return;
      action.run();
      setTimeout(() => {
        if (run === generation && key === untracked(() => props.rowKey)) animate(0);
      }, RETURN_AFTER);
    });
  };

  const onPanEnd = (e: PanEvent) => {
    dragging = false;
    const at = e.value?.x ?? 0;
    const side: SwipeSide = at > 0 ? "leading" : "trailing";
    const sign = side === "leading" ? 1 : -1;
    if (e.cancelled || actionsOf(side).length === 0 || at === 0) {
      props.onOpenChange(null);
      return settle(null, e.velocity.x);
    }
    if (at * sign > untracked(() => longAt(side))) return commit(side, e.velocity.x);
    const projected = (at + e.velocity.x * PROJECT) * sign;
    const open = projected > reach(side) / 2 ? side : null;
    props.onOpenChange(open);
    settle(open, e.velocity.x);
  };

  /** A side's actions under the row, at its edge: the edge one outermost. Past the long-swipe mark the edge action's
   * color fills the row and the others step back. */
  const panel = (side: SwipeSide) => {
    const actions = actionsOf(side);
    const edge = actions[0];
    const inner = actions.slice(1);
    const fade = () => flood(side).interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
    return (
      <>
        <View
          accessibilityElementsHidden
          style={{ ...continuous, opacity: flood(side) }}
          class={`absolute inset-0 rounded-(--radius-card) ${looks[edge.tone].fill}`}
        />
        <View
          class={`absolute top-0 bottom-0 ${side === "leading" ? "left-0 flex-row" : "right-0 flex-row-reverse"}`}
          style={{ gap: GAP, zIndex: raised() ? 1 : 0 }}
        >
          <ActionButton action={edge} onPress={() => run(edge)} />
          {inner.map((action) => (
            <ActionButton action={action} opacity={fade()} onPress={() => run(action)} />
          ))}
        </View>
      </>
    );
  };

  return (
    <View class={props.class} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <If when={(showing() === "leading" || showing() === "both") && leading().length > 0}>{() => panel("leading")}</If>
      <If when={(showing() === "trailing" || showing() === "both") && trailing().length > 0}>{() => panel("trailing")}</If>
      <View
        pan={leading().length + trailing().length > 0 ? { x } : undefined}
        onPanStart={() => {
          dragging = true;
          generation += 1;
          resting = null;
          showing.set("both");
          raised.set(false);
          props.onOpenChange(null);
        }}
        onPanEnd={onPanEnd}
        style={{ transform: [{ translateX: shown() }] }}
      >
        {props.children}
      </View>
    </View>
  );
}
