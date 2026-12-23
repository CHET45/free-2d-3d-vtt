// What a thing remembers of the hands it went through (the Core of the Core chase): marks on its holder now and the
// figurines that held it before. Generic: no scene names. The server keeps it on every change of the carrier, in the
// same journal step as the change, so an undo gives both back together. Pure: no three, no DOM, no Node.

import type { Id, ObjectMemo, ObjectsFile, SceneObject } from '../../../model.ts';

export const MEMO = {
  /** The most marks a holder carries; the scene's rules say what happens at the last one. */
  MARKS: 3,
  /** How many past holders it remembers. */
  PAST: 2,
} as const;

/** The figurine that holds it: its carrier when that is a figurine; null on the ground, on a thing, or in flight to nobody. */
export function holderOf(o: Pick<SceneObject, 'carrier'>): Id | null {
  return o.carrier !== undefined && o.carrier.kind === 'token' ? o.carrier.id : null;
}

/**
 * What `next` remembers after `was` became it: a figurine that let it go goes to the front of `past` (once, newest
 * first, at most MEMO.PAST); a new figurine holder starts at 0 marks; on the ground or on a thing the marks stay as
 * they were (the scene's rules say the marks stop, not that they go). Unchanged holder: unchanged memo.
 */
export function rememberHolders(was: ObjectMemo, from: Id | null, to: Id | null): ObjectMemo {
  if (from === to) return was;
  let past = was.past;
  if (from !== null) past = [from, ...past.filter((x) => x !== from)].slice(0, MEMO.PAST);
  const marks = to !== null ? 0 : was.marks;
  return { marks, past };
}

/** `next` with the memo of every remembering thing brought up to its change of holder since `prev`. */
export function remembered(prev: ObjectsFile, next: ObjectsFile): ObjectsFile {
  if (prev === next) return next;
  const before = new Map(prev.objects.map((o) => [o.id, o]));
  let changed = false;
  const objects = next.objects.map((o) => {
    const now = o.traits['jjk.memo'];
    if (now === undefined) return o;
    const b = before.get(o.id);
    if (b === undefined) return o;
    const was = b.traits['jjk.memo'];
    // a correction by hand this very change wins
    if (was !== undefined && (was.marks !== now.marks || was.past.join() !== now.past.join())) return o;
    const memo = rememberHolders(now, holderOf(b), holderOf(o));
    if (memo === now) return o;
    changed = true;
    return { ...o, traits: { ...o.traits, 'jjk.memo': memo } };
  });
  return changed ? { ...next, objects } : next;
}

/** Whether `to` taking it now is a figurine it remembers (the scene's rules: an ejection at once). */
export function remembers(o: Pick<SceneObject, 'traits'>, to: Id): boolean {
  return o.traits['jjk.memo']?.past.includes(to) ?? false;
}
