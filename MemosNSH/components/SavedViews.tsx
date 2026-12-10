// Saved views: named searches kept on the server (the web's "views"). They are listed in the Library (and the desktop
// sidebar), saved from search, and each opens its memos on a timeline of its own, with Rename… and Delete in its menu.

import { batch, signal, Text, untracked, View } from "nsh";
import type { MemoView } from "../api/types";
import { leadingEmoji, summarizeFilter } from "../lib/viewFilter";
import { go, nav, search } from "../nav";
import { describe } from "../store/memos";
import { createView, deleteView, renameView, viewEmoji, views, viewTitle } from "../store/views";
import { Card, confirm, Field, FormSheet, haptics, ListRow, pointer, SectionHeader, Separator, toast, toastError } from "../ui";

/** A view's emoji where a row's icon goes. */
export function ViewEmoji(props: { view: MemoView | undefined; dense?: boolean }) {
  return (
    <View accessibilityElementsHidden class={`items-center justify-center ${pointer ? "w-4" : "w-6"}`}>
      <Text class={`leading-none ${pointer ? (props.dense ? "text-[13px]" : "text-sm") : "text-lg"}`}>{viewEmoji(props.view)}</Text>
    </View>
  );
}

/** The Library's group of saved views, and the way to make one (from search, where views are saved). */
export function SavedViewsGroup() {
  const newView = () => {
    haptics.selection();
    // Views are saved from search: on phones it opens over the Library, on the desktop it is a destination.
    search();
  };
  return (
    <View class="gap-2">
      <SectionHeader title="Saved views" class="px-4" />
      <Card class={pointer ? "gap-0.5 p-1.5" : "px-4 py-1"} grouped={!pointer}>
        <Each of={views()} key={(v) => v.name}>
          {(view) => (
            <>
              <ListRow
                label={viewTitle(view())}
                subtitle={viewSummary(view())}
                leading={<ViewEmoji view={view()} />}
                chevron
                onPress={() => go({ kind: "view", view: view().name })}
                testID={`view-${view().name.split("/").pop()}`}
                class={pointer ? "" : "-mx-3"}
              />
              <Separator quiet class={pointer ? "" : "ml-8.5 -mr-4"} />
            </>
          )}
        </Each>
        <ListRow label="New saved view" icon="plus" iconTone="primary" onPress={newView} testID="new-view" class={pointer ? "" : "-mx-3"} />
      </Card>
    </View>
  );
}

/** A view's second line: its filter in words, unless that is its name already; the filter as written otherwise. */
export function viewSummary(view: MemoView): string | undefined {
  const summary = summarizeFilter(view.filter);
  if (summary === null) return view.filter;
  return summary.toLowerCase() === viewTitle(view).trim().toLowerCase() ? undefined : summary;
}

// The name dialog: a new view (from search) or a view being renamed.

type Editing = { kind: "new"; filter: string } | { kind: "rename"; view: MemoView };
const editing = signal<Editing | null>(null);
const draftTitle = signal("");
const draftEmoji = signal("");
const saving = signal(false);

/** Asks for a name, then saves `filter` as a view and opens it. */
export function saveAsView(filter: string, title: string) {
  batch(() => {
    draftTitle.set(title);
    draftEmoji.set("");
    editing.set({ kind: "new", filter });
  });
}

/** Asks for a new name (and emoji) for a view. A web view's emoji may lead its title: the emoji field offers it, and
 * saving moves it to the icon. */
export function renameViewPrompt(view: MemoView) {
  const lead = view.icon?.emoji ? null : leadingEmoji(view.title);
  batch(() => {
    draftTitle.set(lead?.rest ?? view.title);
    draftEmoji.set(view.icon?.emoji ?? lead?.emoji ?? "");
    editing.set({ kind: "rename", view });
  });
}

/** Asks, then deletes a view; a phone leaves its page, the desktop goes back to the Library. */
export async function deleteViewPrompt(view: MemoView) {
  const ok = await confirm({
    title: `Delete “${viewTitle(view)}”?`,
    description: "The view is deleted here and on the web. Its memos stay.",
    action: "Delete",
    destructive: true,
  });
  if (!ok) return;
  if (pointer) go({ kind: "library" });
  else nav.pop();
  try {
    await deleteView(view.name);
    haptics.notify("success");
  } catch (error) {
    toastError("Couldn’t delete the view.", describe(error));
  }
}

async function submitView() {
  const state = untracked(editing);
  const name = untracked(draftTitle).trim();
  if (!state || !name || untracked(saving)) return;
  saving.set(true);
  const mark = untracked(draftEmoji).trim() || undefined;
  try {
    if (state.kind === "new") {
      const view = await createView(name, state.filter, mark);
      haptics.notify("success");
      editing.set(null);
      toast({ title: "View saved" });
      go({ kind: "view", view: view.name });
    } else {
      await renameView(state.view.name, name, mark);
      editing.set(null);
    }
  } catch (error) {
    toastError(state.kind === "new" ? "Couldn’t save the view." : "Couldn’t rename the view.", describe(error));
  } finally {
    saving.set(false);
  }
}

/** The name dialog (a sheet on phones), while it is open. Mounted once, beside the app's other overlays. */
export function ViewEditorHost() {
  const close = () => editing.set(null);
  const isNew = () => editing()?.kind === "new";
  return (
    <FormSheet
      open={editing() !== null}
      onClose={close}
      title={isNew() ? "Save as view" : "Rename view"}
      description={isNew() ? "Keep this search as a view, a tap away in the Library and on the web." : undefined}
      commitLabel={isNew() ? "Save view" : "Rename"}
      onCommit={() => void submitView()}
      busy={saving()}
      disabled={!draftTitle().trim()}
      testID="view-dialog"
      commitTestID="view-save"
      cancelTestID="view-cancel"
    >
      <View class="gap-3">
        <Field label="Name" value={draftTitle()} onChange={draftTitle.set} placeholder="Open tasks at work" autoFocus returnKeyType="done" onSubmit={() => void submitView()} testID="view-name" />
        <Field label="Emoji" value={draftEmoji()} onChange={draftEmoji.set} placeholder="🔖" help="Shown beside its name. Optional." testID="view-emoji" />
        <If when={editing()?.kind === "new"}>
          <Text class={`text-muted-foreground ${pointer ? "text-xs" : "text-[13px]"}`}>{`Shows ${summarizeFilter((editing() as { filter: string }).filter) ?? "the memos it matches"}.`}</Text>
        </If>
      </View>
    </FormSheet>
  );
}
