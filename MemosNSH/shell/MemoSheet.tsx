// The desktop's open memo: a page over the timeline that shows at once, and goes at once (Esc, ⌘[, its back button,
// the mouse's back button) to show the timeline as it was, scrolled where the user left it. Two fingers on the
// trackpad move it to the right with them, as Safari and Finder go back.
//
// Layers, in the main column: the timeline, a scrim, then the page with a soft shadow at its left edge for when the
// fingers move it.

import { type AnimatedNode, cleanup, effect, keymap, Scroll, signal, View, type ViewRef } from "nsh";
import { MemoActions, MemoDetail } from "../components/MemoDetail";
import { PAGE_CONTENT_TOP, PageHeader } from "../components/PageHeader";
import { READABLE } from "../components/Timeline";
import { closeMemo, finishClosingMemo, type Frame, setMemoDismiss } from "../nav";
import { memoTitle } from "../lib/markdown";
import { memoByName } from "../store/memos";
import { createSwipeBack, GlassBar, IconButton } from "../ui";

/** The scrim's strength over the timeline at its darkest: a hint of depth, not a dim. */
const SCRIM = 0.35;

/** A memo's page: its actions in a floating header, the memo below. The desktop's open memo and its link page. */
export function MemoPageContent(props: { name: string; onBack: () => void; testID?: string }) {
  const memo = () => memoByName(props.name);
  const scrolled = signal(false);
  return (
    <View class="flex-1 bg-background" testID={props.testID}>
      <Scroll
        class="flex-1"
        contentClass="items-center px-6 pb-6"
        // The memo's head sits just under the toolbar's row: no empty band above a short memo.
        contentStyle={{ paddingTop: PAGE_CONTENT_TOP - 4 }}
        onScroll={(e) => scrolled.set(e.offset.y > 1)}
      >
        <View class={`w-full ${READABLE}`}>
          <MemoDetail name={props.name} />
        </View>
      </Scroll>
      <PageHeader
        floating
        scrolled={scrolled()}
        // No title at the top: the memo's own words lead, its day and audience at the head of its paper (Bear, Notes).
        // Once its head scrolls away, the toolbar names it quietly (its first line).
        title={scrolled() && memo() ? memoTitle(memo()!.content, 80) || "Memo" : ""}
        compactTitle
        accessibilityTitle="Memo"
        leading={
          <GlassBar shape="capsule">
            <IconButton icon="chevron-left" label="Back" shortcut="Esc" onPress={props.onBack} testID="memo-page-back" />
          </GlassBar>
        }
        toolbar={
          <If when={memo()}>
            {(m) => (
              <GlassBar shape="capsule">
                <MemoActions memo={m()} />
              </GlassBar>
            )}
          </If>
        }
      />
    </View>
  );
}

/** What the timeline under an open memo binds: the scrim's strength, following the page. */
export interface SheetDepth {
  /** The scrim's opacity. */
  scrim: AnimatedNode;
}

/**
 * The open memo over the main column (`size`: the column's size). It opens and closes without a slide; only a swipe
 * back moves it.
 */
export function MemoSheet(props: {
  name: string;
  size: () => { width: number; height: number };
  /** The timeline's depth while the page shows; null once it left. */
  onDepth: (depth: SheetDepth | null) => void;
}) {
  const width = () => props.size().width;

  /** The column in the window: where swipes start. */
  const area = signal<Frame | null>(null);
  let root: ViewRef | undefined;

  const swipe = createSwipeBack({
    width,
    area,
    onBack: finishClosingMemo,
  });
  // Esc and Back close it at once; a swipe leaves with the fingers.
  cleanup(setMemoDismiss(finishClosingMemo));
  keymap.bind("escape", () => closeMemo(), { when: "notEditing" });
  keymap.bind("mod+[", () => closeMemo(), { when: "notEditing" });

  effect(() => {
    // Across the column's width, as it is now: darkest with the page in, gone with it out.
    const span = Math.max(1, width());
    props.onDepth({ scrim: swipe.offset.interpolate({ inputRange: [0, span], outputRange: [SCRIM, 0], extrapolate: "clamp" }) });
  });
  cleanup(() => props.onDepth(null));

  const measure = () =>
    root?.measure().then((m) => {
      area.set(m ? { x: m.pagePosition.x, y: m.pagePosition.y, width: m.bounds.size.width, height: m.bounds.size.height } : null);
    });

  return (
    <View
      ref={(node) => (root = node)}
      onLayout={() => void measure()}
      class="absolute inset-0"
      testID="memo-sheet"
      onMouseUp={(e) => {
        if (e.button === "back") closeMemo();
      }}
    >
      <View class="absolute inset-0" style={{ transform: [{ translateX: swipe.offset }] }}>
        {/* The page's edge over the timeline as the fingers move it. */}
        <View
          accessibilityElementsHidden
          class="absolute top-0 bottom-0 -left-6 w-6 bg-linear-to-l from-shadow to-shadow/0"
          style={{ pointerEvents: "none" }}
        />
        <MemoPageContent name={props.name} onBack={closeMemo} testID="memo-page" />
      </View>
    </View>
  );
}
