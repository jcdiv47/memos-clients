// The app shell: the window, the saved session, and the shell for the device (desktop workspace or phone stack).
// No page logic lives here.

import { createMotion, effect, mount, platform, untracked, UrlScheme, View } from "nsh";
import { Window } from "nsh/desktop";
import { compose, go, nav, openTag, resetNavigation, search, showMemo } from "./nav";
import { refreshInbox, resetInbox } from "./store/inbox";
import { loadProfile, resetProfile } from "./store/profile";
import { loadScope, resetScope } from "./store/scope";
import { loadViews, resetViews } from "./store/views";
import { closePictureViewer, DocumentViewerHost, PictureViewer } from "./components/Attachments";
import { SignIn } from "./pages/SignIn";
import { LinkPickerHost } from "./components/MemoLinks";
import { ViewEditorHost } from "./components/SavedViews";
import { prefillFromCache, resetMemos } from "./store/memos";
import { loadOutbox } from "./store/outbox";
import { resetLinkPreviews } from "./store/linkPreviews";
import { resetFiles } from "./store/files";
import { loadSpaces, resetSpaces, selectSpace } from "./store/spaces";
import { account, accountKey as currentAccountKey, isRestored, restore } from "./store/session";
import { loadSettings } from "./store/settings";
import { finishSso, isSsoCallback } from "./store/sso";
import { DesktopShell } from "./shell/DesktopShell";
import { MobileShell } from "./shell/MobileShell";
import { duration, Toaster } from "./ui";

/** Opens a `memos://` link: memo/{uid}, new?text=, search?q=, tag/{tag}, archive, space/{id}, settings, inbox,
 * library (and library/{activity|attachments|tags|archived}). */
function openLink(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "memos:") return;
  // `memos://memo/abc`: the host is the first segment.
  let parts: string[];
  try {
    parts = [parsed.host, ...parsed.pathname.split("/")].filter(Boolean).map(decodeURIComponent);
  } catch {
    return; // A malformed escape (`%E0%A4%A`): not a link the app made.
  }
  switch (parts[0]) {
    case "memo":
      if (parts[1]) showMemo(`memos/${parts[1]}`);
      return;
    case "new":
    case "capture":
      compose(parsed.searchParams.get("text") ?? undefined);
      return;
    case "inbox":
      go({ kind: "inbox" });
      return;
    case "library":
      switch (parts[1]) {
        case "attachments":
          go({ kind: "attachments" });
          return;
        case "archived":
          go({ kind: "archive" });
          return;
        case "tags":
          if (platform.desktop) go({ kind: "library" });
          else nav.push({ name: "tags" });
          return;
        default:
          go({ kind: "library" });
          return;
      }
    case "search":
      search(parsed.searchParams.get("q") ?? undefined);
      return;
    case "tag":
      if (parts[1]) openTag(parts[1]);
      return;
    case "archive":
      go({ kind: "archive" });
      return;
    case "space":
      // `memos://space/{id}` shows that Space; `memos://space/all` every Space.
      selectSpace(!parts[1] || parts[1] === "all" ? null : `spaces/${parts[1]}`);
      go({ kind: "home" });
      return;
    case "settings":
      go({ kind: "settings" });
      return;
    default:
      return;
  }
}

function SignedIn() {
  const enter = createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: duration.slow, easing: "easeOut" } });
  return (
    // Opacity only: a transform here would make NSH host every text input's AppKit view at the window's root, over
    // the desktop's open memo.
    <View class="flex-1" style={{ opacity: enter.style.opacity }}>
      {platform.desktop ? <DesktopShell /> : <MobileShell />}
    </View>
  );
}

// Links wait for someone to be signed in: the one that launched the app (which comes as the first `open`), and any
// that came while the sign-in page showed.
let pendingLink: string | null = null;

// The app's wiring, made once with the app: each new account starts at the top, with the last run's timeline shown
// while the first load runs, and links open once someone is signed in.
let shownAccount: string | null = null;
effect(() => {
  const a = account();
  const key = currentAccountKey();
  if (key === shownAccount) return;
  shownAccount = key;
  untracked(() => {
    resetMemos();
    closePictureViewer();
    resetFiles();
    resetSpaces();
    resetInbox();
    resetProfile();
    resetScope();
    resetViews();
    resetLinkPreviews();
    resetNavigation();
    if (a) {
      void prefillFromCache();
      // Changes made offline in an earlier run show, and go to the server.
      void loadOutbox();
      void loadSpaces();
      void loadProfile();
      void loadScope();
      void loadViews();
      void refreshInbox();
      const link = pendingLink;
      pendingLink = null;
      if (link) openLink(link);
    }
  });
});
UrlScheme.on("open", ({ url }) => {
  // A provider's answer to signing in, not a place to go.
  if (isSsoCallback(url)) return void finishSso(url);
  if (untracked(account)) openLink(url);
  else pendingLink = url;
});
void loadSettings();
void restore();

function App() {
  return (
    <View class="flex-1 bg-background">
      <If when={isRestored()}>
        <If when={account()} else={<SignIn />}>
          <SignedIn />
        </If>
      </If>
      <PictureViewer />
      <DocumentViewerHost />
      <If when={account()}>
        <LinkPickerHost />
        <ViewEditorHost />
      </If>
      <Toaster />
    </View>
  );
}

mount(() => <Window id="main">{App}</Window>);
