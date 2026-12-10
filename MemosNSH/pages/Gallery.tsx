// Every `ui` component in its variants, sizes and states, in the current appearance: where new components are
// reviewed before features use them (Settings → Component gallery).

import { type JSX, Scroll, signal, Text, View } from "nsh";
import { PAGE_CONTENT_TOP, PageHeader } from "../components/PageHeader";
import {
  Avatar,
  Badge,
  Banner,
  Button,
  type ButtonVariant,
  Card,
  Chip,
  confirm,
  Empty,
  Field,
  IconButton,
  LinkCard,
  ListRow,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  pointer,
  SearchField,
  SectionHeader,
  Segmented,
  Select,
  Separator,
  Skeleton,
  Spinner,
  Switch,
  TextArea,
  toast,
  toastError,
} from "../ui";

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <View class="gap-3">
      <SectionHeader title={props.title} />
      <Card class="gap-4 p-4">{props.children}</Card>
    </View>
  );
}

const variants: ButtonVariant[] = ["primary", "secondary", "outline", "ghost", "danger"];

export function GalleryContent() {
  const text = signal("");
  const query = signal("");
  const area = signal("");
  const on = signal(true);
  const choice = signal<"a" | "b" | "c">("a");
  const picked = signal<"PRIVATE" | "PROTECTED" | "PUBLIC">("PRIVATE");
  const checked = signal(true);
  return (
    <View class="gap-6">
      <Section title="Buttons">
        <Each of={(["sm", "md", "lg"] as const).slice()}>
          {(size) => (
            <View class="flex-row flex-wrap items-center gap-2">
              <Each of={variants}>{(variant) => <Button label={variant()} variant={variant()} size={size()} />}</Each>
            </View>
          )}
        </Each>
        <View class="flex-row flex-wrap items-center gap-2">
          <Button label="With icon" icon="plus" variant="secondary" />
          <Button label="Loading" variant="primary" loading />
          <Button label="Disabled" variant="primary" disabled />
          <Button label="Selected" variant="ghost" selected />
        </View>
        <View class="flex-row flex-wrap items-center gap-1">
          <IconButton icon="pin" label="Pin" />
          <IconButton icon="pencil" label="Edit" variant="secondary" />
          <IconButton icon="pin" label="Pinned" selected />
          <IconButton icon="trash-2" label="Delete" tone="destructive" />
          <IconButton icon="refresh-cw" label="Refreshing" loading />
          <IconButton icon="x" label="Disabled" disabled />
        </View>
      </Section>

      <Section title="Fields">
        <Field label="Server" value={text()} onChange={text.set} placeholder="memos.example.com" help="The address you open Memos at." />
        <Field label="Username" value="" onChange={() => {}} error="Enter your username." />
        <Field label="Read only" value="Can’t change this" onChange={() => {}} disabled />
        <SearchField value={query()} onChange={query.set} placeholder="Search memos" label="Search" />
        <TextArea variant="field" value={area()} onChange={area.set} label="Comment" placeholder="Write a comment…" class="min-h-20" />
      </Section>

      <Section title="Choices">
        <Segmented
          label="Example"
          value={choice()}
          onChange={choice.set}
          options={[
            { value: "a", label: "First" },
            { value: "b", label: "Second" },
            { value: "c", label: "Third" },
          ]}
        />
        <Switch label="A setting" description="Takes effect at once." checked={on()} onChange={on.set} />
        <Switch label="Disabled" checked={false} onChange={() => {}} disabled />
        <Select
          label="Visibility"
          value={picked()}
          onChange={picked.set}
          options={[
            { value: "PRIVATE", label: "Private", icon: "lock" },
            { value: "PROTECTED", label: "Workspace", icon: "users" },
            { value: "PUBLIC", label: "Public", icon: "globe" },
          ]}
          class={pointer ? "w-48" : ""}
        />
      </Section>

      <Section title="Menus and dialogs">
        <View class="flex-row flex-wrap items-center gap-2">
          <Menu trigger={<Button label="Open menu" icon="ellipsis" hasPopup />}>
            <MenuLabel label="Section" />
            <MenuItem label="Pin" icon="pin" shortcut="⇧⌘P" onSelect={() => toast({ title: "Pinned" })} />
            <MenuItem label="Show archived" checked={checked()} onSelect={() => checked.update((c) => !c)} />
            <MenuItem label="Disabled" icon="pencil" disabled onSelect={() => {}} />
            <MenuSeparator />
            <MenuItem label="Delete…" icon="trash-2" destructive onSelect={() => {}} />
          </Menu>
          <Button
            label="Confirm…"
            onPress={() => void confirm({ title: "Delete “Example”?", description: "This can’t be undone.", action: "Delete", destructive: true })}
          />
          <Button label="Toast" onPress={() => toast({ title: "Memo archived", action: { label: "Undo", onPress: () => {} } })} />
          <Button label="Error toast" onPress={() => toastError("Couldn’t save the memo.", "Check your connection and try again.")} />
        </View>
      </Section>

      <Section title="Rows and parts">
        <View class="gap-0.5">
          <ListRow label="Memos" icon="house" selected onPress={() => {}} />
          <ListRow label="Archive" icon="archive" detail="12" onPress={() => {}} />
          <ListRow label="Opens a page" icon="settings" chevron onPress={() => {}} />
          <ListRow label="Sign out" icon="log-out" destructive onPress={() => {}} />
        </View>
        <Separator />
        <View class="flex-row flex-wrap items-center gap-2">
          <Chip label="#work" onPress={() => {}} />
          <Chip label="#selected" selected onPress={() => {}} />
          <Badge label="Pinned" icon="pin" tone="primary" />
          <Badge label="2/3" icon="list-todo" />
          <Avatar name="Mira Chen" size="sm" />
          <Avatar name="Mira Chen" />
          <Avatar name="Mira Chen" size="lg" />
        </View>
        <Separator />
        {/* A link preview: with no picture, the site's letter holds the tile. */}
        <LinkCard title="Memos: an open-source, self-hosted note-taking app" host="github.com" onPress={() => {}} />
        <LinkCard title="A page whose title runs long enough to need a second line, and then some more words besides" host="example.com" onPress={() => {}} />
      </Section>

      <Section title="Feedback">
        <View class="flex-row items-center gap-3">
          <Spinner />
          <Spinner size={24} tone="primary" />
          <Text class="text-sm text-muted-foreground">Loading…</Text>
        </View>
        <View class="gap-2">
          <Skeleton class="h-3 w-1/2" />
          <Skeleton class="h-3 w-full" />
        </View>
        <Banner title="Couldn’t refresh" description="The server took too long to answer." action={<Button label="Retry" size="sm" variant="ghost" />} />
        <Banner tone="info" title="You’re offline" description="Showing memos from your last visit." />
        <Empty icon="sticky-note" title="No memos yet" description="Write your first memo above." action={<Button label="New memo" variant="primary" icon="plus" />} />
      </Section>
    </View>
  );
}

/** The gallery as a desktop page. */
export function Gallery() {
  return (
    <View class="flex-1">
      <Scroll class="flex-1" contentClass="items-center px-6 pb-6" contentStyle={{ paddingTop: PAGE_CONTENT_TOP }}>
        <View class="w-full max-w-2xl">
          <GalleryContent />
        </View>
      </Scroll>
      <PageHeader floating wide scrolled title="Component gallery" />
    </View>
  );
}
