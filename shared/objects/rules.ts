// The objects of a scene as pure transitions over the state file. No three, no DOM, no Node. Every function returns a
// new ObjectsFile, or the same object when nothing changed; none of them journals: the operations call `record` first.

import { LIMITS } from '../limits.ts';
import type { Id, ObjectBody, ObjectsFile, SceneObject, StepCounter, TokenPlace, UndoStep, Wreck } from '../model.ts';
import type { ObjectInit, ObjectPatch, RestInit, WreckInit } from '../protocol.ts';
import { undoStepBytes } from '../stable-json.ts';
import { hpOf, originOf, withHp, withTrait } from './legacy.ts';
import { isRest, mechOf, stepTo, withState } from './mech.ts';
import { movedBack } from './motion.ts';
import { misfit, patchedTraits, viewTraits } from './traits/index.ts';
import { JJK_TRAIT_IDS } from './traits/jjk/index.ts';

/** 0 when hpMax <= 0 or hp >= hpMax; 1 when hp * 2 > hpMax; else 2. */
export function wearOf(hp: number, hpMax: number): 0 | 1 | 2 {
  if (hpMax <= 0 || hp >= hpMax) return 0;
  return hp * 2 > hpMax ? 1 : 2;
}

export type ObjectState = 'intact' | 'damaged' | 'destroyed';

/** 'destroyed' with a wreck; else 'damaged' when wearOf is not 0; else 'intact'. */
export function stateOf(o: Pick<SceneObject, 'traits' | 'wreck'>): ObjectState {
  if (o.wreck !== null) return 'destroyed';
  const h = hpOf(o);
  return wearOf(h.hp, h.hpMax) === 0 ? 'intact' : 'damaged';
}

/** A prism lying on the floor lower than this is a platform: figurines stand on it and are not stopped by it. */
const PLATFORM_HEIGHT = 0.6;
/** How long a step stays open for the patches and the falling pieces that belong to it. */
const JOIN_MS = 10_000;

/** The defaults of 3.3 that depend on the body: what stops figurines, and what they stand on. */
export function bodyDefaults(body: ObjectBody): { solid: boolean; walk: boolean } {
  if (body.kind === 'zone') return { solid: false, walk: false };
  if (body.kind === 'shape' && body.shape.kind === 'prism' && body.shape.axis === 'y' && body.shape.h < PLATFORM_HEIGHT) {
    return { solid: false, walk: true };
  }
  return { solid: true, walk: false };
}

const builtByScene = (body: ObjectBody) => body.kind === 'piece';
const isModel = (body: ObjectBody) => body.kind === 'shape' && body.shape.kind === 'model';

const piecesIn = (objects: readonly SceneObject[]) => objects.reduce((n, o) => n + (o.wreck?.pieces.length ?? 0), 0);

/** The file with one record replaced. */
function replaced(f: ObjectsFile, next: SceneObject): ObjectsFile {
  return { ...f, objects: f.objects.map((o) => (o.id === next.id ? next : o)) };
}

