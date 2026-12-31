// Passing messages: `toast(...)` from anywhere, shown by `<Toaster />` (placed once, by the app), nsh-ui's toasts. A
// sheet of the app's own shows them too, with nsh-ui's `ToasterOutlet`.

import { keyboardFrame, safeArea } from "nsh";
import { toast as show, Toaster as NshToaster } from "nsh-ui";
import { haptics } from "./haptics";
import { pointer } from "./size";

export interface ToastContent {
  title: string;
  description?: string;
  tone?: "default" | "error";
  /** A button that acts and closes it (Undo). */
  action?: { label: string; onPress: () => void };
  /** Milliseconds it stays (4000). */
  duration?: number;
}

/** On phones, the room a toast leaves for the floating capture bar under it. */
const BOTTOM_BAR = 72;

/** What each shown toast's button does: run at the press, not once the toast has left. */
const actions = new Map<string, () => void>();
let count = 0;

/** Shows a passing message. */
export function toast(content: ToastContent): void {
  const id = `memos-${++count}`;
  if (content.action) actions.set(id, content.action.onPress);
  void show(content.title, {
    id,
    description: content.description,
    kind: content.tone === "error" ? "error" : "default",
    duration: content.duration ?? 4000,
    action: content.action ? { id: "action", label: content.action.label } : undefined,
  }).finally(() => actions.delete(id));
}

/** Shows a failure as a toast. */
export function toastError(title: string, description?: string): void {
  haptics.notify("error");
  toast({ title, description, tone: "error", duration: 6000 });
}

/** Where toasts show: the bottom right corner with a pointer, across the bottom above the capture bar on phones (the
 * theme's `toast-placement`), above the keyboard while it shows. */
export function Toaster() {
  return (
    <NshToaster
      // Only a failure has an icon.
      iconClass="text-destructive"
      offset={pointer ? {} : { bottom: BOTTOM_BAR + Math.max(0, keyboardFrame().height - safeArea().bottom) }}
      onDismiss={({ id, action }) => {
        if (action) actions.get(id)?.();
      }}
    />
  );
}
