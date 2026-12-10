// The desktop sidebar: the app's destinations, the user's tags, and the account. It carries its own background up
// to the window's top edge, with the traffic lights in its first row.

import { keymap, Scroll, Text, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { TITLE_BAR_HEIGHT } from "../components/PageHeader";
import { TagList } from "../components/TagList";
import { closeMemo, type Destination, destination, go, toggleSidebar } from "../nav";
import { areSpacesLoaded, selectedSpace, selectSpace, spaceByName, spaceLabel, spaces } from "../store/spaces";
import { account, currentUser, resolveUrl } from "../store/session";
import { unreadCount } from "../store/inbox";
import { everyoneChosen, othersReadable, showEveryone } from "../store/scope";
import { views, viewTitle } from "../store/views";
import { ViewEmoji } from "../components/SavedViews";
import { Avatar, GlassPanel, Icon, IconButton, type IconName, ListRow, Menu, MenuItem, MenuSeparator, ScopeButton, SectionHeader } from "../ui";

/** The sidebar's inset from the window's edges. */
const INSET = 8;

/** Shows a Space's memos in the current destination; a tag page goes back to the timeline, as its tag belongs to the
 * Space it was chosen in. */
function chooseSpace(name: string | null) {
  const kind = destination().kind;
  // On the memo page, closing it would go back first: go home at once instead.
  if (kind !== "memo") closeMemo();
  if (kind === "tag" || kind === "settings" || kind === "gallery" || kind === "memo" || kind === "day" || kind === "inbox") go({ kind: "home" });
  selectSpace(name);
}

function DestinationRow(props: { to: Destination; label: string; icon: IconName; detail?: string; testID: string }) {
  const current = () => destination().kind === props.to.kind;
  return (
    <ListRow
      label={props.label}
      icon={props.icon}
      detail={props.detail}
      dense
      selected={current()}
      onPress={() => go(props.to)}
      testID={props.testID}
      class="rounded-(--radius-inner)"
    />
  );
}

/** Whose memos the timeline shows outside a Space; the home and search follow it. */
function chooseScope(everyone: boolean) {
  const kind = destination().kind;
  if (kind !== "home" && kind !== "search") go({ kind: "home" });
  showEveryone(everyone);
}

/** The Space the app shows, and the menu that changes it: Mine / Everyone where someone else's memos are readable,
 * then All Spaces and each Space, the chosen ones checked. */
function SpacePicker() {
  const current = () => (selectedSpace() ? spaceByName(selectedSpace()) : undefined);
  const outside = () => (everyoneChosen() && othersReadable() ? "Everyone" : spaces().length > 0 ? "All Spaces" : "Mine");
  return (
    <Menu
      align="start"
      popupWidth="w-56"
      trigger={
        <ScopeButton
          label={current()?.title ?? outside()}
          accessibilityLabel={`Space: ${current()?.title ?? outside()}`}
          leading={
            current()?.icon?.emoji ? (
              <Text class="text-center text-[13px] leading-none" accessibilityElementsHidden>{current()!.icon!.emoji}</Text>
            ) : (
              <Icon name={current() ? "users-round" : outside() === "Everyone" ? "users" : "layers"} size={15} tone="muted" />
            )
          }
          testID="space-picker"
        />
      }
    >
      <If when={othersReadable()}>
        <MenuItem label="Mine" leading={<Icon name="user-round" size={15} tone="muted" />} checked={!everyoneChosen()} onSelect={() => chooseScope(false)} testID="scope-mine" />
        <MenuItem label="Everyone" leading={<Icon name="users" size={15} tone="muted" />} checked={everyoneChosen()} onSelect={() => chooseScope(true)} testID="scope-everyone" />
        <If when={spaces().length > 0}>
          <MenuSeparator />
        </If>
      </If>
      <If when={spaces().length > 0}>
        <MenuItem
          label="All Spaces"
          leading={<Icon name="layers" size={15} tone="muted" />}
          checked={!selectedSpace()}
          onSelect={() => chooseSpace(null)}
          testID="space-all"
        />
        <MenuSeparator />
      </If>
      <Each of={spaces()} key={(s) => s.name}>
        {(space) => (
          <MenuItem
            label={space().title}
            leading={
              space().icon?.emoji ? (
                <Text class="text-center text-[13px] leading-none" accessibilityElementsHidden>{space().icon!.emoji}</Text>
              ) : (
                <Icon name="users-round" size={15} tone="muted" />
              )
            }
            checked={selectedSpace() === space().name}
            onSelect={() => chooseSpace(space().name)}
            testID={`space-${space().name.replace("spaces/", "")}`}
          />
        )}
      </Each>
    </Menu>
  );
}

export function Sidebar() {
  const win = currentWindow();
  const user = () => currentUser();
  return (
    // A floating pane of glass, inset from the window's edges (macOS 26's sidebar), the traffic lights in its top row.
    <View class="w-64 min-w-56 p-2" desktop={{ windowDrag: true }}>
      <GlassPanel class="flex-1 overflow-hidden" accessibilityLabel="Sidebar">
        {/* The traffic lights' row: only the sidebar's own toggle, just after them (Mail, Notes); New Memo is the
            content's command, in its toolbar. */}
        <View
          desktop={{ windowDrag: true }}
          class="flex-row items-center"
          style={{ minHeight: (win.titleBar().height || TITLE_BAR_HEIGHT) - INSET * 2, paddingLeft: Math.max(0, win.titleBar().left - INSET + 10) }}
        >
          <IconButton
            icon="panel-left"
            label="Hide sidebar"
            shape="round"
            tone="muted"
            shortcut={keymap.label("ctrl+mod+s")}
            onPress={toggleSidebar}
            testID="toggle-sidebar"
          />
        </View>
        {/* What the sidebar shows is scoped by one Space, chosen here (Slack's and Craft's switchers): the rows below it
            have a single selection, the current destination. */}
        <If when={(areSpacesLoaded() && spaces().length > 0) || othersReadable()}>
          {/* The scope, set off from the destinations it governs by a hairline. */}
          <View class="gap-2 px-2 pt-1.5">
            <SpacePicker />
            <View accessibilityElementsHidden class="mx-2 h-px bg-sidebar-border" />
          </View>
        </If>
        {/* A little air under the traffic lights (or the Space) before the first destination. */}
        <Scroll class="flex-1" contentClass="gap-5 px-2 pt-2 pb-4">
          <View class="gap-0.5">
            <DestinationRow to={{ kind: "home" }} label="Memos" icon="house" testID="nav-home" />
            <DestinationRow to={{ kind: "search" }} label="Search" icon="search" testID="nav-search" />
            <If when={account()?.kind === "server"}>
              <DestinationRow
                to={{ kind: "inbox" }}
                label="Inbox"
                icon="bell"
                detail={unreadCount() > 0 ? String(unreadCount()) : undefined}
                testID="nav-inbox"
              />
            </If>
            <DestinationRow to={{ kind: "library" }} label="Library" icon="library" testID="nav-library" />
            <DestinationRow to={{ kind: "archive" }} label="Archive" icon="archive" testID="nav-archive" />
          </View>
          <If when={views().length > 0}>
            <View class="gap-1">
              <SectionHeader title="Views" class="px-2" />
              <View class="gap-0.5">
                <Each of={views()} key={(v) => v.name}>
                  {(view) => (
                    <ListRow
                      label={viewTitle(view())}
                      leading={<ViewEmoji view={view()} dense />}
                      dense
                      selected={destination().kind === "view" && (destination() as { view: string }).view === view().name}
                      onPress={() => go({ kind: "view", view: view().name })}
                      testID={`nav-view-${view().name.split("/").pop()}`}
                      class="rounded-(--radius-inner)"
                    />
                  )}
                </Each>
              </View>
            </View>
          </If>
          <If when={areSpacesLoaded()}>
            <View class="gap-1">
              <SectionHeader title="Tags" class="px-2" />
              <TagList dense rowClass="rounded-(--radius-inner)" />
            </View>
          </If>
        </Scroll>
        {/* Set off from the Tags scrolling above it by an inset hairline. */}
        <View class="mx-4 h-px bg-sidebar-border" />
        <View class="p-2">
          <ListRow
            label={user().displayName || user().username}
            selected={destination().kind === "settings"}
            onPress={() => go({ kind: "settings" })}
            leading={<Avatar name={user().displayName || user().username} src={user().avatarUrl ? resolveUrl(user().avatarUrl!) : null} size="sm" />}
            accessory={<Icon name="settings" size={14} tone={destination().kind === "settings" ? "primary" : "faint"} />}
            testID="nav-settings"
            // Room around the avatar, and concentric with the pane's bottom corners: its 24-point radius less the footer's 8-point inset.
            class="rounded-(--radius-card) py-1.5 pl-1.5 pr-2.5"
          />
        </View>
      </GlassPanel>
    </View>
  );
}
