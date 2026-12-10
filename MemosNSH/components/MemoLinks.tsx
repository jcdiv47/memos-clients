// Links between memos (Memos' REFERENCE relations): an open memo lists the memos it links to and those linking to it,
// each a tap away, and "Link a memo…" finds one to link by its words.

import { computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import type { Memo } from "../api/types";
import { memoTitle } from "../lib/markdown";
import { relativeTime } from "../lib/time";
import { openMemo } from "../nav";
import { now } from "../store/clock";
import { backlinksOf, describe, feedFor, linksOf, memoByName, setLinked } from "../store/memos";
import {
  Button,
  Dialog,
  Empty,
  haptics,
  IconButton,
  ListRow,
  PageSheet,
  pointer,
  SearchField,
  SectionHeader,
  Skeleton,
  toast,
  toastError,
} from "../ui";
import { isOwn } from "./MemoContent";

/** What a linked memo is called: its title as the app holds it, else the server's snippet. */
function linkTitle(ref: { name: string; snippet?: string }): string {
  const memo = memoByName(ref.name);
  return (memo ? memoTitle(memo.content, 80) : "") || memoTitle(ref.snippet ?? "", 80) || "Untitled memo";
}

function LinkRows(props: { memo: Memo; refs: { name: string; snippet?: string }[]; removable?: boolean; testID: string }) {
  return (
    <View class={pointer ? "gap-0.5" : "gap-1"}>
      <Each of={props.refs} key={(r) => r.name}>
        {(ref) => (
          <View class="flex-row items-center">
            <ListRow
              label={linkTitle(ref())}
              icon="link"
              chevron={!pointer}
              onPress={() => openMemo(ref().name)}
              testID={`${props.testID}-${ref().name}`}
              class={`flex-1 rounded-(--radius-inner) ${pointer ? "-mx-2" : "-mx-3"}`}
            />
            <If when={props.removable && pointer}>
              <IconButton
                icon="x"
                label="Remove link"
                size="sm"
                tone="muted"
                onPress={() => {
                  setLinked(props.memo, ref().name, false).catch((e) => toastError("Couldn’t remove the link.", describe(e)));
                }}
              />
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}

/** The memos an open memo links to and is linked from. Nothing when there are none. */
export function MemoLinkList(props: { memo: Memo }) {
  const links = () => linksOf(props.memo);
  const backlinks = () => backlinksOf(props.memo);
  return (
    <If when={links().length > 0 || backlinks().length > 0}>
      <View class="gap-4">
        <If when={links().length > 0}>
          <View class="gap-1.5">
            <SectionHeader title={`Links · ${links().length}`} />
            <LinkRows memo={props.memo} refs={links()} removable={isOwn(props.memo)} testID="link" />
          </View>
        </If>
        <If when={backlinks().length > 0}>
          <View class="gap-1.5">
            <SectionHeader title={`Linked from · ${backlinks().length}`} />
            <LinkRows memo={props.memo} refs={backlinks()} testID="backlink" />
          </View>
        </If>
      </View>
    </If>
  );
}

// The picker: one for the app, mounted beside the toasts.

const linking = signal<string | null>(null);

/** Opens the picker that links `memo` to another. */
export function pickLinkFor(memo: string) {
  linking.set(memo);
}

function Picker(props: { memo: string; onClose: () => void }) {
  const text = signal("");
  const settled = signal("");
  effect(() => {
    const value = text();
    const timer = setTimeout(() => settled.set(value), 250);
    return () => clearTimeout(timer);
  });
  // The user's own memos: the newest at rest, matches once something is typed.
  const feed = computed(() => feedFor({ state: "NORMAL", text: settled() }));
  effect(() => feed().ensureLoaded());
  const source = () => memoByName(props.memo);
  const candidates = () => feed().memos().filter((m) => m.name !== props.memo).slice(0, 30);
  const linked = (name: string) => {
    const memo = source();
    return !!memo && linksOf(memo).some((r) => r.name === name);
  };
  const busy = signal(false);
  const choose = async (target: Memo) => {
    const memo = untracked(source);
    if (!memo || untracked(busy)) return;
    busy.set(true);
    try {
      const unlink = linked(target.name);
      await setLinked(memo, target.name, !unlink);
      haptics.notify("success");
      toast({ title: unlink ? "Link removed" : "Memo linked" });
      props.onClose();
    } catch (error) {
      toastError("Couldn’t link the memo.", describe(error));
    } finally {
      busy.set(false);
    }
  };
  return (
    <View class={pointer ? "gap-3" : "flex-1 gap-3"}>
      <SearchField value={text()} onChange={text.set} placeholder="Find a memo by its words" label="Find a memo" autoFocus size="lg" testID="link-search" />
      <Scroll class={pointer ? "max-h-80" : "flex-1"} contentClass="gap-0.5 pb-4" keyboardDismissMode="on-drag">
        <If when={feed().status() === "loading" && candidates().length === 0}>
          <View class="gap-2 p-2">
            <Skeleton class="h-4 w-2/3" />
            <Skeleton class="h-4 w-1/2" />
          </View>
        </If>
        <If when={feed().status() !== "loading" && candidates().length === 0}>
          <Empty icon="search" title="No memos found" description={settled().trim() ? `Nothing you wrote contains “${settled().trim()}”.` : undefined} />
        </If>
        <Each of={candidates()} key={(m) => m.name}>
          {(memo) => (
            <ListRow
              label={memoTitle(memo().content, 80) || "Untitled memo"}
              subtitle={relativeTime(memo().displayTime ?? memo().createTime, now())}
              icon={linked(memo().name) ? "check" : "sticky-note"}
              iconTone={linked(memo().name) ? "primary" : undefined}
              onPress={() => void choose(memo())}
              testID={`link-candidate-${memo().name}`}
              class="rounded-(--radius-inner)"
            />
          )}
        </Each>
      </Scroll>
    </View>
  );
}

/** The picker, when open: a page sheet on phones, a dialog on the desktops. */
export function LinkPickerHost() {
  const close = () => linking.set(null);
  return (
    <If
      when={pointer}
      else={
        <PageSheet open={linking() !== null} onClose={close} label="Link a memo" testID="link-sheet">
          {() => {
            const memo = linking();
            if (!memo) return null;
            return (
              <View class="flex-1 gap-3 px-4 pt-5">
                <View class="min-h-11 flex-row items-center gap-2">
                  <View class="w-12 items-start">
                    <IconButton icon="x" label="Cancel" variant="glass" shape="round" onPress={close} testID="link-cancel" />
                  </View>
                  <Text role="header" class="flex-1 text-center text-[17px] font-semibold text-foreground">Link a memo</Text>
                  <View class="w-12" />
                </View>
                <Picker memo={memo} onClose={close} />
              </View>
            );
          }}
        </PageSheet>
      }
    >
      <Dialog
        open={linking() !== null}
        onOpenChange={(open) => !open && close()}
        title="Link a memo"
        description="The memo you pick shows under this one, and this one under it."
        footer={<Button label="Cancel" variant="secondary" onPress={close} />}
        testID="link-dialog"
      >
        {() => {
          const memo = linking();
          return memo ? <Picker memo={memo} onClose={close} /> : null;
        }}
      </Dialog>
    </If>
  );
}