/** JSON with the keys of every object sorted: equal values give equal text whatever order their keys came in. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x !== null && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : x));
}
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

export function addObjects(f: ObjectsFile, items: ObjectInit[], ids: Id[], now: number): ObjectsFile | 'limit' {
  const added: SceneObject[] = [];
  const taken = new Set(f.objects.map((o) => o.id));
  let next = 0;
  for (const item of items) {
    const piece = item.body.kind === 'piece';
    const id = piece ? item.id : ids[next++];
    // a piece adopted twice at once, by two screens or twice in one request, is one record
    if (id === undefined || (piece && taken.has(id))) continue;
    taken.add(id);
    const defaults = bodyDefaults(item.body);
    const name = item.name;
    const note = item.note ?? '';
    const solid = item.solid ?? defaults.solid;
    const walk = item.walk ?? defaults.walk;
    added.push({
      id, body: item.body, tpl: item.tpl ?? null, base: builtByScene(item.body) ? { name, note, solid, walk } : null,
      name, note, gmNotes: item.gmNotes ?? '', p: [item.p[0], item.p[1], item.p[2]], ry: item.ry ?? 0, s: item.s ?? 1,
      hidden: item.hidden ?? false, gone: false, solid, walk, since: now, wreck: null,
      // each behaviour made fresh: a mechanism stands in its first state from now
      traits: patchedTraits(undefined, item.traits ?? {}, now) ?? {},
    });
  }
  if (added.length === 0) return f;
  const objects = [...f.objects, ...added];
  if (objects.length > LIMITS.objects) return 'limit';
  if (objects.filter((o) => o.body.kind === 'zone').length > LIMITS.zones) return 'limit';
  if (objects.filter((o) => isModel(o.body)).length > LIMITS.objectModels) return 'limit';
  return { ...f, objects };
}

export function patchObject(f: ObjectsFile, id: Id, set: ObjectPatch, now: number): ObjectsFile | 'not-found' | 'bad-input' {
  const o = f.objects.find((x) => x.id === id);
  if (o === undefined) return 'not-found';
  const kind = o.body.kind;
  if (set.body !== undefined && (set.body.kind !== kind || builtByScene(o.body))) return 'bad-input';
  if (set.gone !== undefined && !builtByScene(o.body)) return 'bad-input';
  if (set.traits !== undefined && misfit(set.traits, o.body) !== null) return 'bad-input';
  if (set.body !== undefined && isModel(set.body) && !isModel(o.body) && f.objects.filter((x) => isModel(x.body)).length >= LIMITS.objectModels) {
    return 'bad-input';
  }
  const next: SceneObject = { ...o };
  if (set.name !== undefined) next.name = set.name;
  if (set.note !== undefined) next.note = set.note;
  if (set.gmNotes !== undefined) next.gmNotes = set.gmNotes;
  if (set.p !== undefined) next.p = [set.p[0], set.p[1], set.p[2]];
  if (set.ry !== undefined) next.ry = set.ry;
  if (set.s !== undefined) next.s = set.s;
  if (set.hidden !== undefined) next.hidden = set.hidden;
  if (set.gone !== undefined) next.gone = set.gone;
  if (set.solid !== undefined) next.solid = set.solid;
  if (set.walk !== undefined) next.walk = set.walk;
  if (set.body !== undefined) next.body = set.body;
  if (set.traits !== undefined) next.traits = patchedTraits(o.traits, set.traits, now) ?? {};
  // a pose set by hand ends the story of the last timed move, and takes the thing off whatever carried it
  if ((set.p !== undefined || set.ry !== undefined) && (next.p[0] !== o.p[0] || next.p[1] !== o.p[1] || next.p[2] !== o.p[2] || next.ry !== o.ry)) {
    delete next.motion;
    delete next.carrier;
  }
  if (next.gone) next.hidden = false;
  if (o.hidden && !next.hidden) next.since = now;
  return same(next, o) ? f : replaced(f, next);
}

export function removeObjects(f: ObjectsFile, ids: readonly Id[]): ObjectsFile {
  const objects = f.objects.filter((o) => !ids.includes(o.id));
  return objects.length === f.objects.length ? f : { ...f, objects };
}

/** The behaviours a scene file declares for a piece: a mechanism at rest (checked apart), its stops, its JJK marks. */
const FROM_SCENE = new Set(['door', 'lever', 'states', 'route', 'origin', ...JJK_TRAIT_IDS]);

/**
 * Whether a record of a piece says nothing a player could see beyond what the scene file says (4.3). false for
 * every other body. Hit points at their maximum, durability, `shatter` and the notes of the game master do not count:
 * they are his.
 */
export function isPristine(record: SceneObject): boolean {
  if (record.body.kind !== 'piece') return false;
  const o = record;
  const base = o.base;
  const hp = hpOf(o);
  const m = mechOf(o);
  return base !== null && !o.hidden && !o.gone
    && o.p[0] === 0 && o.p[1] === 0 && o.p[2] === 0 && o.ry === 0 && o.s === 1
    && wearOf(hp.hp, hp.hpMax) === 0 && o.wreck === null
    && o.name === base.name && o.note === base.note && o.solid === base.solid && o.walk === base.walk
    && (m === undefined || isRest(m.mech, m.state))
    // a piece that came back by a timed move plays that move on players' pages too, and one that rides follows its carrier
    && o.motion === undefined && o.carrier === undefined
    // a behaviour players get that the scene file does not declare (an effect, who may do what, a shown stash); a trap
    // or a closed stash is the GM's alone and keeps the piece untouched in their eyes
    && Object.keys(viewTraits(o.traits, o) ?? {}).every((id) => FROM_SCENE.has(id));
}

const wreckFrom = (w: WreckInit, at: number, hpBefore: number | null): Wreck => ({ at, hpBefore, colors: [...w.colors], pieces: [...w.pieces] });

