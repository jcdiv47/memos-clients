import type { InputRef, ViewRef } from "nsh";
import type { PasteEvent } from "nsh/types";
import { signal, Text, View } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { Icon } from "./Icon";
import { transition } from "./motion";
import { pointer } from "./size";

const inputBox = pointer ? "min-h-8 px-2.5 text-sm" : "min-h-11 px-3 text-base";

/** A labelled text field: the label above, the input, and its help or error line under it. */
export function Field(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Shown under the field once the app has checked the value; marks it invalid. */
  error?: string | null;
  help?: string;
  placeholder?: string;
  masked?: boolean;
  keyboardType?: "default" | "email-address" | "url";
  autoComplete?: "username" | "current-password" | "url" | "off";
  autoCapitalize?: "none" | "sentences";
  returnKeyType?: "next" | "done" | "go";
  disabled?: boolean;
  autoFocus?: boolean;
  onSubmit?: () => void;
  ref?: (input: InputRef) => void;
  testID?: string;
  class?: string;
}) {
  const line = signal<ViewRef>();
  const message = () => props.error ?? props.help;
  return (
    <View class={`gap-1.5 ${props.class ?? ""}`}>
      <Text class="text-sm font-medium text-foreground">{props.label}</Text>
      <Input
        ref={props.ref}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => props.onSubmit?.()}
        placeholder={props.placeholder}
        masked={props.masked}
        keyboardType={props.keyboardType}
        autoComplete={props.autoComplete}
        autoCapitalize={props.autoCapitalize}
        autoCorrect={props.keyboardType === undefined || props.keyboardType === "default"}
        returnKeyType={props.returnKeyType}
        readonly={props.disabled}
        autoFocus={props.autoFocus}
        testID={props.testID}
        accessibilityLabel={props.label}
        accessibilityState={{ invalid: !!props.error, disabled: !!props.disabled }}
        accessibilityDescribedBy={message() ? line() ?? null : null}
        class={`rounded-(--radius) border bg-card text-foreground placeholder:text-faint ${inputBox} ${transition.wash} ${
          props.error ? "border-destructive" : "border-input focus:border-ring"
        } ${props.disabled ? "opacity-60" : ""}`}
      />
      <If when={message()}>
        <Text ref={line} class={`text-xs ${props.error ? "text-destructive" : "text-muted-foreground"}`}>{message()}</Text>
      </If>
    </View>
  );
}

/** A search field: a magnifier, the input, and a clear button while it holds text. */
export function SearchField(props: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** What is searched, for screen readers. */
  label: string;
  onSubmit?: () => void;
  autoFocus?: boolean;
  ref?: (input: InputRef) => void;
  /** On a glass bar: no well of its own, the bar is the field (iOS 26's search). */
  bare?: boolean;
  testID?: string;
  class?: string;
}) {
  return (
    <View
      class={`flex-row items-center gap-2 rounded-(--radius) ${props.bare ? "" : "bg-well"} ${pointer ? "min-h-8 px-2.5" : "min-h-10 px-3"} ${props.class ?? ""}`}
    >
      <Icon name="search" size={pointer ? 14 : 16} tone="muted" />
      <Input
        ref={props.ref}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => props.onSubmit?.()}
        placeholder={props.placeholder}
        returnKeyType="done"
        submitBehavior="submit"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={props.autoFocus}
        accessibilityLabel={props.label}
        testID={props.testID}
        class={`flex-1 bg-transparent text-foreground placeholder:text-faint ${pointer ? "text-sm" : "text-base"}`}
      />
      <If when={props.value}>
        <BaseButton
          accessibilityLabel="Clear search"
          onPress={() => props.onChange("")}
          hitSlop={8}
          class="size-5 items-center justify-center rounded-full bg-faint/30 hover:bg-faint/45 active:bg-faint/60 transition-colors duration-120 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Icon name="x" size={12} tone="muted" />
        </BaseButton>
      </If>
    </View>
  );
}

/** Several lines of text: the composer's editor (`bare`, on its card) or a comment box (`field`). Grows with its
 * text between the heights its caller's layout gives it. */
export function TextArea(props: {
  value: string;
  onChange: (value: string) => void;
  /** What it holds, for screen readers. */
  label: string;
  placeholder?: string;
  variant?: "bare" | "field";
  /** Return sends (`"submit"`; Shift+Return still breaks the line on the desktops) or breaks the line. */
  submitBehavior?: "submit" | "newline";
  onSubmit?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  autoFocus?: boolean;
  ref?: (input: InputRef) => void;
  testID?: string;
  /** Grows with its text up to this height in points, then scrolls (a height the caller measures from the window). */
  maxHeight?: number;
  /** What the user pasted: its text still goes in; pictures and files are the caller's (`files`). */
  onPaste?: (e: PasteEvent) => void;
  /** Layout only: flex, min and max heights. */
  class?: string;
}) {
  const field = () => props.variant === "field";
  return (
    <Input
      ref={props.ref}
      multiline
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      onSubmit={() => props.onSubmit?.()}
      submitBehavior={props.submitBehavior ?? "newline"}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      onPaste={props.onPaste}
      pasteMaxSize={32 * 1024 * 1024}
      autoFocus={props.autoFocus}
      placeholder={props.placeholder}
      accessibilityLabel={props.label}
      testID={props.testID}
      scrollbar={props.maxHeight !== undefined}
      style={props.maxHeight !== undefined ? { maxHeight: props.maxHeight } : undefined}
      class={`leading-relaxed text-foreground placeholder:text-faint ${pointer ? "text-sm" : "text-base"} ${
        field()
          ? `rounded-(--radius) border border-input bg-card px-3 py-2 focus:border-ring ${transition.wash}`
          : "bg-transparent px-1"
      } ${props.class ?? ""}`}
    />
  );
}
