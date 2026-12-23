// The registry of the behaviours of objects. Since the record of version 2
// hit points, mechanisms, stops, rounds, the origin, the aura and the JJK marks live here too (shared/objects/to-v2.ts).

import { copyJson, isPlainObject } from '../../checkers.ts';
import type { Issue } from '../../issue.ts';
import type { ObjectBody, Traits } from '../../model.ts';
import type { OrderSpec } from '../../stable-json.ts';
import { at, refuse, warn } from '../../validate/common.ts';
import type { Read } from '../../validate/common.ts';
import { CONTAINER } from './container.ts';
import { CONTROL } from './control.ts';
import { HP } from './hp.ts';
import { JJK_TRAITS } from './jjk/index.ts';
import { LIGHT } from './light.ts';
import { MECH_TRAITS, mechOfTrait, statesOf } from '../mech.ts';
import type { MechTrait, MechTraitId } from '../mech.ts';
import { DOOR, LEVER, STATES } from './mech-traits.ts';
import { PICTURE } from './picture.ts';
import { PORTABLE } from './portable.ts';
import { AURA, LASTING, ORIGIN, ROUTE } from './simple.ts';
import { TRAP } from './trap.ts';
import type { TraitDef } from './types.ts';

export type { TraitDef } from './types.ts';

const isMechTrait = (id: string): id is MechTraitId => (MECH_TRAITS as readonly string[]).includes(id);

const LIST: ReadonlyArray<TraitDef<unknown>> = [
  HP, DOOR, LEVER, STATES, ROUTE, LASTING, ORIGIN, AURA, CONTROL, PORTABLE, PICTURE, LIGHT, CONTAINER, TRAP,
  ...JJK_TRAITS,
] as ReadonlyArray<TraitDef<unknown>> as never;
export const TRAITS: ReadonlyMap<string, TraitDef<unknown>> = new Map(LIST.map((t) => [t.id, t]));

/** Whether the behaviour `id` is known and suits the body. */
export function traitFits(id: string, body: ObjectBody): boolean {
  return TRAITS.get(id)?.fits(body) ?? false;
}

/** The key order of `traits` in the file: the known ones in the order of the list, an unknown one after them as found. */
export const TRAITS_ORDER: OrderSpec = { keys: LIST.map((t) => t.id), children: Object.fromEntries(LIST.map((t) => [t.id, t.order])) };

/**
 * `traits` of a stored record: a known behaviour that does not read, or does not suit `body`, goes with one warning; an
 * unknown one (of a rules pack this server lacks) stays as it is with a warning, so the file loses nothing. Empty: undefined.
 */
export function traitsStored(v: unknown, path: string, out: Issue[], body: ObjectBody): Traits | undefined {
  if (!isPlainObject(v)) {
    warn(out, path, 'type', 'поведения объекта убраны: ожидался объект { … }');
    return undefined;
  }
  const kept: Traits = {};
  for (const [id, raw] of Object.entries(v)) {
    const where = at(path, id);
    const def = TRAITS.get(id);
    if (def === undefined) {
      const copy = copyJson(raw);
      if (copy === undefined) {
        warn(out, where, 'format', 'неизвестное поведение убрано: его нельзя сохранить');
      } else {
        warn(out, where, 'unknown-key', 'неизвестное поведение (сохранится как есть)');
        kept[id] = copy;
      }
      continue;
    }
    const mine: Issue[] = [];
    const value = def.read(raw, where, mine, {});
    if (value === undefined) warn(out, where, 'invariant', `поведение «${id}» убрано: ${mine[0]?.msg ?? 'не читается'}`);
    else if (!def.fits(body)) warn(out, where, 'invariant', `поведение «${id}» не подходит такому объекту: убрано`);
    else {
      // a value that reads may still have been mended (a state that is none of the mechanism's): say so, as version 1
      // did; numbers fitted into their range stay silent (N2, N3 of shared/objects/file.test.ts)
      for (const i of mine) if (i.level === 'warn' && i.code === 'invariant') out.push(i);
      kept[id] = value;
    }
  }
  return Object.keys(kept).length === 0 ? undefined : kept;
}