export function breakObject(f: ObjectsFile, id: Id, hp: number | undefined, wreck: WreckInit, at: number): ObjectsFile | 'not-found' | 'limit' {
  const o = f.objects.find((x) => x.id === id);
  if (o === undefined) return 'not-found';
  if (o.wreck !== null) return f;
  if (piecesIn(f.objects) + wreck.pieces.length > LIMITS.pieces) return 'limit';
  const h = hpOf(o);
  const hpBefore = h.hpMax === 0 ? null : h.hp;
  const after = hp ?? (h.hpMax > 0 ? 0 : h.hp);
  return replaced(f, { ...withHp(o, { hp: after }), wreck: wreckFrom(wreck, at, hpBefore) });
}

/** New resting poses for the named pieces; `ids`: the objects that changed. */
export function restPieces(f: ObjectsFile, items: readonly RestInit[]): { file: ObjectsFile; ids: Id[] } {
  let file = f;
  const ids: Id[] = [];
  for (const item of items) {
    const o = file.objects.find((x) => x.id === item.id);
    if (o === undefined) continue;
    const wreck = o.wreck;
    if (wreck === null) continue;
    let changed = false;
    const pieces = wreck.pieces.map((p, i) => {
      const rest = item.pieces.find((r) => r.i === i);
      if (rest === undefined || (same(rest.p, p.p) && same(rest.q, p.q))) return p;
      changed = true;
      return { ...p, p: [rest.p[0], rest.p[1], rest.p[2]] as typeof p.p, q: [rest.q[0], rest.q[1], rest.q[2], rest.q[3]] as typeof p.q };
    });
    if (!changed) continue;
    file = replaced(file, { ...o, wreck: { ...wreck, pieces } });
    if (!ids.includes(o.id)) ids.push(o.id);
  }
  return { file, ids };
}

export function mendObject(f: ObjectsFile, id: Id): ObjectsFile | 'not-found' {
  const o = f.objects.find((x) => x.id === id);
  if (o === undefined) return 'not-found';
  if (o.wreck === null) return f;
  const before = o.wreck.hpBefore;
  return replaced(f, { ...withHp(o, { hp: before !== null && before > 0 ? before : hpOf(o).hpMax }), wreck: null });
}

export function sweepWrecks(f: ObjectsFile, ids: readonly Id[] | null): ObjectsFile {
  const swept = (w: Wreck | null) => (w === null || w.pieces.length === 0 ? w : { ...w, pieces: [] });
  let changed = false;
  const objects = f.objects.map((o) => {
    if (ids !== null && !ids.includes(o.id)) return o;
    if (o.wreck === null || o.wreck.pieces.length === 0) return o;
    changed = true;
    return { ...o, wreck: swept(o.wreck) };
  });
  return changed ? { ...f, objects } : f;
}

export function restoreObjects(f: ObjectsFile, ids: readonly Id[]): ObjectsFile {
  let changed = false;
  const objects: SceneObject[] = [];
  for (const o of f.objects) {
    if (!ids.includes(o.id)) {
      objects.push(o);
    } else if (builtByScene(o.body)) {
      changed = true;
    } else if (o.wreck === null && hpOf(o).hp === hpOf(o).hpMax) {
      objects.push(o);
    } else {
      changed = true;
      objects.push({ ...withHp(o, { hp: hpOf(o).hpMax }), wreck: null });
    }
  }
  return changed ? { ...f, objects } : f;
}

export function resetObjects(f: ObjectsFile, scope: 'scene' | 'all'): ObjectsFile {
  const objects = scope === 'all' ? [] : f.objects.filter((o) => !builtByScene(o.body));
  return objects.length === f.objects.length ? f : { ...f, objects };
}

/**
 * Counters after the turn moved: `passed(o)` is how many times the turn came to the anchor of that object (5.4), negative
 * going back. `out`: the zones whose counter reached zero or below, removed from `file`; `ids`: the zones whose counter
 * moved and that still stand.
 */
export function tickRounds(f: ObjectsFile, passed: (o: SceneObject) => number): { file: ObjectsFile; ids: Id[]; out: Id[] } {
  const ids: Id[] = [];
  const out: Id[] = [];
  const objects: SceneObject[] = [];
  for (const o of f.objects) {
    const rounds = o.traits.lasting;
    if (o.body.kind !== 'zone' || rounds === undefined) {
      objects.push(o);
      continue;
    }
    const n = passed(o);
    const left = Math.min(rounds.left - n, rounds.of);
    if (left <= 0) {
      out.push(o.id);
    } else if (left !== rounds.left) {
      ids.push(o.id);
      objects.push(withTrait(o, 'lasting', { left, of: rounds.of }));
    } else {
      objects.push(o);
    }
  }
  return { file: ids.length === 0 && out.length === 0 ? f : { ...f, objects }, ids, out };
}

