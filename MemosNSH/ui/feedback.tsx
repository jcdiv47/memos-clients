// Waiting, nothing to show, things gone wrong and things arriving: `Spinner`, `Skeleton`, `Empty`, `Banner`, `Arrive`.

import { createMotion, type JSX, reduceMotion, View } from "nsh";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Empty as NshEmpty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton as NshSkeleton,
  Spinner as NshSpinner,
} from "nsh-ui";
import { Icon, type IconName } from "./Icon";
import { distance, duration } from "./motion";

/** Work in progress whose length is unknown: a turning ring. */
export function Spinner(props: { size?: number; label?: string }) {
  return <NshSpinner accessibilityLabel={props.label ?? "Loading"} class="text-muted-foreground" style={{ width: props.size ?? 16, height: props.size ?? 16 }} />;
}

/** Where content will be once it loads: a block that breathes slowly. */
export function Skeleton(props: { class?: string }) {
  return <NshSkeleton class={props.class} />;
}

/** Nothing to show, and what to do about it. */
export function Empty(props: { icon: IconName; title: string; description?: string; action?: JSX.Element; class?: string }) {
  const enter = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: duration.base, easing: "easeOut" } });
  return (
    <View class={`items-center justify-center py-2 ${props.class ?? ""}`} style={enter.style}>
      <NshEmpty class="flex-none">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Icon name={props.icon} size={20} tone="muted" />
          </EmptyMedia>
          <EmptyTitle>{props.title}</EmptyTitle>
          <If when={props.description}>
            <EmptyDescription>{props.description!}</EmptyDescription>
          </If>
        </EmptyHeader>
        <If when={props.action}>
          <EmptyContent>{props.action}</EmptyContent>
        </If>
      </NshEmpty>
    </View>
  );
}

/** A message about the region it sits in: a failure with a way out, or a notice. It rises 4 points as it fades in. */
export function Banner(props: {
  tone?: "error" | "info";
  title: string;
  description?: string;
  action?: JSX.Element;
  class?: string;
}) {
  const error = () => (props.tone ?? "error") === "error";
  const enter = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [4, 0] }, duration: duration.fast, easing: "easeOut" } });
  return (
    <View class={props.class} style={enter.style}>
      <Alert variant={error() ? "destructive" : "info"} icon={error() ? "triangle-alert" : "info"}>
        <AlertTitle>{props.title}</AlertTitle>
        <If when={props.description}>
          <AlertDescription>{props.description!}</AlertDescription>
        </If>
        <If when={props.action}>
          <AlertAction>{props.action}</AlertAction>
        </If>
      </Alert>
    </View>
  );
}

/** Content that arrives once something answers (a link's preview, a server's ways to sign in): it fades in and rises
 * half an item's distance over `base`, so what was there stays put and the new part reads as new. Still with reduced
 * motion. */
export function Arrive(props: { children: JSX.Element; class?: string }) {
  const rise = reduceMotion()
    ? undefined
    : createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [distance.item / 2, 0] }, duration: duration.base, easing: [0.16, 1, 0.3, 1] } });
  return (
    <View class={props.class} style={rise?.style}>
      {props.children}
    </View>
  );
}
