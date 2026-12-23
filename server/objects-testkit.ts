// Builders for the tests of the scene objects: requests of the game master, a zone look, wrecks whose pieces pass the
// readers, abilities that leave a zone, a table with player characters and a fight, and the views a socket assembles.

import { nameKey } from '../shared/ids.ts';
import type {
  Ability, Aura, Id, Mech, ObjectMemo, ObjectsFile, ObjectStop, SceneObject, Traits, TurnState, Vec3, ZoneLeave, ZoneLook,
} from '../shared/model.ts';
import { freshState, mechTraits } from '../shared/objects/mech.ts';
import { hpTrait } from '../shared/objects/traits/read.ts';
import type { Delta, ObjectInit, ObjectPatch, Snapshot, WreckInit } from '../shared/protocol.ts';
import type { Actor, EnvHead, ObjectView } from '../shared/view.ts';
import { emptyObjects } from './objects.ts';
import type { OpEnv } from './ops.ts';
import { makeAbility, makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';
import { fromLegacy } from '../shared/objects/v1-kit.ts';
import type { LegacyObject } from '../shared/objects/v1-kit.ts';

export const GM: Actor = { role: 'gm' };
export const SPECTATOR: Actor = { role: 'spectator' };
export const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });

export const LOOK: ZoneLook = { body: 'haze', pattern: 'flames', fill: 0.4, edge: 0.8, motion: 'pulse' };

/** An environment for the operations: a clock the test moves, ids that count up. */
export function objectEnv(clock: { now(): number }, prefix = 'obj'): OpEnv & { ids(): number } {
  let n = 0;
  return {
    now: () => clock.now(),
    newId: () => `${prefix}${String(++n).padStart(8, '0')}`,
    random: () => 0.5,
    hooks: testHooks(),
    ids: () => n,
  };
}

/** A crate of one box part. */
export function crate(name: string, o: KitInit = {}): ObjectInit {
  return {
    body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#8a6a40' }] } },
    name,
    p: [1, 0, 1],
    ...initOf(o),
  };
}

/**
 * The numbers and marks a test may still give a request in the words of version 1, for brevity; `initOf` turns them
 * into the behaviours the request carries (a remembering thing with the party's grants, as the GM page
 * adopts the Core).
 */
export interface OldInit {
  hpMax?: number; hp?: number; tough?: number; shatter?: boolean; aura?: Aura | null; rounds?: number | null;
  mech?: Mech; stops?: ObjectStop[]; memo?: ObjectMemo; cursed?: boolean;
}
export type KitInit = Partial<ObjectInit> & OldInit;

/** The patch of «Хиты» to `cur` of `max` (breaking at zero unless `shatter` is false). */
export function hpSet(cur: number, max: number, o: { tough?: number; shatter?: boolean } = {}): ObjectPatch {
  return { traits: { hp: { cur, max, tough: o.tough ?? 0, at0: o.shatter === false ? 'stay' : 'break' } } };
}

/** The patch of a zone's rounds. */
export const roundsSet = (v: { left: number; of: number } | null): ObjectPatch => ({ traits: { lasting: v } });

/** A request's members with the old ones of `o` turned into `traits` (its own `traits` win). */
export function initOf(o: KitInit): Partial<ObjectInit> {
  const { hpMax, hp, tough, shatter, aura, rounds, mech, stops, memo, cursed, traits, ...rest } = o;
  const t: Traits = {};
  const max = hpMax ?? 0;
  const h = hpTrait(hp ?? max, max, tough ?? 0, shatter ?? max > 0);
  if (h !== undefined) t.hp = h;
  if (aura) t.aura = aura;
  if (rounds !== undefined && rounds !== null) t.lasting = { left: rounds, of: rounds };
  if (mech !== undefined) Object.assign(t, mechTraits(mech, freshState(mech, 0)));
  if (stops !== undefined) t.route = { stops };
  if (memo !== undefined) {
    t['jjk.memo'] = memo;
    t.portable = {};
    t.control = { who: 'party', may: ['move', 'turn', 'carry'] };
  }
  if (cursed === true) t['jjk.cursed'] = {};
  Object.assign(t, traits);
  return Object.keys(t).length > 0 ? { ...rest, traits: t } : rest;
}

/** A drawn prism. */
export function prism(name: string, o: KitInit = {}): ObjectInit {
  return {
    body: { kind: 'shape', shape: { kind: 'prism', axis: 'y', outline: [[0, 0], [2, 0], [2, 0.3], [0, 0.3]], h: 2.5, color: '#777777' } },
    name,
    p: [0, 0, 3],
    ...o,
  };
}

