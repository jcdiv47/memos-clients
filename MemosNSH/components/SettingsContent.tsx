// The settings: the account, how the app looks, new memos' defaults, and leaving.

import { appInfo, network, Text, View } from "nsh";
import type { Visibility } from "../api/types";
import { go, nav } from "../nav";
import { AccessTokensContent } from "./AccessTokens";
import { resetMemos } from "../store/memos";
import { memoTitle } from "../lib/markdown";
import { clearOutbox, discardChange, flush, isSyncing, lastSyncError, pendingCount, refusedChanges } from "../store/outbox";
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
import { Avatar, Button, Card, confirm, glideNextLayout, ListRow, pointer, SectionHeader, Segmented, Select, Separator, Spinner, Switch } from "../ui";
import { visibilityIcon, visibilityLabel, visibilitySymbol } from "./visibility";

function Group(props: { title?: string; children: import("nsh").JSX.Element; /** More room around a tall row (the account's avatar). */ roomy?: boolean; /** A line under the group, muted. */ footer?: string }) {
  return (
    <View class="gap-2">
      {/* Lines up with the card's inner text (its p-4), not with its edge. */}
      <If when={props.title}>
        <SectionHeader title={props.title!} class="px-4" />
      </If>
      {/* System Settings' groups: a 10-point box, rows on 12-point gaps on the desktop. On phones an inset-grouped list:
          full-width rows at least 44 points tall, a hairline between them. */}
      {/* A form's group is flat (no lift): it is not a thing to press, as a timeline's card is. */}
      <Card class={pointer ? `gap-2 rounded-(--radius-inner) border-card-border px-4 shadow-none ${props.roomy ? "py-3.5" : "py-2"}` : "px-4 py-1"} grouped={!pointer}>{props.children}</Card>
      <If when={props.footer}>
        <Text class={`px-4 text-muted-foreground ${pointer ? "text-xs" : "text-[13px] leading-snug"}`}>{props.footer}</Text>
      </If>
    </View>
  );
}

/** Between the rows of a phone's group: a hairline from the text's edge to the card's. */
function RowRule(props: { inset?: boolean }) {
  return <Separator quiet class={`-mr-4 ${props.inset ? "ml-8.5" : ""}`} />;
}

