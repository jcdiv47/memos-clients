// The user's preferences, kept on the device.

import { setColorScheme, signal, Storage, untracked } from "nsh";
import type { Visibility } from "../api/types";
import { backend } from "./session";

export type Appearance = "system" | "light" | "dark";


interface Settings {
  appearance: Appearance;
  defaultVisibility: Visibility;
  /** The timeline's cards show long memos whole instead of folding them. */
  expandLongMemos: boolean;
}

const KEY = "settings";
const defaults: Settings = { appearance: "system", defaultVisibility: "PRIVATE", expandLongMemos: false };
const settings = signal<Settings>(defaults);

function apply(next: Settings) {
  setColorScheme(next.appearance);
}

/** Reads the saved preferences and applies the appearance. */
export async function loadSettings(): Promise<void> {
  const saved = await Storage.getItem(KEY);
  if (!saved) return;
  try {
    const next = { ...defaults, ...(JSON.parse(saved) as Partial<Settings>) };
    settings.set(next);
    apply(next);
  } catch {
    // A damaged entry keeps the defaults.
  }
}

function update(change: Partial<Settings>) {
  const next = { ...settings(), ...change };
  settings.set(next);
  apply(next);
  void Storage.setItem(KEY, JSON.stringify(next));
}

/** Light, dark, or the system's (tracked). */
export const appearance = () => settings().appearance;
export const setAppearance = (value: Appearance) => update({ appearance: value });

/** Who can read a new memo unless the composer says otherwise (tracked). */
export const defaultVisibility = () => settings().defaultVisibility;
/** Sets the default here and, signed in to a server, on the account there (the web's "Default memo visibility"), so
 * every client starts new memos alike. */
export function setDefaultVisibility(value: Visibility) {
  update({ defaultVisibility: value });
  untracked(backend)?.setDefaultVisibility(value).catch(() => undefined);
}
/** Takes the server's default, read at sign-in. */
export function adoptDefaultVisibility(value: Visibility) {
  if (untracked(settings).defaultVisibility !== value) update({ defaultVisibility: value });
}

/** Whether long memos show whole in the timeline (tracked). */
export const expandLongMemos = () => settings().expandLongMemos;
export const setExpandLongMemos = (value: boolean) => update({ expandLongMemos: value });