/** `traits` of a request: known behaviours only (`nulls`: a patch, where null takes one off). */
export function traitsRequest(nulls: boolean): Read<Record<string, unknown>> {
  return (v, path, out) => {
    if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { … }');
    const value: Record<string, unknown> = {};
    let failed = false;
    for (const [id, raw] of Object.entries(v)) {
      const where = at(path, id);
      const def = TRAITS.get(id);
      if (def === undefined) {
        refuse(out, where, 'unknown-key', 'неизвестное поведение');
        failed = true;
      } else if (nulls && raw === null) {
        value[id] = null;
      } else {
        const read = def.read(raw, where, out, {});
        if (read === undefined) failed = true;
        else value[id] = read;
      }
    }
    return failed ? undefined : value;
  };
}

/** The first behaviour of `traits` that does not suit `body`; null when all do. */
export function misfit(traits: Readonly<Record<string, unknown>>, body: ObjectBody): string | null {
  for (const [id, v] of Object.entries(traits)) if (v !== null && !traitFits(id, body)) return id;
  return null;
}

/** A player's copy: the known behaviours through their `view`; an unknown one is never sent. undefined: nothing. */
export function viewTraits(t: Traits | undefined, o: { since: number }): Traits | undefined {
  if (t === undefined) return undefined;
  const out: Traits = {};
  for (const def of LIST) {
    if (!Object.hasOwn(t, def.id)) continue;
    const v = def.view(t[def.id], o);
    if (v !== undefined) out[def.id] = v;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/** A deep copy. */
export function copyTraits(t: Traits): Traits {
  return JSON.parse(JSON.stringify(t)) as Traits;
}

/**
 * `traits` after a patch: null takes a behaviour off, a value sets it fresh and takes off the ones it never lives with
 * (`excludes`: one mechanism of the three); a mechanism set anew keeps where it stands when the new one has that state.
 * undefined when nothing is left.
 */
export function patchedTraits(was: Traits | undefined, set: Readonly<Record<string, unknown>>, now: number): Traits | undefined {
  const next: Traits = was === undefined ? {} : copyTraits(was);
  for (const [id, v] of Object.entries(set)) {
    if (v === null) {
      delete next[id];
      continue;
    }
    const def = TRAITS.get(id);
    for (const other of def?.excludes ?? []) delete next[other];
    const value = def?.fresh(v, now) ?? v;
    const before = was?.[id] as MechTrait | undefined;
    if (isMechTrait(id) && before !== undefined && statesOf(mechOfTrait(id, value as MechTrait)).includes(before.state.v)) {
      (value as MechTrait).state = { ...before.state };
    }
    next[id] = value;
  }
  return Object.keys(next).length === 0 ? undefined : next;
}

/**
 * `traits` declared in code: a scene's `b.object` (`secret` false: scene.ts reaches the players' bundle) or its gm.ts
 * (`g.sheet`, `secret` true). Known behaviours only, each reading and suiting `body`; the reason in English otherwise.
 */
export function declaredTraits(v: unknown, body: ObjectBody, secret: boolean): { traits: Traits } | { error: string } {
  const out: Issue[] = [];
  const read = traitsRequest(false)(v, '', out, {});
  if (read === undefined) {
    const i = out.find((x) => x.level === 'error') ?? out[0];
    return { error: `traits${i?.path ?? ''}: ${i?.code === 'unknown-key' ? 'no such behaviour' : (i?.msg ?? 'does not read')}` };
  }
  const bad = misfit(read, body);
  if (bad !== null) return { error: `traits/${bad}: the behaviour does not suit this piece` };
  if (!secret) {
    const hidden = Object.keys(read).find((id) => TRAITS.get(id)?.secret === true);
    if (hidden !== undefined) {
      return { error: `traits/${hidden}: the GM's own behaviour, declare it in g.sheet of gm.ts: scene.ts reaches the players' bundle` };
    }
  }
  return { traits: read as Traits };
}
