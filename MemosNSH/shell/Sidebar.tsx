// The desktop sidebar: the app's destinations, the user's tags, and the account. It carries its own background up
// to the window's top edge, with the traffic lights in its first row.

import { keymap, Scroll, Text, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { TITLE_BAR_HEIGHT } from "../components/PageHeader";
import { TagList } from "../components/TagList";
import { closeMemo, compose, type Destination, destination, go, toggleSidebar } from "../nav";
import { areSpacesLoaded, selectedSpace, selectSpace, spaces } from "../store/spaces";
import { currentUser, resolveUrl, serverLabel } from "../store/session";
import { Avatar, GlassPanel, Icon, IconButton, type IconName, ListRow, SectionHeader } from "../ui";

/** The sidebar's inset from the window's edges. */
const INSET = 8;

/** Shows a Space's memos in the current destination; a tag page goes back to the timeline, as its tag belongs to the
 * Space it was chosen in. */
function chooseSpace(name: string | null) {
  const kind = destination().kind;
  // On the memo page, closing it would go back first: go home at once instead.
  if (kind !== "memo") closeMemo();
  if (kind === "tag" || kind === "settings" || kind === "gallery" || kind === "memo") go({ kind: "home" });
  selectSpace(name);
}

function DestinationRow(props: { to: Destination; label: string; icon: IconName; testID: string }) {
  return (
    <ListRow
      label={props.label}
      icon={props.icon}
      selected={destination().kind === props.to.kind}
      onPress={() => go(props.to)}
      testID={props.testID}
      class="rounded-(--radius-inner)"
    />
  );
}

export function Sidebar() {
  const win = currentWindow();
  const user = () => currentUser();
  return (
    // A floating pane of glass, inset from the window's edges (macOS 26's sidebar), the traffic lights in its top row.
    <View class="w-64 min-w-56 p-2" desktop={{ windowDrag: true }}>
      <GlassPanel class="flex-1 overflow-hidden" accessibilityLabel="Sidebar">
        <View
          desktop={{ windowDrag: true }}
          class="flex-row items-center justify-end px-2.5"
          style={{ minHeight: (win.titleBar().height || TITLE_BAR_HEIGHT) - INSET * 2, paddingLeft: win.titleBar().left }}
        >
          <IconButton icon="panel-left" label="Hide sidebar" shape="round" shortcut={keymap.label("ctrl+mod+s")} onPress={toggleSidebar} testID="toggle-sidebar" />
          <View class="flex-1" />
          {/* Round, so its wash keeps clear of the pane's rounded corner. */}
          <IconButton icon="square-pen" label="New memo" shape="round" shortcut={keymap.label("mod+n")} onPress={compose} testID="new-memo" />
        </View>
        <Scroll class="flex-1" contentClass="gap-5 px-2 pb-4">
          <View class="gap-0.5">
            <DestinationRow to={{ kind: "home" }} label="Memos" icon="house" testID="nav-home" />
            <DestinationRow to={{ kind: "search" }} label="Search" icon="search" testID="nav-search" />
            <DestinationRow to={{ kind: "archive" }} label="Archive" icon="archive" testID="nav-archive" />
          </View>
          {/* Spaces and Tags come in together once the Spaces are known (from the last run's list at once), so the
              Spaces arriving never push the Tags down. */}
          <If when={areSpacesLoaded()}>
            <If when={spaces().length > 0}>
              <View class="gap-1" accessibilityLabel="Spaces">
                <SectionHeader title="Spaces" class="px-2" />
                <View class="gap-0.5">
                  <ListRow
                    label="All Spaces"
                    icon="layers"
                    selected={!selectedSpace()}
                    onPress={() => chooseSpace(null)}
                    testID="space-all"
                    class="rounded-(--radius-inner)"
                  />
                  <Each of={spaces()} key={(s) => s.name}>
                    {(space) => (
                      <ListRow
                        label={space().title}
                        leading={
                          space().icon?.emoji ? (
                            <Text class="w-4 text-center text-sm" accessibilityElementsHidden>{space().icon!.emoji}</Text>
                          ) : (
                            <Icon name="users-round" tone="muted" />
                          )
                        }
                        selected={selectedSpace() === space().name}
                        onPress={() => chooseSpace(space().name)}
                        testID={`space-${space().name.replace("spaces/", "")}`}
                        class="rounded-(--radius-inner)"
                      />
                    )}
                  </Each>
                </View>
              </View>
            </If>
            <View class="gap-1">
              <SectionHeader title="Tags" class="px-2" />
              <TagList rowClass="rounded-(--radius-inner)" />
            </View>
          </If>
        </Scroll>
        <View class="border-t border-sidebar-border/60 p-2">
          <ListRow
            label={user().displayName || user().username}
            detail={serverLabel()}
            selected={destination().kind === "settings"}
            onPress={() => go({ kind: "settings" })}
            leading={<Avatar name={user().displayName || user().username} src={user().avatarUrl ? resolveUrl(user().avatarUrl!) : null} size="sm" />}
            testID="nav-settings"
            // Concentric with the pane's bottom corners: its 24-point radius less the footer's 8-point inset.
            class="rounded-(--radius-card)"
          />
        </View>
      </GlassPanel>
    </View>
  );
}
