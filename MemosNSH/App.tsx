// The app shell: the window, the saved session, and the shell for the device (desktop workspace or phone stack).
// No page logic lives here.

import { createMotion, effect, mount, platform, untracked, UrlScheme, View } from "nsh";
import { Window } from "nsh/desktop";
import { compose, go, openMemo, openTag, resetNavigation, search } from "./nav";
import { SignIn } from "./pages/SignIn";
import { prefillFromCache, resetMemos } from "./store/memos";
import { loadSpaces, resetSpaces, selectSpace } from "./store/spaces";
import { account, isRestored, restore } from "./store/session";
import { loadSettings } from "./store/settings";
import { DesktopShell } from "./shell/DesktopShell";
import { MobileShell } from "./shell/MobileShell";
import { duration, Toaster } from "./ui";

/** Opens a `memos://` link: memo/{uid}, new, search?q=, tag/{tag}, archive, space/{id}, settings. */
function openLink(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "memos:") return;
  // `memos://memo/abc`: the host is the first segment.
  const parts = [parsed.host, ...parsed.pathname.split("/")].filter(Boolean).map(decodeURIComponent);
  switch (parts[0]) {
    case "memo":
      if (parts[1]) openMemo(`memos/${parts[1]}`);
      return;
    case "new":
    case "capture":
      compose();
      return;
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
    <View class="flex-1" style={enter.style}>
      {platform.desktop ? <DesktopShell /> : <MobileShell />}
    </View>
  );
}

// The app's wiring, made once with the app: each new account starts at the top, with the last run's timeline shown
// while the first load runs, and links open once someone is signed in.
let accountKey: string | null = null;
effect(() => {
  const a = account();
  const key = a ? (a.kind === "server" ? `${a.session.server}|${a.session.user.name}` : "local") : null;
  if (key === accountKey) return;
  accountKey = key;
  untracked(() => {
    resetMemos();
    resetSpaces();
    resetNavigation();
    if (a) {
      void prefillFromCache();
      void loadSpaces();
      const launchedWith = UrlScheme.url();
      if (launchedWith) openLink(launchedWith);
    }
  });
});
UrlScheme.on("open", ({ url }) => {
  if (untracked(account)) openLink(url);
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
      <Toaster />
    </View>
  );
}

mount(() => <Window id="main">{App}</Window>);
