// What the account's server says about how memos behave: the emoji offered for reactions, the tags whose memos are
// hidden until revealed, and the visibility new memos start with. Read once per sign-in; each keeps its last value
// when the server cannot answer.

import { batch, signal, untracked } from "nsh";
import type { Memo, Visibility } from "../api/types";
import { matchesTag } from "../lib/markdown";
import { same } from "../lib/same";
import { DEFAULT_REACTIONS } from "./backend";
import { backend } from "./session";
import { adoptDefaultVisibility } from "./settings";

const reactions = signal<string[]>(DEFAULT_REACTIONS, { equals: same });
const sensitive = signal<string[]>([], { equals: same });
const revealed = signal<ReadonlySet<string>>(new Set());

/** The emoji offered for reactions (tracked). */
export const reactionChoices = () => reactions();

/** Whether a tag hides its memos: its name is a sensitive tag's (or under one), or matches one as a pattern. */
export function isSensitiveTag(tag: string, rules: readonly string[]): boolean {
  for (const rule of rules) {
    if (matchesTag(tag, rule)) return true;
    try {
      if (new RegExp(`^(?:${rule})$`, "u").test(tag)) return true;
    } catch {
      // Not a pattern: the name alone counted.
    }
  }
  return false;
}

/** Whether a memo shows as "Sensitive" until revealed: one of its tags hides its memos (tracked). */
export function isHidden(memo: Memo): boolean {
  const rules = sensitive();
  if (rules.length === 0 || revealed().has(memo.name)) return false;
  return (memo.tags ?? []).some((tag) => isSensitiveTag(tag, rules));
}

/** Shows a hidden memo for the rest of the session. */
export function reveal(name: string) {
  revealed.update((set) => new Set([...set, name]));
}

let generation = 0;

/** Reads the account's settings from its server (after signing in). */
export async function loadProfile(): Promise<void> {
  const source = untracked(backend);
  const mine = ++generation;
  if (!source || source.kind !== "server") return;
  const [choices, tags, visibility] = await Promise.all([
    source.reactionChoices().catch(() => DEFAULT_REACTIONS),
    source.sensitiveTags().catch(() => [] as string[]),
    source.defaultVisibility().catch(() => null as Visibility | null),
  ]);
  if (mine !== generation) return;
  batch(() => {
    reactions.set(choices);
    sensitive.set(tags);
  });
  if (visibility) adoptDefaultVisibility(visibility);
}

/** Forgets the account's settings (signing out). */
export function resetProfile() {
  generation += 1;
  batch(() => {
    reactions.set(DEFAULT_REACTIONS);
    sensitive.set([]);
    revealed.set(new Set());
  });
}
