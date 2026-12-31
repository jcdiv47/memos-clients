// Personal access tokens: long-lived keys for scripts and other apps, listed with when they were made, used and end,
// made with a description and a lifetime (the secret shown once, to copy), and revoked.

import { batch, Clipboard, effect, resource, signal, Text, untracked, View } from "nsh";
import type { AccessToken } from "../api/types";
import { relativeTime } from "../lib/time";
import { now } from "../store/clock";
import { describe } from "../store/memos";
import { backend } from "../store/session";
import { Button, Card, confirm, Empty, Field, FormSheet, haptics, IconButton, ListRow, pointer, Select, Separator, Skeleton, toast, toastError } from "../ui";

type Lifetime = "0" | "30" | "90" | "365";
const LIFETIMES: { value: Lifetime; label: string }[] = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "0", label: "Never expires" },
];

/** A token's second line: when it was last used, and when it ends (what decides whether to revoke it; when it was
 * made would push the end off a phone's line). */
export function tokenDetail(token: AccessToken, at: number): string {
  const parts: string[] = [];
  parts.push(token.lastUseTime ? `Used ${relativeTime(token.lastUseTime, at)}` : "Never used");
  if (!token.expireTime) parts.push("Never expires");
  else {
    const ends = Date.parse(token.expireTime);
    parts.push(!Number.isNaN(ends) && ends <= at ? "Expired" : `Expires ${relativeTime(token.expireTime, at).replace(/ ago$/, "")}`);
  }
  return parts.join(" · ");
}

/** The account's tokens and the way to make one. On the desktop's settings it sits in a group; on phones it is a page. */
export function AccessTokensContent() {
  const tokens = resource(
    () => backend(),
    async (source) => (source ? source.listAccessTokens() : []),
  );
  const creating = signal(false);
  const revoke = async (token: AccessToken) => {
    const ok = await confirm({
      title: `Revoke “${token.description || "this token"}”?`,
      description: "Scripts and apps using it stop working at once. This can’t be undone.",
      action: "Revoke",
      destructive: true,
    });
    if (!ok) return;
    try {
      await untracked(backend)?.deleteAccessToken(token.name);
      haptics.notify("success");
      await tokens.refetch();
    } catch (error) {
      toastError("Couldn’t revoke the token.", describe(error));
    }
  };
  const list = () => tokens() ?? [];
  return (
    <View class="gap-2">
      <Card class={pointer ? "gap-0.5 rounded-(--radius-inner) border-card-border p-1.5 shadow-none" : "px-4 py-1"} grouped={!pointer}>
        <If when={tokens.state() === "pending" && list().length === 0}>
          <View class="gap-2 p-2">
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-3 w-2/3" />
          </View>
        </If>
        <If when={tokens.state() === "errored"}>
          <Empty
            icon="circle-alert"
            title="Couldn’t load your tokens"
            description={describe(tokens.error())}
            action={<Button label="Try again" variant="secondary" onPress={() => void tokens.refetch()} />}
          />
        </If>
        <Each of={list()} key={(t) => t.name}>
          {(token) => (
            <>
              <ListRow
                label={token().description || "Access token"}
                subtitle={tokenDetail(token(), now())}
                icon="key-round"
                accessory={<IconButton icon="trash-2" label={`Revoke ${token().description || "token"}`} tone="muted" onPress={() => void revoke(token())} testID={`revoke-${token().name.split("/").pop()}`} />}
                class={pointer ? "" : "-mx-3"}
              />
              <Separator quiet class={pointer ? "" : "ml-8.5 -mr-4"} />
            </>
          )}
        </Each>
        <ListRow label="New access token…" icon="plus" iconTone="primary" onPress={() => creating.set(true)} testID="new-token" class={pointer ? "" : "-mx-3"} />
      </Card>
      <Text class={`px-4 text-muted-foreground ${pointer ? "text-xs" : "text-[13px] leading-snug"}`}>
        A token signs a script or another app in as you, with the Memos API. Keep it secret; revoke one you no longer use.
      </Text>
      <NewTokenDialog
        open={creating()}
        onClose={() => creating.set(false)}
        onCreated={() => void tokens.refetch()}
      />
    </View>
  );
}

/** Making a token: its description and lifetime, then its secret, shown this once to copy. */
function NewTokenDialog(props: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const description = signal("");
  const lifetime = signal<Lifetime>("90");
  const busy = signal(false);
  const secret = signal<string | null>(null);
  // Each opening starts a new token.
  effect(() => {
    if (!props.open) return;
    untracked(() =>
      batch(() => {
        description.set("");
        lifetime.set("90");
        secret.set(null);
      }),
    );
  });
  const create = async () => {
    const source = untracked(backend);
    if (!source || untracked(busy) || !untracked(description).trim()) return;
    busy.set(true);
    try {
      const made = await source.createAccessToken(untracked(description).trim(), Number(untracked(lifetime)));
      haptics.notify("success");
      secret.set(made.secret);
      props.onCreated();
    } catch (error) {
      toastError("Couldn’t make the token.", describe(error));
    } finally {
      busy.set(false);
    }
  };
  const copy = () => {
    const value = untracked(secret);
    if (!value) return;
    void Clipboard.writeText(value).then(() => toast({ title: "Token copied" }));
  };
  const made = () => secret() !== null;
  return (
    <FormSheet
      open={props.open}
      onClose={props.onClose}
      title={made() ? "Token created" : "New access token"}
      description={made() ? "This is the only time its secret shows. Copy it somewhere safe." : "A script or app signs in as you with it."}
      commitLabel={made() ? "Done" : "Create"}
      onCommit={made() ? props.onClose : () => void create()}
      commitOnly={made()}
      busy={busy()}
      disabled={!made() && !description().trim()}
      testID="token-dialog"
      commitTestID={made() ? "token-done" : "token-create"}
      cancelTestID="token-cancel"
    >
      <If
        when={made()}
        else={
          <View class="gap-3">
            <Field
              label="Description"
              value={description()}
              onChange={description.set}
              placeholder="Shortcuts on my Mac"
              autoFocus
              returnKeyType="done"
              onSubmit={() => void create()}
              testID="token-description"
            />
            <View class="flex-row items-center justify-between gap-3">
              <Text class={`text-foreground ${pointer ? "text-[13px]" : "text-base"}`}>Expires</Text>
              <Select label="When it expires" value={lifetime()} options={LIFETIMES} onChange={lifetime.set} class={pointer ? "w-40" : undefined} testID="token-lifetime" />
            </View>
          </View>
        }
      >
        <View class="gap-3">
          <View selectable class="rounded-(--radius-inner) bg-well px-3 py-2.5">
            <Text class={`font-mono text-foreground ${pointer ? "text-sm" : "text-[15px]"}`} testID="token-secret">{secret() ?? ""}</Text>
          </View>
          <View class="flex-row">
            <Button label="Copy" icon="copy" variant="secondary" onPress={copy} testID="token-copy" />
          </View>
        </View>
      </If>
    </FormSheet>
  );
}
