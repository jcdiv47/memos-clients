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

function Group(props: { title: string; children: import("nsh").JSX.Element; /** More room around a tall row (the account's avatar). */ roomy?: boolean }) {
  return (
    <View class="gap-2">
      {/* Lines up with the card's inner text (its p-4), not with its edge. */}
      <SectionHeader title={props.title} class="px-4" />
      {/* System Settings' groups: a 10-point box, rows on 12-point gaps; looser and rounder on phones. */}
      {/* A form's group is flat (no lift): it is not a thing to press, as a timeline's card is. */}
      <Card class={pointer ? `gap-2 rounded-(--radius-inner) border-card-border px-4 shadow-none ${props.roomy ? "py-3.5" : "py-2"}` : "gap-3 p-4"}>{props.children}</Card>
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
    <View class={pointer ? "gap-5" : "gap-6"}>
      <Group title="Account" roomy>
        <View class={pointer ? "flex-row items-center gap-3" : "gap-3"}>
          <View class="flex-1 flex-row items-center gap-3">
            <Avatar name={user().displayName || user().username} src={user().avatarUrl ? resolveUrl(user().avatarUrl!) : null} size="lg" />
            <View class="flex-1 gap-0.5">
              <Text class={`font-semibold text-foreground ${pointer ? "text-[15px]" : "text-base"}`}>{user().displayName || user().username}</Text>
              <Text class={`text-muted-foreground ${pointer ? "text-xs" : "text-sm"}`}>{server() ? `@${user().username} · ${serverLabel()}` : "On this device"}</Text>
            </View>
          </View>
          <If when={!pointer}>
            <Separator />
          </If>
          {/* Desktop: beside the account, at the row's end. Touch: full-width buttons, stacked. */}
          <View class={pointer ? "flex-row gap-2" : "gap-2"}>
            <Button
              label={server() ? "Sign out…" : "Leave on-device library"}
              icon={pointer ? undefined : "log-out"}
              variant="secondary"
              onPress={() => void leave()}
              class={pointer ? undefined : "w-full"}
              testID="sign-out"
            />
            <If when={!server()}>
              <Button label="Erase library…" icon="trash-2" variant="danger" onPress={() => void erase()} class={pointer ? undefined : "w-full"} />
            </If>
          </View>
        </View>
      </Group>

      <Group title="Appearance">
        <View class={pointer ? "flex-row items-center justify-between gap-4" : "gap-2"}>
          <If when={pointer}>
            <Text class={`text-foreground ${pointer ? "text-[13px]" : "text-base"}`}>Theme</Text>
          </If>
          <Segmented
            label="Appearance"
            value={appearance()}
            onChange={(value: Appearance) => setAppearance(value)}
            options={[
              { value: "system", label: "System", icon: "monitor" },
              { value: "light", label: "Light", icon: "sun" },
              { value: "dark", label: "Dark", icon: "moon" },
            ]}
            class={pointer ? "w-68" : undefined}
          />
        </View>
        <Separator quiet />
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
            <Text class={`text-foreground ${pointer ? "text-[13px]" : "text-base"}`}>Default visibility</Text>
            <Select
              label="Who can see new memos"
              value={defaultVisibility()}
              onChange={(v: Visibility) => setDefaultVisibility(v)}
              options={(["PRIVATE", "PROTECTED", "PUBLIC"] as const).map((v) => ({ value: v, label: visibilityLabel[v], icon: visibilityIcon[v] }))}
              class={pointer ? "w-40" : ""}
              testID="default-visibility"
            />
          </View>
        </Group>
      </If>

      <Group title="About">
        <ListRow class="-mx-2" label="Version" icon={pointer ? undefined : "info"} detail={`${appInfo().version ?? "1.0.0"} (${appInfo().build ?? 1})`} />
      </Group>

      {/* For whoever builds the app: development builds only. */}
      <If when={appInfo().development}>
        <Group title="Developer">
          <ListRow class="-mx-2" label="Component gallery" icon={pointer ? undefined : "wrench"} chevron onPress={() => go({ kind: "gallery" })} testID="open-gallery" />
        </Group>
      </If>
    </View>
  );
}
