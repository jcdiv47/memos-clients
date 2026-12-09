// Decisions: `Dialog` for a short form, `confirm` for a consequential action (the platform's alert).

import { type JSX, platform, Text, View } from "nsh";
import { AlertDialog, Dialog as BaseDialog } from "nsh/base";

/** A titled dialog with a footer of actions (Cancel first, the commit last). */
export function Dialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: JSX.Element;
  footer: JSX.Element;
  testID?: string;
}) {
  return (
    <BaseDialog
      open={props.open}
      onOpenChange={(e) => props.onOpenChange(e.open)}
      accessibilityLabel={props.title}
      accessibilityDescription={props.description}
      animation="fade"
      presentation="formSheet"
      testID={props.testID}
      // The desktops do not dim the window behind a dialog: its edge and shadow set it apart. Phones dim.
      backdropClass={platform.desktop ? "bg-transparent" : "bg-scrim"}
      class="m-auto w-105 max-w-full gap-4 rounded-(--radius-card) border border-border bg-popover p-5 shadow-xl shadow-shadow"
    >
      <View class="gap-1.5">
        <Text role="header" class="text-base font-semibold text-popover-foreground">{props.title}</Text>
        <If when={props.description}>
          <Text class="text-sm text-muted-foreground">{props.description}</Text>
        </If>
      </View>
      {props.children}
      <View class="flex-row justify-end gap-2">{props.footer}</View>
    </BaseDialog>
  );
}

/** Asks before a consequential action with the platform's alert. Resolves true when the user chose `action`. */
export async function confirm(options: {
  title: string;
  description?: string;
  /** The verb of the action, e.g. "Delete". */
  action: string;
  destructive?: boolean;
}): Promise<boolean> {
  const { action } = await AlertDialog.show({
    title: options.title,
    description: options.description,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "confirm", label: options.action, role: options.destructive ? "destructive" : "default" },
    ],
  });
  return action === "confirm";
}

/** A page of work over the page it came from, on phones: iOS's page sheet with its grabber (the screen behind it steps
 * back; a swipe down closes it). Its content draws its own head (the composer's ✕, title and ✓). */
export function PageSheet(props: {
  open: boolean;
  onClose: () => void;
  /** What it is, for screen readers. */
  label: string;
  children: JSX.Element;
  testID?: string;
}) {
  return (
    <BaseDialog
      open={props.open}
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
      accessibilityLabel={props.label}
      presentation="pageSheet"
      grabber
      testID={props.testID}
      class="flex-1 bg-background"
    >
      {props.children}
    </BaseDialog>
  );
}
