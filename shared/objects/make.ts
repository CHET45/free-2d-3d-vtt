// Bringing a thing out: an ability's `does` `make` takes an item of a list of the
// library (or of the caster's stash) and puts it on the table or into the hand as one journal step. The general part of
// the mechanism; what the JJK pack adds — the catalog, the price, the check, the maker's mark — is
// shared/objects/traits/jjk/construct.ts. Pure.

import { LIMITS } from '../limits.ts';
import type { AbilityDoes, Id, LibraryItem, ObjectsFile, SceneObject, StepCounter, Traits, Vec3 } from '../model.ts';
import { freshState, mechTraits } from './mech.ts';
import { record } from './rules.ts';
import { patchedTraits } from './traits/index.ts';
import { hpTrait } from './traits/read.ts';

/** The id of the ability whose cast makes a thing of the catalog (an older file names no `does`). */
export const CONSTRUCT_ABILITY = 'construct';
/** A point this much past the range still counts: a floor picked at the very edge of the ring. */
export const RANGE_SLACK_M = 0.5;

/** The list of the catalog of the house rules (an item without `lists` is in it by its `cost`). */
export const CONSTRUCT_LIST = 'construct';

/**
 * The library items of the list `list` with a body that is a shape (no zone): those its `lists` name. An item without
 * `lists` (a file older than the mark) is in the list `CONSTRUCT_LIST` when it has a price, in no other list.
 */
export function listItems(items: readonly LibraryItem[], list: string): LibraryItem[] {
  return items.filter((i) => i.body.kind === 'shape' && (i.lists !== undefined ? i.lists.includes(list) : list === CONSTRUCT_LIST && i.cost !== undefined));
}

/** What a cast of an ability brings out (`AbilityDoes` `make`). */
export type MakeDoes = Extract<AbilityDoes, { kind: 'make' }>;

const millimetres = (n: number) => Math.round(n * 1000) / 1000 + 0;
const TURN = 2 * Math.PI;
const EDGE = Math.floor(Math.PI * 1000) / 1000;
/** As the reader of an angle keeps it: inside (−π, π] on the millimetre grid. */
function storedAngle(a: number): number {
  let r = a % TURN;
  if (r > Math.PI) r -= TURN;
  else if (r <= -Math.PI) r += TURN;
  return Math.min(EDGE, Math.max(-EDGE, Math.round(r * 1000) / 1000)) + 0;
}

/** The turn that has a thing's front (its +Z) look from `from` towards `to`, as a wall raised before the caster stands across. */
export function facing(from: Vec3, to: Vec3): number {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  return Math.hypot(dx, dz) < 1e-6 ? 0 : storedAngle(Math.atan2(dx, dz));
}

/**
 * The record of a thing brought out of `item` at `p` (the middle of its base), its maker's to move, turn, carry and
 * dismiss. `mark`: what the rules add in the place of their mark (the JJK pack's `madeThing`).
 */
export function thingOf(item: LibraryItem, o: { id: Id; char: Id; by: string; p: Vec3; ry: number; hidden: boolean; now: number }, mark: Traits = {}): SceneObject {
  const traits: Traits = {};
  const hp = hpTrait(item.hp, item.hp, item.tough, item.shatter);
  if (hp !== undefined) traits.hp = hp;
  if (item.aura !== null) traits.aura = JSON.parse(JSON.stringify(item.aura)) as NonNullable<LibraryItem['aura']>;
  traits.origin = { by: o.by, ability: CONSTRUCT_ABILITY, cast: null };
  // as a thing the GM places of the item (`addObjects`): its door in its first state from now
  if (item.mech !== undefined) Object.assign(traits, mechTraits(item.mech, freshState(item.mech, o.now)));
  Object.assign(traits, mark);
  // its maker's to move, turn, carry and dismiss, and «Переносной»
  traits.portable = {};
  traits.control = { who: [o.char], may: ['move', 'turn', 'carry', 'dismiss'] };
  return {
    id: o.id, body: item.body, tpl: item.id, base: null, name: item.name, note: item.note, gmNotes: '',
    p: [millimetres(o.p[0]), millimetres(o.p[1]), millimetres(o.p[2])], ry: storedAngle(o.ry), s: 1,
    hidden: o.hidden, gone: false, solid: item.solid, walk: item.walk, since: o.now, wreck: null,
    traits: item.traits === undefined ? traits : patchedTraits(traits, item.traits, o.now) ?? {},
  };
}

/**
 * One journal step: the thing comes and the counter `spent` remembers what it held before, so that Ctrl+Z gives the
 * energy back with the thing. 'limit' past the number of objects of a scene.
 */
export function bringOut(f: ObjectsFile, thing: SceneObject, spent: StepCounter | null, now: number, label: string): ObjectsFile | 'limit' {
  if (f.objects.length + 1 > LIMITS.objects) return 'limit';
  const recorded = record(f, label, [thing.id], now, spent === null ? undefined : { counters: [spent] });
  return { ...recorded, objects: [...recorded.objects, thing] };
}

/** Whether a point is within `rangeFt` of the caster's feet, with the slack of the ring's edge. */
export function inReach(from: Vec3, to: Vec3, rangeFt: number | null, ft: number): boolean {
  if (rangeFt === null) return true;
  return Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) <= rangeFt * ft + RANGE_SLACK_M;
}
