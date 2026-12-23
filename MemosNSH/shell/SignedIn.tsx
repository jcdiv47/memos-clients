// The app once someone is signed in: the shell for the device, and the sheets any of its pages opens. A module of its
// own that `App` loads with `import()`: on the web the sign-in page then shows without waiting for the timeline's code
// and the Markdown renderer, the largest part of the runtime. On devices it is in the bundle and there at once.

import { createMotion, platform, View } from "nsh";
import { LinkPickerHost } from "../components/MemoLinks";
import { ViewEditorHost } from "../components/SavedViews";
import { duration } from "../ui";
import { DesktopShell } from "./DesktopShell";
import { MobileShell } from "./MobileShell";

export function SignedIn() {
  const enter = createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: duration.slow, easing: "easeOut" } });
  return (
    // Opacity only: a transform here would make NSH host every text input's AppKit view at the window's root, over
    // the desktop's open memo.
    <View class="flex-1" style={{ opacity: enter.style.opacity }}>
      {platform.desktop ? <DesktopShell /> : <MobileShell />}
    </View>
  );
}

/** Linking a memo and editing a saved view, over whichever page asked. */
export function SignedInSheets() {
  return (
    <>
      <LinkPickerHost />
      <ViewEditorHost />
    </>
  );
}