export function SettingsContent() {
  const server = () => account()?.kind === "server";
  const user = () => currentUser();

  const leave = async () => {
    if (server()) {
      const waiting = pendingCount();
      const ok = await confirm({
        title: "Sign out?",
        description:
          waiting > 0
            ? `${waiting === 1 ? "1 change hasn’t" : `${waiting} changes haven’t`} uploaded yet and will be lost. Memos on the server stay there.`
            : "Memos stay on the server. Drafts on this device are kept.",
        action: "Sign out",
        destructive: waiting > 0,
      });
      if (!ok) return;
      await clearOutbox();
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

  if (!pointer) return <PhoneSettings server={server()} leave={() => void leave()} erase={() => void erase()} />;

  return (
    <View class="gap-5">
      <Group title="Account" roomy>
        <View class="flex-row items-center gap-3">
          <View class="flex-1 flex-row items-center gap-3">
            <Avatar name={user().displayName || user().username} src={user().avatarUrl ? resolveUrl(user().avatarUrl!) : null} size="lg" />
            <View class="flex-1 gap-0.5">
              <Text class="font-semibold text-foreground text-[15px]">{user().displayName || user().username}</Text>
              <Text class="text-muted-foreground text-xs">{server() ? `@${user().username} · ${serverLabel()}` : "On this device"}</Text>
            </View>
          </View>
          {/* Beside the account, at the row's end. */}
          <View class="flex-row gap-2">
            <Button label={server() ? "Sign out…" : "Leave on-device library"} variant="secondary" onPress={() => void leave()} testID="sign-out" />
            <If when={!server()}>
              <Button label="Erase library…" icon="trash-2" variant="danger" onPress={() => void erase()} />
            </If>
          </View>
        </View>
      </Group>

      <Group title="Appearance">
        <View class="flex-row items-center justify-between gap-4">
          <Text class="text-foreground text-[13px]">Theme</Text>
          <AppearancePicker class="w-68" />
        </View>
        <Separator quiet />
        <LongMemosSwitch />
      </Group>

      <If when={server()}>
        <Group title="New memos">
          <View class="gap-2 flex-row items-center justify-between">
            <Text class="text-foreground text-[13px]">Default visibility</Text>
            <VisibilityPicker class="w-40" />
          </View>
        </Group>
      </If>

      <If when={server()}>
        <SyncGroup />
      </If>

      <If when={server()}>
        <View class="gap-2">
          <SectionHeader title="Access tokens" class="px-4" />
          <AccessTokensContent />
        </View>
      </If>

      <Group title="About">
        <ListRow class="-mx-2" label="Version" detail={version()} />
      </Group>

      {/* For whoever builds the app: development builds only. */}
      <If when={appInfo().development}>
        <Group title="Developer">
          <ListRow class="-mx-2" label="Component gallery" chevron onPress={() => go({ kind: "gallery" })} testID="open-gallery" />
        </Group>
      </If>
    </View>
  );
}

/** What waits for the server (the outbox): how many changes, the ones it refused with a way to drop each, and a way to
 * send them now. */
function SyncGroup() {
  const footer = () =>
    !network().online ? "Offline. Changes to your memos upload when you reconnect." : (lastSyncError() ?? undefined);
  const row = pointer ? "-mx-2" : "-mx-3";
  return (
    <Group title="Sync" footer={footer()}>
      <ListRow class={row} label="Waiting to upload" detail={String(pendingCount())} testID="sync-waiting" />
      <Each of={refusedChanges()} key={(item) => item.change.id}>
        {(item) => (
          <>
            {pointer ? <Separator quiet /> : <RowRule />}
            <View class={`gap-1 ${pointer ? "py-1" : "py-2.5"}`} testID={`sync-refused-${item().change.memo}`}>
              <Text class={`truncate text-foreground ${pointer ? "text-[13px]" : "text-[15px]"}`}>
                {(item().memo && memoTitle(item().memo!.content, 60)) || "A memo"}
              </Text>
              <Text class={`text-destructive ${pointer ? "text-xs" : "text-[13px]"}`}>{item().change.failure ?? ""}</Text>
              <View class="flex-row pt-1">
                <Button
                  label="Discard this change"
                  variant="danger"
                  size="sm"
                  onPress={() => {
                    glideNextLayout();
                    void discardChange(item().change.id);
                  }}
                  testID={`sync-discard-${item().change.memo}`}
                />
              </View>
            </View>
          </>
        )}
      </Each>
      {pointer ? <Separator quiet /> : <RowRule />}
      <ListRow
        class={row}
        label="Sync now"
        icon="refresh-cw"
        accessory={isSyncing() ? <Spinner size={16} /> : undefined}
        onPress={() => {
          if (network().online && !isSyncing()) void flush();
        }}
        testID="sync-now"
      />
    </Group>
  );
}

const version = () => `${appInfo().version ?? "1.0.0"} (${appInfo().build ?? 1})`;

function AppearancePicker(props: { track?: "deep"; class?: string }) {
  return (
    <Segmented
      track={props.track}
      label="Appearance"
      value={appearance()}
      onChange={(value: Appearance) => setAppearance(value)}
      options={[
        // The device's own appearance: a phone on phones, a display on the desktops.
        { value: "system", label: "System", icon: pointer ? "monitor" : "smartphone" },
        { value: "light", label: "Light", icon: "sun" },
        { value: "dark", label: "Dark", icon: "moon" },
      ]}
      class={props.class}
    />
  );
}

function LongMemosSwitch(props: { /** Phones say it in the group's footer, as iOS Settings explains a row. */ bare?: boolean }) {
  return (
    <Switch
      label="Show long memos in full"
      description={props.bare ? undefined : "Otherwise long memos fold in the timeline."}
      checked={expandLongMemos()}
      onChange={setExpandLongMemos}
      testID="expand-long-memos"
    />
  );
}

function VisibilityPicker(props: { variant?: "field" | "ghost"; rowLabel?: string; class?: string }) {
  return (
    <Select
      label="Who can see new memos"
      rowLabel={props.rowLabel}
      variant={props.variant}
      value={defaultVisibility()}
      onChange={(v: Visibility) => setDefaultVisibility(v)}
      options={(["PRIVATE", "PROTECTED", "PUBLIC"] as const).map((v) => ({ value: v, label: visibilityLabel[v], icon: visibilityIcon[v], symbol: visibilitySymbol[v] }))}
      class={props.class}
      testID="default-visibility"
    />
  );
}

/** Settings on a phone: an inset-grouped list as iOS Settings draws it, every row a full-width 44-point target. */
function PhoneSettings(props: { server: boolean; leave: () => void; erase: () => void }) {
  const user = () => currentUser();
  return (
    <View class="gap-5">
      {/* The account card speaks for itself: no title over it. */}
      <Group>
        <View class="flex-row items-center gap-3 py-3">
          <Avatar name={user().displayName || user().username} src={user().avatarUrl ? resolveUrl(user().avatarUrl!) : null} size="lg" />
          <View class="flex-1 gap-0.5">
            <Text class="text-lg font-semibold text-foreground">{user().displayName || user().username}</Text>
            <Text class="truncate text-sm text-muted-foreground">{props.server ? `@${user().username} · ${serverLabel()}` : "Memos kept on this device"}</Text>
          </View>
        </View>
      </Group>

      {/* The appearance choice stands on the page under its title: a segmented control is its own surface, and a card
          around it would box a capsule in a box. */}
      <View class="gap-2">
        <SectionHeader title="Appearance" class="px-4" />
        <AppearancePicker track="deep" />
      </View>

      {/* How memos show and start, one group: a hairline between its rows. */}
      <Group title="Memos" footer={props.server ? "Long memos fold in the timeline unless they show in full. Each new memo starts with the default visibility; change it as you write." : "Long memos fold in the timeline unless they show in full."}>
        <LongMemosSwitch bare />
        <If when={props.server}>
          <RowRule />
          <VisibilityPicker variant="ghost" rowLabel="Default visibility" />
        </If>
      </Group>

      <If when={props.server}>
        <SyncGroup />
      </If>

      <If when={props.server}>
        <Group>
          <ListRow class="-mx-3" label="Access tokens" icon="key-round" chevron onPress={() => nav.push({ name: "tokens" })} testID="open-tokens" />
        </Group>
      </If>

      {/* For whoever builds the app: development builds only. */}
      <If when={appInfo().development}>
        <Group title="Developer">
          <ListRow class="-mx-3" label="Component gallery" chevron onPress={() => go({ kind: "gallery" })} testID="open-gallery" />
        </Group>
      </If>

      {/* Leaving, on its own at the foot, in red: as iOS's Sign Out. */}
      <Card grouped class="mt-2 px-4 py-1">
        <ListRow class="-mx-3" centered label={props.server ? "Sign out" : "Leave on-device library"} destructive onPress={props.leave} testID="sign-out" />
        <If when={!props.server}>
          <RowRule />
          <ListRow class="-mx-3" centered label="Erase library…" destructive onPress={props.erase} />
        </If>
      </Card>
      {/* The version, quietly at the foot (iOS apps' Settings), not a group of one row. */}
      <Text class="-mt-2 text-center text-xs text-muted-foreground tabular-nums">{`Memos ${version()}`}</Text>
    </View>
  );
}
