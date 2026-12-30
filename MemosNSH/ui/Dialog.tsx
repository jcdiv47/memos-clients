// Decisions: `Dialog` for a short form, `confirm` for a consequential action.

import { type JSX, signal, Text, View } from "nsh";
import { AlertDialog as SystemAlert, Dialog as BaseDialog } from "nsh/base";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Dialog as NshDialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ToasterOutlet,
} from "nsh-ui";
import { Button, IconButton } from "./Button";
import { pointer } from "./size";

/** A titled dialog with a footer of actions (Cancel first, the commit last). */
export function Dialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: JSX.Element;
  /** The actions (Cancel first, the commit last); a form that holds its own leaves it out. */
  footer?: JSX.Element;
  testID?: string;
}) {
  return (
    <NshDialog open={props.open} onOpenChange={(e) => props.onOpenChange(e.open)}>
      <DialogContent closeButton={false} testID={props.testID}>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <If when={props.description}>
            <DialogDescription>{props.description!}</DialogDescription>
          </If>
        </DialogHeader>
        {props.children}
        <If when={props.footer}>
          <DialogFooter>{props.footer}</DialogFooter>
        </If>
      </DialogContent>
    </NshDialog>
  );
}

interface Question {
  title: string;
  description?: string;
  /** The verb of the action, e.g. "Delete". */
  action: string;
  destructive?: boolean;
}

const question = signal<Question | null>(null);
const asking = signal(false);
let answer: ((yes: boolean) => void) | undefined;

function settle(yes: boolean) {
  asking.set(false);
  answer?.(yes);
  answer = undefined;
}

/** Asks before a consequential action: nsh-ui's alert dialog on the desktops (drawn by `ConfirmHost`), the system's
 * alert on phones. Resolves true when the user chose `action`. */
export async function confirm(options: Question): Promise<boolean> {
  if (pointer) {
    settle(false);
    question.set(options);
    asking.set(true);
    return new Promise((resolve) => (answer = resolve));
  }
  const { action } = await SystemAlert.show({
    title: options.title,
    description: options.description,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "confirm", label: options.action, role: options.destructive ? "destructive" : "default" },
    ],
  });
  return action === "confirm";
}

/** Where `confirm`'s question shows on the desktops: placed once, by the app, beside the toasts. */
export function ConfirmHost() {
  return (
    <AlertDialog open={asking()} onOpenChange={(e) => !e.open && e.reason !== "select" && settle(false)}>
      <AlertDialogContent testID="confirm">
        <AlertDialogHeader>
          <AlertDialogTitle>{question()?.title ?? ""}</AlertDialogTitle>
          <If when={question()?.description}>
            <AlertDialogDescription>{question()!.description!}</AlertDialogDescription>
          </If>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel testID="confirm-cancel">Cancel</AlertDialogCancel>
          <AlertDialogAction variant={question()?.destructive ? "destructive" : "default"} onPress={() => settle(true)} testID="confirm-action">
            {question()?.action ?? ""}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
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
      {/* The app's toasts would sit under a sheet: the sheet shows them too (an upload that failed, the location that
          couldn't be found). */}
      <ToasterOutlet />
    </BaseDialog>
  );
}

/** A short form with one commit (name a view, make a token): a `Dialog` with Cancel and the commit at its foot on the
 * desktops; on phones a `PageSheet` with ✕, the title and a prominent ✓ at its head, as the composer's sheet, so the
 * keyboard never covers the actions. */
export function FormSheet(props: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: JSX.Element;
  /** The commit's verb ("Save view", "Create"): the desktop's button, the phone's ✓ for screen readers. */
  commitLabel: string;
  onCommit: () => void;
  busy?: boolean;
  disabled?: boolean;
  /** Only the commit (a result to acknowledge, "Done"): no Cancel. */
  commitOnly?: boolean;
  testID?: string;
  commitTestID?: string;
  cancelTestID?: string;
}) {
  if (pointer)
    return (
      <Dialog
        open={props.open}
        onOpenChange={(open) => !open && props.onClose()}
        title={props.title}
        description={props.description}
        testID={props.testID}
        footer={
          <>
            <If when={!props.commitOnly}>
              <Button label="Cancel" variant="secondary" onPress={props.onClose} testID={props.cancelTestID} />
            </If>
            <Button label={props.commitLabel} variant="primary" loading={props.busy} disabled={props.disabled} onPress={props.onCommit} testID={props.commitTestID} />
          </>
        }
      >
        {props.children}
      </Dialog>
    );
  return (
    <PageSheet open={props.open} onClose={props.onClose} label={props.title} testID={props.testID}>
      <View class="flex-1 gap-4 px-4 pt-5">
        {/* One 44-point row: ✕, the title, ✓, on one center line. */}
        <View class="min-h-11 flex-row items-center gap-2">
          <View class="w-12 items-start">
            <If when={!props.commitOnly}>
              <IconButton icon="x" label="Cancel" variant="glass" shape="round" onPress={props.onClose} testID={props.cancelTestID} />
            </If>
          </View>
          <Text role="header" class="flex-1 text-center text-[17px] font-semibold text-foreground">{props.title}</Text>
          <View class="w-12 items-end">
            <IconButton
              icon="check"
              label={props.commitLabel}
              variant="glassProminent"
              shape="round"
              loading={props.busy}
              disabled={props.disabled}
              onPress={props.onCommit}
              testID={props.commitTestID}
            />
          </View>
        </View>
        <If when={props.description}>
          <Text class="px-1 text-[15px] leading-snug text-muted-foreground">{props.description}</Text>
        </If>
        {props.children}
      </View>
    </PageSheet>
  );
}
