// The Library: what the user has written over time (a heatmap of the last six months, the streak, the totals) and the
// ways into everything else they keep: their files, their tags, the archive.

import { createMotion, resource, Text, View } from "nsh";
import { activeDays, heatmap, streak } from "../lib/activity";
import { dayBounds } from "../lib/filters";
import { dayTitle } from "../lib/time";
import { go, nav } from "../nav";
import { now } from "../store/clock";
import { describe, refreshTags, tags } from "../store/memos";
import { account, backend } from "../store/session";
import {
  Banner,
  Button,
  Card,
  duration,
  Empty,
  haptics,
  Heatmap,
  type HeatmapDay,
  HeatmapLegend,
  Icon,
  type IconName,
  ListRow,
  pointer,
  SectionHeader,
  Separator,
  Skeleton,
} from "../ui";
import { Attachments } from "./Attachments";
import { SavedViewsGroup } from "./SavedViews";
import { viewsSupported } from "../store/views";

/** A local day's title ("Monday, December 7"). */
export function dayName(day: string): string {
  const bounds = dayBounds(day);
  return bounds ? dayTitle(new Date(bounds.start).toISOString()) : day;
}

function Stat(props: { value: string; label: string; icon: IconName; testID?: string }) {
  return (
    <View class="flex-1 gap-1" testID={props.testID}>
      <View class="flex-row items-center gap-1.5">
        <Icon name={props.icon} size={pointer ? 13 : 15} tone="muted" />
        <Text class={`text-muted-foreground ${pointer ? "text-xs" : "text-[13px]"}`}>{props.label}</Text>
      </View>
      <Text class={`font-semibold text-foreground tabular-nums ${pointer ? "text-xl" : "text-2xl"}`}>{props.value}</Text>
    </View>
  );
}

export function LibraryContent() {
  const activity = resource(
    () => backend(),
    async (source) => (source ? source.activity() : { created: [], total: 0 }),
  );
  void refreshTags();
  const weeks = () => heatmap(activity()?.created ?? [], new Date(now()));
  const days = () => activity()?.created ?? [];
  const server = () => account()?.kind === "server";
  const rise = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: duration.base, easing: "easeOut" } });
  const openDay = (day: HeatmapDay) => {
    haptics.selection();
    go({ kind: "day", day: day.day });
  };
  return (
    <View class="gap-5">
      <If when={activity.state() === "errored"}>
        <Banner
          title="Couldn’t load your activity"
          description={describe(activity.error())}
          action={<Button label="Retry" size="sm" variant="ghost" onPress={() => void activity.refetch()} />}
        />
      </If>
      <View class="gap-2">
        <SectionHeader title="Activity" class="px-4" />
        <Card class="gap-4 p-4" grouped={!pointer}>
          <If
            when={activity.state() === "ready"}
            else={
              <View class="gap-3">
                <Skeleton class="h-6 w-1/2" />
                <Skeleton class="h-24 w-full" />
              </View>
            }
          >
            <View class="gap-4" style={rise.style}>
              <View class="flex-row gap-4">
                <Stat value={String(activity()?.total ?? 0)} label="Memos" icon="sticky-note" testID="stat-memos" />
                <Stat value={String(activeDays(days()))} label="Days written" icon="calendar" testID="stat-days" />
                <Stat value={String(streak(days(), new Date(now())))} label="Day streak" icon="flame" testID="stat-streak" />
              </View>
              <Heatmap
                weeks={weeks()}
                describeDay={(d) => `${dayName(d.day)}: ${d.count} ${d.count === 1 ? "memo" : "memos"}`}
                onPressDay={openDay}
                testID="heatmap"
              />
              <View class="flex-row items-center justify-between">
                <Text class="text-xs text-muted-foreground">Last six months</Text>
                <View class="flex-row items-center gap-1.5">
                  <Text class="text-xs text-muted-foreground">Less</Text>
                  <HeatmapLegend />
                  <Text class="text-xs text-muted-foreground">More</Text>
                </View>
              </View>
            </View>
          </If>
        </Card>
      </View>

      <View class="gap-2">
        <SectionHeader title="Collections" class="px-4" />
        <Card class={pointer ? "gap-0.5 p-1.5" : "px-4 py-1"} grouped={!pointer}>
          <If when={server()}>
            <ListRow label="Files" icon="paperclip" chevron onPress={() => go({ kind: "attachments" })} testID="library-files" class={pointer ? "" : "-mx-3"} />
            <Separator quiet class={pointer ? "" : "ml-8.5 -mr-4"} />
          </If>
          {/* The desktop's sidebar lists the tags itself. */}
          <If when={!pointer}>
            <ListRow
              label="Tags"
              icon="hash"
              detail={tags().length > 0 ? String(tags().length) : undefined}
              chevron
              onPress={() => nav.push({ name: "tags" })}
              testID="library-tags"
              class="-mx-3"
            />
            <Separator quiet class="ml-8.5 -mr-4" />
          </If>
          <ListRow label="Archive" icon="archive" chevron onPress={() => go({ kind: "archive" })} testID="library-archive" class={pointer ? "" : "-mx-3"} />
        </Card>
      </View>

      <If when={viewsSupported()}>
        <SavedViewsGroup />
      </If>
    </View>
  );
}

/** Every file the user attached to a memo, newest first: pictures as thumbnails, other files by name. */
export function AttachmentsContent() {
  const files = resource(
    () => backend(),
    async (source) => (source ? source.listAttachments() : []),
  );
  return (
    <View class="gap-4">
      <If when={files.state() === "pending"}>
        <View class="flex-row gap-2">
          <Skeleton class="size-20" />
          <Skeleton class="size-20" />
          <Skeleton class="size-20" />
        </View>
      </If>
      <If when={files.state() === "errored"}>
        <Empty
          icon="circle-alert"
          title="Couldn’t load your files"
          description={describe(files.error())}
          action={<Button label="Try again" variant="secondary" onPress={() => void files.refetch()} />}
        />
      </If>
      <If when={files.state() === "ready" && (files() ?? []).length === 0}>
        <Empty icon="paperclip" title="No files yet" description="Pictures and files you attach to memos gather here." />
      </If>
      <If when={files.state() === "ready" && (files() ?? []).length > 0}>
        <Text class="px-1 text-sm text-muted-foreground tabular-nums">{`${(files() ?? []).length} ${(files() ?? []).length === 1 ? "file" : "files"}`}</Text>
        <Attachments attachments={files() ?? []} />
      </If>
    </View>
  );
}
