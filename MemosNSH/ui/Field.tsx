import {
  Field as NshField,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  type InputPasteEvent,
  type InputRef,
  Textarea,
  type TextareaRef,
} from "nsh-ui";
import { Icon } from "./Icon";
import { pointer } from "./size";

export type { InputRef, TextareaRef };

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
  /** The field lost the focus: the user moved on from it. */
  onBlur?: () => void;
  ref?: (input: InputRef) => void;
  testID?: string;
  class?: string;
}) {
  return (
    <NshField invalid={!!props.error} disabled={props.disabled ?? false} class={props.class}>
      <FieldLabel>{props.label}</FieldLabel>
      <Input
        ref={props.ref}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => props.onSubmit?.()}
        onBlur={() => props.onBlur?.()}
        placeholder={props.placeholder}
        masked={props.masked ?? false}
        keyboardType={props.keyboardType}
        autoComplete={props.autoComplete}
        autoCapitalize={props.autoCapitalize}
        autoCorrect={props.keyboardType === undefined || props.keyboardType === "default"}
        returnKeyType={props.returnKeyType}
        autoFocus={props.autoFocus ?? false}
        testID={props.testID}
        accessibilityLabel={props.label}
      />
      <If when={props.error} else={<If when={props.help}><FieldDescription>{props.help!}</FieldDescription></If>}>
        <FieldError>{props.error!}</FieldError>
      </If>
    </NshField>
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
  /** `lg`: a page's one field (the search page's), a step taller with larger text. */
  size?: "md" | "lg";
  testID?: string;
  class?: string;
}) {
  let input: InputRef | undefined;
  return (
    <InputGroup size={props.size === "lg" ? "lg" : "md"} variant={props.bare ? "unstyled" : "default"} class={`${pointer ? "" : "rounded-full"} ${props.bare ? "px-3" : ""} ${props.class ?? ""}`}>
      <InputGroupAddon>
        <Icon name="search" size={props.size === "lg" || !pointer ? 16 : 14} tone="muted" />
      </InputGroupAddon>
      <Input
        ref={(node: InputRef) => {
          input = node;
          props.ref?.(node);
        }}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => {
          // The keyboard's Search key puts the keyboard away, as iOS's search does: the results are there.
          if (!pointer) input?.blur();
          props.onSubmit?.();
        }}
        placeholder={props.placeholder}
        returnKeyType="search"
        submitBehavior="submit"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={props.autoFocus ?? false}
        accessibilityLabel={props.label}
        testID={props.testID}
      />
      <If when={props.value}>
        <InputGroupAddon align="inlineEnd">
          <InputGroupButton iconOnly icon="x" accessibilityLabel="Clear search" onPress={() => props.onChange("")} />
        </InputGroupAddon>
      </If>
    </InputGroup>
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
  ref?: (input: TextareaRef) => void;
  testID?: string;
  /** Grows with its text up to this height in points, then scrolls (a height the caller measures from the window). */
  maxHeight?: number;
  /** What the user pasted: its text still goes in; pictures and files are the caller's (`files`). */
  onPaste?: (e: InputPasteEvent) => void;
  /** A key about to change the text: what it types, `Enter` or `Backspace`. */
  onKeyPress?: (key: string) => void;
  /** The cursor moved, or the selection changed (UTF-16 units). */
  onSelectionChange?: (selection: { start: number; end: number }) => void;
  /** `reading`: the size a phone reads memos at (17pt), so writing one looks as reading it does. */
  textSize?: "reading";
  /** Layout only: flex, min and max heights. */
  class?: string;
}) {
  const field = () => props.variant === "field";
  return (
    <Textarea
      ref={props.ref}
      variant={field() ? "default" : "unstyled"}
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      onSubmit={() => props.onSubmit?.()}
      submitBehavior={props.submitBehavior ?? "newline"}
      onFocus={() => props.onFocus?.()}
      onBlur={() => props.onBlur?.()}
      onPaste={(e) => props.onPaste?.(e)}
      onKeyPress={({ key }) => props.onKeyPress?.(key)}
      onSelectionChange={(selection) => props.onSelectionChange?.(selection)}
      pasteMaxSize={32 * 1024 * 1024}
      autoFocus={props.autoFocus ?? false}
      placeholder={props.placeholder}
      accessibilityLabel={props.label}
      testID={props.testID}
      style={props.maxHeight !== undefined ? { maxHeight: props.maxHeight } : undefined}
      class={`${props.textSize === "reading" && !pointer ? "text-[17px] leading-[1.55]" : `${pointer ? "text-sm" : "text-base"} leading-relaxed`} ${field() ? "" : "px-1"} ${props.class ?? ""}`}
    />
  );
}