/** Zones left by the named casts whose `since` is later than `now`: removed; `ids`: what went. */
export function dropPending(f: ObjectsFile, casts: readonly Id[], now: number): { file: ObjectsFile; ids: Id[] } {
  const ids = f.objects.filter((o) => {
    const cast = originOf(o).cast;
    return o.body.kind === 'zone' && cast !== null && casts.includes(cast.id) && o.since > now;
  }).map((o) => o.id);
  return { file: ids.length === 0 ? f : { ...f, objects: f.objects.filter((o) => !ids.includes(o.id)) }, ids };
}

// ── The journal ──────────────────────────────────────────────────────────────

// a step is never changed once made, so its size is measured once
const sizes = new WeakMap<UndoStep, number>();

function bytesOf(step: UndoStep): number {
  let n = sizes.get(step);
  if (n === undefined) {
    n = undoStepBytes(step);
    sizes.set(step, n);
  }
  return n;
}

/**
 * N8: at most `objectUndo` steps in each list and `objectUndoBytes` in both, as `printObjects` writes them. The oldest
 * steps go: those of the list named `first` before those of the other.
 */
export function fitJournal(undo: readonly UndoStep[], redo: readonly UndoStep[], first: 'undo' | 'redo'): { undo: UndoStep[]; redo: UndoStep[] } {
  const lists = { undo: undo.slice(-LIMITS.objectUndo), redo: redo.slice(-LIMITS.objectUndo) };
  let total = [...lists.undo, ...lists.redo].reduce((n, s) => n + bytesOf(s), 0);
  const second = first === 'undo' ? 'redo' : 'undo';
  for (const name of [first, second] as const) {
    while (total > LIMITS.objectUndoBytes && lists[name].length > 0) total -= bytesOf(lists[name].shift() as UndoStep);
  }
  return lists;
}

/** What the named records are now, each id once; null for one that does not exist. */
function snapshot(f: ObjectsFile, ids: readonly Id[]): UndoStep['objects'] {
  const seen = new Set<Id>();
  const objects: UndoStep['objects'] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    objects.push({ id, was: f.objects.find((o) => o.id === id) ?? null });
  }
  return objects;
}

/**
 * Before a change: remembers what the named records are now and empties the redo list. Appends a step, or, with `join`,
 * joins the newest one (below). `add`: the records are added to the newest step instead when that step is younger than
 * ten seconds (the pieces that fell because of it). Returns the next file. `block`, given at all: the step changes the
 * switch, and remembers the value it has now.
 */
export function record(
  f: ObjectsFile, label: string, ids: readonly Id[], now: number,
  o?: { block?: boolean; join?: boolean; add?: boolean; tokens?: Array<{ id: Id; was: TokenPlace | null }>; counters?: StepCounter[] },
): ObjectsFile {
  const newest = f.undo.length === 0 ? undefined : f.undo[f.undo.length - 1];
  const young = newest !== undefined && now - newest.at < JOIN_MS;
  const objects = snapshot(f, ids);
  let undo: UndoStep[];
  if (o?.join && young && newest.label === label && objects.length === 1 && newest.objects.length === 1 && newest.objects[0].id === objects[0].id) {
    undo = [...f.undo];
  } else if (o?.add && young) {
    const more = objects.filter((x) => !newest.objects.some((y) => y.id === x.id));
    undo = more.length === 0 ? [...f.undo] : [...f.undo.slice(0, -1), { ...newest, objects: [...newest.objects, ...more] }];
  } else {
    const step: UndoStep = { label, at: now, objects };
    if (o?.block !== undefined) step.block = f.block;
    if (o?.tokens !== undefined && o.tokens.length > 0) step.tokens = o.tokens.map((x) => ({ id: x.id, was: x.was }));
    if (o?.counters !== undefined && o.counters.length > 0) step.counters = o.counters.map((x) => ({ char: x.char, token: x.token, id: x.id, was: x.was }));
    undo = [...f.undo, step];
  }
  return { ...f, seq: f.seq + 1, ...fitJournal(undo, [], 'undo') };
}

/**
 * A record put back by an undo or a redo whose state differs from the one it has now, or that a timed move took
 * elsewhere: it goes back from the moment `at`, so every page plays the way back (`movedBack` for the pose). Without
 * `at` the record comes back exactly.
 */
