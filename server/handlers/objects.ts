// Objects of the scene, their library, and the things abilities make or bring out.

import type { Id } from '../../shared/model.ts';
import { catalogOf, CONSTRUCT_ABILITY, CONSTRUCT_LIST, d20Face, makeOf } from '../../shared/objects/traits/jjk/construct.ts';
import type { ObjectRequests, RollVis } from '../../shared/protocol.ts';
import { modifier } from '../../shared/sheet-calc.ts';
import { owns } from '../../shared/view.ts';
import { captureWorld, changeLines } from '../chronicle-diff.ts';
import { constructThing, makeThing, objectSet, takeFromStash } from '../object-ops.ts';
import type { ConstructCheck } from '../object-ops.ts';
import type { TableSocket } from '../table-types.ts';
import type { Family, TableDeps } from './context.ts';

export function objectHandlers({ w, opEnv, library, rolls, finish, record, safely, placeOf }: TableDeps): Family<ObjectRequests> {
  // the check of a quick making is the caster's roll: 1d20 + Intelligence, no proficiency
  const makeCheck = (s: TableSocket, ability: Id, vis: RollVis | undefined): ConstructCheck => ({ char, caster, item, dc }) => {
    const mod = modifier(char.stats[3] ?? 10);
    // each reader's page says it in its own language (`said`); the label, in that of the table, is for the chronicle's file
    const en = w.campaign.lang === 'en';
    const own = en ? 'Construction' : 'Созидание';
    const name = ability === CONSTRUCT_ABILITY ? own : (w.ability(ability)?.name ?? own);
    const of = ability === CONSTRUCT_ABILITY ? undefined : w.ability(ability)?.name;
    const r = rolls.rollFor(s, {
      formula: `1d20${mod > 0 ? `+${mod}` : mod < 0 ? `-${-mod}` : ''}`,
      label: en ? `${name} “${item.name}”: Intelligence, DC ${dc}` : `${name} «${item.name}»: Интеллект, Сл ${dc}`, // lang: as is
      said: { kind: 'make', ...(of !== undefined ? { of } : {}), thing: item.name, dc },
      vis: vis ?? 'all', from: { kind: 'ability', ref: ability }, char: char.id, token: caster,
    });
    const natural = r.event === null ? null : d20Face(r.event.parts);
    return r.event === null || natural === null ? null : { total: r.event.total, natural };
  };

  return {
    'object:set': (s, req, after) => finish(objectSet(w, s.data.actor, req.op, opEnv), after),
    'object:lib': (s, req) => library.run(s.data.actor, req.op),
    'construct': async (s, req, after) => {
      const items = await library.items();
      // from here to the change nothing awaits: the lines are read off the world around this request alone
      const before = safely(() => captureWorld(w), null);
      const r = constructThing(w, s.data.actor, req, items, opEnv, makeCheck(s, CONSTRUCT_ABILITY, req.vis));
      if (r.ok && before) for (const line of safely(() => changeLines(before, w, { place: placeOf, op: 'add' }), [])) record(line, s.data.actor);
      return finish(r, after);
    },
    'construct:list': async (s, req) => {
      const a = s.data.actor;
      const list = req.list ?? CONSTRUCT_LIST;
      const makes = (id: Id): boolean => {
        const ab = w.ability(id);
        const from = ab === undefined || ab.castBy === 'gm' ? undefined : makeOf(ab)?.from;
        return from !== undefined && 'list' in from && from.list === list;
      };
      // what the library holds is the GM's to tell: a player reads the lists his characters make things of
      if (a.role !== 'gm' && ![...w.chars()].some((c) => owns(a, c) && c.abilities.some(makes))) return { ok: false, code: 'forbidden' };
      return { ok: true, items: catalogOf(await library.items(), list) };
    },
    'make': async (s, req, after) => {
      const items = await library.items();
      const before = safely(() => captureWorld(w), null);
      const r = makeThing(w, s.data.actor, req, items, opEnv, makeCheck(s, req.ability, req.vis));
      if (r.ok && before) for (const line of safely(() => changeLines(before, w, { place: placeOf, op: 'add' }), [])) record(line, s.data.actor);
      return finish(r, after);
    },
    'stash:take': async (s, req, after) => {
      const items = await library.items();
      const before = safely(() => captureWorld(w), null);
      const r = takeFromStash(w, s.data.actor, req, items, opEnv);
      if (r.ok && before) for (const line of safely(() => changeLines(before, w, { place: placeOf, op: 'add' }), [])) record(line, s.data.actor);
      return finish(r, after);
    },
  };
}
