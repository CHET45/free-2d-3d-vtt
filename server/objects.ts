// The objects of the running scene as the world keeps them: the state file, the revisions of each object and the memory
// of the last notice per caster and ability. Revisions of objects never come from the table's counter: a number drawn
// from one counter for everything would tell a player how much changed out of sight, so every object counts
// its own changes, once for the game master's view and once for what everybody else gets.

import type { Id, ObjectsFile, SceneObject } from '../shared/model.ts';
import { objectsPrinter } from '../shared/stable-json.ts';
import { objectLevel, viewObject } from '../shared/view.ts';
import type { Actor, ObjectLevel } from '../shared/view.ts';

/** What a scene nobody touched holds; such a scene has no file until something is stored. */
export function emptyObjects(scene: string): ObjectsFile {
  return { scene, block: true, seq: 0, objects: [], undo: [], redo: [] };
}

/**
 * One printer for the size check of every change and the write of the state file: an element printed for the check is
 * not printed again for the write, and the elements a change did not touch are printed by neither.
 */
const printer = objectsPrinter();
// a file is never changed once made, so its printed length is measured once
const printed = new WeakMap<ObjectsFile, number>();

/** The text of the state file, the same as `printObjects` gives. */
export function objectsText(f: ObjectsFile): string {
  return printer.text(f);
}

/** Bytes of the file as `printObjects` writes it. */
export function printedBytes(f: ObjectsFile): number {
  let n = printed.get(f);
  if (n === undefined) {
    n = printer.bytes(f);
    printed.set(f, n);
  }
  return n;
}

/** Everybody below the game master sees the same projection of an object: no level of an object depends on a name. */
const ANYONE: Actor = { role: 'spectator' };
const GM: Actor = { role: 'gm' };

/** The JSON of what `who` gets of the record, revision aside; null for nothing. */
function projection(o: SceneObject | undefined, who: Actor): string | null {
  if (o === undefined) return null;
  const level = objectLevel(who, o);
  return level === null ? null : JSON.stringify(viewObject(o, 0, level));
}

interface Counters { gm: number; gmLast: string | null; players: number; playersLast: string | null }

export interface ObjectsState {
  /** Do not mutate. */
  get(): ObjectsFile;
  object(id: Id): SceneObject | undefined;
  /** Replaces the file and notes a revision for every id whose projection changed at some level. */
  set(next: ObjectsFile, touched: Iterable<Id>): void;
  /** 'absent' and 'public' share the players' counter; 0 for an id nobody was ever sent. */
  rev(id: Id, level: ObjectLevel): number;
  head(): { block: boolean; handsOff?: true; seq: number; undo: string | null; redo: string | null };
  /** Length of the file as last printed. */
  bytes(): number;
}

export function objectsState(initial: ObjectsFile): ObjectsState {
  let file = initial;
  let index = new Map(file.objects.map((o) => [o.id, o]));
  // an id that goes keeps its counters, so a record that comes back under it never repeats a tag a socket holds
  const book = new Map<Id, Counters>();
  const note = (id: Id) => {
    const o = index.get(id);
    const c = book.get(id) ?? { gm: 0, gmLast: null, players: 0, playersLast: null };
    const gm = projection(o, GM);
    if (gm !== c.gmLast) {
      if (gm !== null) c.gm++;
      c.gmLast = gm;
    }
    const players = projection(o, ANYONE);
    if (players !== c.playersLast) {
      if (players !== null) c.players++;
      c.playersLast = players;
    }
    book.set(id, c);
  };
  for (const o of file.objects) note(o.id);
  return {
    get: () => file,
    object: (id) => index.get(id),
    set(next, touched) {
      file = next;
      index = new Map(next.objects.map((o) => [o.id, o]));
      for (const id of new Set(touched)) note(id);
    },
    rev(id, level) {
      const c = book.get(id);
      if (c === undefined) return 0;
      return level === 'gm' ? c.gm : c.players;
    },
    head() {
      const undo = file.undo.length === 0 ? null : file.undo[file.undo.length - 1].label;
      const redo = file.redo.length === 0 ? null : file.redo[file.redo.length - 1].label;
      return { block: file.block, ...(file.handsOff === true ? { handsOff: true as const } : {}), seq: file.seq, undo, redo };
    },
    bytes: () => printedBytes(file),
  };
}

const NOTICE_GAP_MS = 60_000;
const notices = new WeakMap<object, Map<string, number>>();

/**
 * Whether the game master may be told again that a zone of this caster's ability was not left: at most once a minute per
 * character and ability, so that a player who repeats the cast fills no screen. Remembers `now` when it answers true.
 */
export function noticeDue(world: object, char: Id | null, ability: Id, now: number): boolean {
  let last = notices.get(world);
  if (!last) notices.set(world, (last = new Map()));
  const key = `${char ?? ''}\u{0}${ability}`;
  const at = last.get(key);
  if (at !== undefined && now - at < NOTICE_GAP_MS && now >= at) return false;
  last.set(key, now);
  return true;
}
