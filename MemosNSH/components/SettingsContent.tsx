// The settings: the account, how the app looks, new memos' defaults, and leaving.

import { appInfo, Text, View } from "nsh";
import type { Visibility } from "../api/types";
import { go } from "../nav";
import { resetMemos } from "../store/memos";
import { account, currentUser, eraseOnDevice, resolveUrl, serverLabel, signOut } from "../store/session";
import {
  type Appearance,
  appearance,
  defaultVisibility,
  expandLongMemos,
  setAppearance,
  setDefaultVisibility,
  setExpandLongMemos,
} from "../store/settings";
import { Avatar, Button, Card, confirm, ListRow, pointer, SectionHeader, Segmented, Select, Separator, Switch } from "../ui";
import { visibilityIcon, visibilityLabel } from "./visibility";

function Group(props: { title: string; children: import("nsh").JSX.Element }) {
  return (
    <View class="gap-2">
      {/* Lines up with the card's inner text (its p-4), not with its edge. */}
      <SectionHeader title={props.title} class="px-4" />
      <Card class="gap-3 p-4">{props.children}</Card>
    </View>
  );
}

export function SettingsContent() {
  const server = () => account()?.kind === "server";
  const user = () => currentUser();

  const leave = async () => {
    if (server()) {
      const ok = await confirm({
        title: "Sign out?",
        description: "Memos stay on the server. Drafts on this device are kept.",
        action: "Sign out",
      });
      if (!ok) return;
    }
    resetMemos();
    await signOut();
  };

  const erase = async () => {
    const ok = await confirm({
      title: "Erase this device’s library?",
      description: "Every memo kept on this device is deleted. This can’t be undone.",
      action: "Erase",
      destructive: true,
    });
    if (!ok) return;
    resetMemos();
    await eraseOnDevice();
  };

  return (
    <View class="gap-6">
      <Group title="Account">
        <View class="flex-row items-center gap-3">
          <Avatar name={user().displayName || user().username} src={user().avatarUrl ? resolveUrl(user().avatarUrl!) : null} size="lg" />
          <View class="flex-1 gap-0.5">
            <Text class="text-base font-semibold text-foreground">{user().displayName || user().username}</Text>
            <Text class="text-sm text-muted-foreground">{server() ? `@${user().username} · ${serverLabel()}` : "On this device"}</Text>
          </View>
        </View>
        <Separator />
        {/* Touch: full-width buttons, stacked. Desktop: side by side. */}
        <View class={pointer ? "flex-row flex-wrap gap-2" : "gap-2"}>
          <Button
            label={server() ? "Sign out…" : "Leave on-device library"}
            icon="log-out"
            variant="secondary"
            onPress={() => void leave()}
            class={pointer ? undefined : "w-full"}
            testID="sign-out"
          />
          <If when={!server()}>
            <Button label="Erase library…" icon="trash-2" variant="danger" onPress={() => void erase()} class={pointer ? undefined : "w-full"} />
          </If>
        </View>
      </Group>

      <Group title="Appearance">
        <Segmented
          label="Appearance"
          value={appearance()}
          onChange={(value: Appearance) => setAppearance(value)}
          options={[
            { value: "system", label: "System", icon: "monitor" },
            { value: "light", label: "Light", icon: "sun" },
            { value: "dark", label: "Dark", icon: "moon" },
          ]}
        />
        <Separator />
        <Switch
          label="Show long memos in full"
          description="Otherwise long memos fold in the timeline."
          checked={expandLongMemos()}
          onChange={setExpandLongMemos}
          testID="expand-long-memos"
        />
      </Group>

      <If when={server()}>
        <Group title="New memos">
          <View class={`gap-2 ${pointer ? "flex-row items-center justify-between" : ""}`}>
            <Text class={`text-foreground ${pointer ? "text-sm" : "text-base"}`}>Who can see them</Text>
            <Select
              label="Who can see new memos"
              value={defaultVisibility()}
              onChange={(v: Visibility) => setDefaultVisibility(v)}
              options={(["PRIVATE", "PROTECTED", "PUBLIC"] as const).map((v) => ({ value: v, label: visibilityLabel[v], icon: visibilityIcon[v] }))}
              class={pointer ? "w-44" : ""}
              testID="default-visibility"
            />
          </View>
        </Group>
      </If>

      <Group title="About">
        <ListRow class="-mx-2" label="Version" icon="sticky-note" detail={`${appInfo().version ?? "1.0.0"} (${appInfo().build ?? 1})`} />
        <Separator />
        <ListRow class="-mx-2" label="Component gallery" icon="book-open" chevron onPress={() => go({ kind: "gallery" })} testID="open-gallery" />
      </Group>
    </View>
  );
}