export function zone(name: string, o: KitInit & { r?: number } = {}): ObjectInit {
  const { r, ...rest } = o;
  return { body: { kind: 'zone', area: { shape: 'circle', r: r ?? 1.5 }, h: 1, look: LOOK, color: '#ff6a00' }, name, p: [2, 0, 2], ...initOf(rest) };
}

/** The adoption of a scene piece as the GM page sends it. */
export function piece(id: Id, o: KitInit = {}): ObjectInit {
  return { id, body: { kind: 'piece' }, name: `Часть ${id}`, p: [0, 0, 0], solid: true, walk: false, ...initOf(o) };
}

/** A wreck of `n` small tetrahedra. */
export function wreck(n: number): WreckInit {
  const pieces = Array.from({ length: n }, (_, i) => ({
    c: 0, o: [i, 0, 0] as Vec3, v: [0, 0, 0, 100, 0, 0, 0, 100, 0, 0, 0, 100], f: [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]],
    p: [i, 0, 0.5] as Vec3, q: [0, 0, 0, 1] as [number, number, number, number],
  }));
  return { colors: ['#8a6a40'], pieces };
}

/** An ability of cone area that leaves flames for `rounds` rounds. */
export function flame(id: Id, leaves: Partial<ZoneLeave> = {}): Ability {
  return makeAbility(id, {
    name: 'Пламя',
    target: { kind: 'point', area: { shape: 'cone', length: 15, angle: 60 } },
    leaves: { look: LOOK, rounds: 3, ...leaves },
  });
}

/**
 * Rin is Mio's, Kei is Katya's, the shade a hidden figurine of the GM's. Both players' characters know `flame` and `spark`
 * (no zone); a fight is given in `turn` when wanted.
 */
export function objectWorld(o: { env?: ObjectsFile; turn?: TurnState | null; kept?: string[]; abilities?: Ability[]; clock?: () => number } = {}): World {
  return memoryWorld({
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['flame', 'spark'] }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй', abilities: ['flame', 'spark'] }),
      makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' }),
    ],
    tokens: [
      makeToken('t-rin', 'rin', { p: [0, 0, 0] }),
      makeToken('t-kei', 'kei', { p: [0, 0, 4] }),
      makeToken('t-shade', 'shade', { p: [4, 0, 0], hidden: true }),
    ],
    abilities: o.abilities ?? [flame('flame'), makeAbility('spark', { name: 'Искра', target: { kind: 'point', area: { shape: 'circle', radius: 5 } } })],
    env: o.env ?? emptyObjects('example'),
    turn: o.turn ?? null,
    kept: o.kept,
    ...(o.clock ? { clock: o.clock } : {}),
  });
}

/** The table in round 1. */
export function fight(): TurnState {
  return { round: 1 };
}

/** What a page holds of the environment: its snapshot with every delta applied in order, as the store of a page does. */
export interface HeldEnv { block: boolean; undo: EnvHead['undo']; redo: EnvHead['redo']; objects: ObjectView[] }

export function heldFrom(s: Snapshot | { table: Snapshot['table'] }): HeldEnv {
  const env = s.table.env;
  return env === undefined
    ? { block: true, undo: null, redo: null, objects: [] }
    : { block: env.block, undo: env.undo, redo: env.redo, objects: [...env.objects] };
}

/** An object that arrives replaces the one held under its id in place; a new one goes last; a gone one leaves. */
export function applyDelta(held: HeldEnv, d: Delta): HeldEnv {
  let objects = [...held.objects];
  for (const v of d.objects ?? []) {
    const at = objects.findIndex((x) => x.id === v.id);
    if (at < 0) objects.push(v);
    else objects[at] = v;
  }
  const gone = new Set(d.gone?.objects ?? []);
  objects = objects.filter((x) => !gone.has(x.id));
  const head = d.env ?? { block: held.block, undo: held.undo, redo: held.redo };
  return { block: head.block, undo: head.undo, redo: head.redo, objects };
}

/** The same content as `viewEnv`, read the way a page reads it: a player's list ordered by `since`, then id. */
export function normalHeld(held: HeldEnv, a: Actor): HeldEnv {
  if (a.role === 'gm') return held;
  const since = (v: ObjectView) => (v.view === 'absent' ? 0 : v.since);
  const objects = [...held.objects].sort((x, y) => since(x) - since(y) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return { ...held, objects };
}

/**
 * A record as `addObjects` makes it, for files seeded by hand: given in the old fields (shared/objects/legacy.ts), with
 * the grants a migrated file gives the old cases.
 */
export function record(id: Id, o: Partial<LegacyObject> = {}): SceneObject {
  return fromLegacy({
    id, body: crate('x').body, tpl: null, base: null, name: `Объект ${id}`, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false,
    gone: false, solid: true, walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null, rounds: null, by: '',
    ability: null, cast: null, since: 0, ...o,
  }, true);
}