function restamped(was: SceneObject, now: SceneObject | undefined, at: number | undefined): SceneObject {
  if (at === undefined) return was;
  const moved = movedBack(was, now, at);
  const back = mechOf(moved)?.state;
  const current = now === undefined ? undefined : mechOf(now)?.state;
  if (back === undefined || current === undefined || current.v === back.v) return moved;
  return withState(moved, stepTo(current, back.v, at));
}

/** Where the figurines of the table stand now, for the steps that moved some: null for one that is not there. */
export type TokenPlaces = (id: Id) => TokenPlace | null;
/** The value a counter of a step has now, for the steps that spent some: null for one that is not there. */
export type CounterValues = (c: StepCounter) => number | null;

/**
 * Puts the records of a step back: a record that was absent goes, any other takes the place of its current one or comes
 * last. The figurines of the step are the caller's to put back (`places`: where they stand now, for the turned step).
 */
function putBack(f: ObjectsFile, step: UndoStep, at?: number, places?: TokenPlaces, values?: CounterValues): { file: ObjectsFile; turned: UndoStep } {
  const turned: UndoStep = { label: step.label, at: step.at, objects: snapshot(f, step.objects.map((x) => x.id)) };
  if (step.block !== undefined) turned.block = f.block;
  if (step.tokens !== undefined) turned.tokens = step.tokens.map((x) => ({ id: x.id, was: places?.(x.id) ?? null }));
  // a counter that is gone keeps the value of the step: putting it back changes nothing either way
  if (step.counters !== undefined) turned.counters = step.counters.map((x) => ({ char: x.char, token: x.token, id: x.id, was: values?.(x) ?? x.was }));
  let objects = f.objects;
  for (const { id, was: stored } of step.objects) {
    const was = stored === null ? null : restamped(stored, f.objects.find((x) => x.id === id), at);
    if (was === null) objects = objects.filter((x) => x.id !== id);
    else if (objects.some((x) => x.id === id)) objects = objects.map((x) => (x.id === id ? was : x));
    else objects = [...objects, was];
  }
  return { file: { ...f, objects, block: step.block ?? f.block }, turned };
}

/**
 * Puts back what the newest step replaced, moves the step to the redo list with what it replaced in turn; null when the
 * journal is empty. `at`: the server moment a state put back starts to play from (see `restamped`). `tokens`: where the
 * step's figurines go back to, which the caller puts; `places` says where they stand now, for the step that undoes it.
 */
export function undo(f: ObjectsFile, at?: number, places?: TokenPlaces, values?: CounterValues): Turned | null {
  const step = f.undo[f.undo.length - 1];
  if (step === undefined) return null;
  const { file, turned } = putBack(f, step, at, places, values);
  const lists = fitJournal(f.undo.slice(0, -1), [...f.redo, turned], 'redo');
  return { file: { ...file, seq: f.seq + 1, ...lists }, label: step.label, ids: step.objects.map((x) => x.id), tokens: step.tokens ?? [], counters: step.counters ?? [] };
}

/** What an undo or a redo did: the file, and the figurines and the counters the caller puts back. */
export interface Turned { file: ObjectsFile; label: string; ids: Id[]; tokens: NonNullable<UndoStep['tokens']>; counters: StepCounter[] }

/** The other way: puts back what the newest redo step holds and returns the step to the journal; null when the redo list is empty. */
export function redo(f: ObjectsFile, at?: number, places?: TokenPlaces, values?: CounterValues): Turned | null {
  const step = f.redo[f.redo.length - 1];
  if (step === undefined) return null;
  const { file, turned } = putBack(f, step, at, places, values);
  const lists = fitJournal([...f.undo, turned], f.redo.slice(0, -1), 'undo');
  return { file: { ...file, seq: f.seq + 1, ...lists }, label: step.label, ids: step.objects.map((x) => x.id), tokens: step.tokens ?? [], counters: step.counters ?? [] };
}

/** «объект», «объекта», «объектов» by the number: forms[0] for 1, 21, 31…, forms[1] for 2 to 4, 22 to 24…, forms[2] otherwise. */
export function plural(n: number, forms: readonly [string, string, string]): string {
  const whole = Math.abs(Math.trunc(n));
  const tens = whole % 100;
  const ones = whole % 10;
  if (tens >= 11 && tens <= 14) return forms[2];
  return ones === 1 ? forms[0] : ones >= 2 && ones <= 4 ? forms[1] : forms[2];
}
