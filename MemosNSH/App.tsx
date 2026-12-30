// The app shell: the window, the saved session, and the shell for the device (desktop workspace or phone stack).
// No page logic lives here.

import { effect, mount, platform, signal, untracked, UrlScheme, View } from "nsh";
import { Application, currentWindow, Window } from "nsh/desktop";
import { compose, go, nav, openTag, resetNavigation, search, showMemo } from "./nav";
import { refreshInbox, resetInbox } from "./store/inbox";
import { loadProfile, resetProfile } from "./store/profile";
import { loadScope, resetScope } from "./store/scope";
import { loadViews, resetViews } from "./store/views";
import { closePictureViewer, DocumentViewerHost, PictureViewer } from "./components/Attachments";
import { SignIn } from "./pages/SignIn";
import { prefillFromCache, resetMemos } from "./store/memos";
import { loadOutbox } from "./store/outbox";
import { resetLinkPreviews } from "./store/linkPreviews";
import { resetFiles } from "./store/files";
import { loadSpaces, resetSpaces, selectSpace } from "./store/spaces";
import { account, accountKey as currentAccountKey, isRestored, restore } from "./store/session";
import { loadSettings } from "./store/settings";
import { finishSso, isSsoCallback } from "./store/sso";
import { ConfirmHost, Spinner, Toaster } from "./ui";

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

/** The signed-in app (`shell/SignedIn`), once it is here: at once on devices, a download on the web, which begins with
 * the app and is asked for again while it fails. */
const signedInApp = signal<typeof import("./shell/SignedIn") | null>(null);
const RETRY_MS = 3000;
function loadSignedInApp() {
  import("./shell/SignedIn").then(signedInApp.set, () => setTimeout(loadSignedInApp, RETRY_MS));
}
loadSignedInApp();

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

/** On a Mac the app outlives its window: closing it hides it, with the draft and the place in it, until the Dock or a
 * link asks for the app again. */
const hidesOnClose = platform.os === "macos";

function App() {
  if (hidesOnClose) {
    const win = currentWindow();
    win.on("closePress", () => win.hide());
    Application.on("reopen", () => win.focus());
  }
  return (
    <View class="flex-1 bg-background">
      <If when={isRestored()}>
        <If when={account()} else={<SignIn />}>
          {/* A condition of its own: `If` runs a function child once, so one that read the module would never see it
              arrive after the saved session. */}
          <If
            when={signedInApp()}
            else={
              <View class="flex-1 items-center justify-center">
                <Spinner />
              </View>
            }
          >
            {(app) => {
              const { SignedIn } = app();
              return <SignedIn />;
            }}
          </If>
        </If>
      </If>
      <PictureViewer />
      <DocumentViewerHost />
      <If when={account() && signedInApp()}>
        {(app) => {
          const { SignedInSheets } = app();
          return <SignedInSheets />;
        }}
      </If>
      <ConfirmHost />
      <Toaster />
    </View>
  );
}

mount(() => (
  <Window id="main" closeOnPress={!hidesOnClose}>
    {App}
  </Window>
));
