// Whose memos the timeline shows outside a Space: the user's own (Mine), or everyone's they can read (Everyone), as
// the iOS app's title menu chooses. The choice is kept per account, and offered only where someone else's memos are
// readable: on a server of one, Everyone would show the same timeline.

import { batch, signal, Storage, untracked } from "nsh";
import { account, backend } from "./session";

const everyone = signal(false);
const readable = signal(false);

/** Whether anyone else's memos are readable, so the Mine / Everyone choice is offered (tracked). */
export const othersReadable = () => readable();
/** The user chose Everyone (tracked); see `everyoneShown` for what the timeline does. */
export const everyoneChosen = () => everyone();
/** The timeline shows everyone's memos (tracked): chosen, and someone else's are readable. */
export const everyoneShown = () => everyone() && readable();

function key(): string | null {
  const a = untracked(account);
  return a?.kind === "server" ? `timeline.everyone.${a.session.server}.${a.session.user.name}` : null;
}

let generation = 0;

/** Reads the kept choice and whether anyone else's memos are readable (after signing in). */
export async function loadScope(): Promise<void> {
  const mine = ++generation;
  const source = untracked(backend);
  const storageKey = key();
  if (!source || !storageKey) return;
  const saved = await Storage.getItem(storageKey);
  if (mine !== generation) return;
  if (saved === "1") everyone.set(true);
  try {
    const others = await source.othersReadable();
    if (mine === generation) readable.set(others);
  } catch {
    // Unknown: the choice stays hidden, the timeline the user's own.
  }
}

/** Shows everyone's memos (true) or the user's own (false) outside a Space. */
export function showEveryone(value: boolean) {
  everyone.set(value);
  const storageKey = key();
  if (!storageKey) return;
  if (value) void Storage.setItem(storageKey, "1");
  else void Storage.removeItem(storageKey);
}

/** Forgets the choice (signing out). */
export function resetScope() {
  generation += 1;
  batch(() => {
    everyone.set(false);
    readable.set(false);
  });
}
