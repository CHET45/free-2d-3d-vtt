// Objects of the scene, their library, and the things abilities make or bring out.

import { nameKey } from '../../shared/ids.ts';
import { knownAbilities } from '../../shared/item-abilities.ts';
import type { Id, Token, Vec3 } from '../../shared/model.ts';
import { APART, feetOf, feetSpots, freeSpot } from '../../shared/objects/feet.ts';
import { catalogOf, CONSTRUCT_ABILITY, CONSTRUCT_LIST, d20Face, makeOf } from '../../shared/objects/traits/jjk/construct.ts';
import type { ObjectOp, ObjectRequests, RollVis } from '../../shared/protocol.ts';
import { modifier } from '../../shared/sheet-calc.ts';
import { objectHidden, owns, tokenHidden } from '../../shared/view.ts';
import type { Actor } from '../../shared/view.ts';
import { captureWorld, changeLines } from '../chronicle-diff.ts';
import { constructThing, makeThing, objectSet, takeFromStash } from '../object-ops.ts';
import type { ConstructCheck } from '../object-ops.ts';
import type { OpEnv } from '../ops.ts';
import type { TableSocket } from '../table-types.ts';
import type { Family, TableDeps } from './context.ts';

export function objectHandlers({ w, opEnv, library, rolls, finish, record, safely, placeOf, players, walls, fog, fogHides, dragFrom }: TableDeps): Family<ObjectRequests> {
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

  /** The hand of the figurine a thing is in; null: it lies or stands, or there is no such thing. */
  const handOf = (id: Id): Id | null => {
    const at = w.object(id)?.carrier;
    return at?.kind === 'token' ? at.id : null;
  };
  const ownerKey = (token: Id): string | null => {
    const owner = w.char(w.token(token)?.char ?? '')?.owner ?? null;
    return owner === null ? null : nameKey(owner);
  };
  /** Tells the player whose figurine got a thing from somebody else: his pages that hold the thing by now, no others. */
  const tellGiven = (s: TableSocket, id: Id, to: Id, was: Id | null): void => {
    const a = s.data.actor;
    const key = ownerKey(to);
    if (key === null || was === to || (a.role === 'player' && a.key === key)) return;
    const mine = a.role !== 'player' ? [] : [...w.tokens()].filter((x) => ownerKey(x.id) === a.key).map((x) => x.id);
    const giver = was !== null && mine.includes(was) ? was : mine.length === 1 ? mine[0]! : null;
    for (const p of players()) {
      const { actor, seen } = p.data;
      if (actor.role !== 'player' || actor.key !== key || !seen.has(`o:${id}`) || !seen.has(`t:${to}`)) continue;
      p.emit('object:given', { id, to, ...(giver !== null && seen.has(`t:${giver}`) ? { from: giver } : {}) });
    }
  };

  const stood: NonNullable<OpEnv['stood']> = (id) => dragFrom.get(id)?.from ?? null;
  const stands = (t: Token): Vec3 => stood(t.id) ?? [t.p[0], t.p[1], t.p[2]];
  /** Whether the player gets a spot of the map, and no wall of the scene parts it from the figurine. */
  const open = (a: Actor, t: Token, from: Vec3, p: Vec3): boolean =>
    walls.within(p) && !w.masked(p) && !w.unseen(a, p) && (!fogHides() || fog.walked(from, [], p, t.up));

  /** Whether the hand of a figurine gets to a spot its player sees or to a figurine it gives to, as far as the table can tell: past what `arm` gets past. */
  const way: NonNullable<OpEnv['way']> = (a, t, to) => {
    const from = stands(t);
    if (!('id' in to)) return walls.arm(from, to, '') && open(a, t, from, to);
    const p = stands(to);
    return walls.arm(from, p, `t:${to.id}`) && (!fogHides() || fog.walked(from, [], p, t.up));
  };

  /** Whether no wall is between a figurine and what it takes. A hand goes over a low fence, though nobody steps over it. */
  const arm: NonNullable<OpEnv['arm']> = (who, what) => {
    const [key, to]: [string, Vec3] = 'thing' in what ? [`o:${what.thing}`, [what.p[0], what.floor, what.p[2]]] : [`t:${what.id}`, stands(what)];
    return walls.arm(stands(who), to, key) && (!fogHides() || fog.arm(who.id, key));
  };

  /** A thing laid down at the feet of who holds it goes where he could step himself, never over a low fence, and where he sees it. */
  const atFeet = (a: Actor, op: ObjectOp): ObjectOp => {
    if (op.kind !== 'place' || op.feet !== true) return op;
    const t = w.token(handOf(op.id) ?? '');
    if (t === undefined) return op;
    const at: Vec3 = [t.p[0], t.p[1], t.p[2]];
    // of `at` the side alone, and the floor there, which a page with a scene knows: a spot further off would ask of walls he is not at
    const y = Math.abs(op.at[1] - at[1]) < 1.5 ? op.at[1] : at[1];
    const spots = feetSpots(at, op.at, feetOf(w.char(t.char)?.look.scale)).map(([x, , z]): Vec3 => [x, y, z]);
    const lying = [...w.objects()].filter((o) => o.id !== op.id && o.carrier === undefined && o.wreck === null && o.body.kind !== 'zone' && !objectHidden(w, a, o));
    // of the figurines those he sees alone: a side skipped for another would tell of one he does not
    const beside = [...w.tokens()].filter((o) => o.id !== t.id && !tokenHidden(w, a, o));
    const taken = [...lying.map((o) => ({ p: o.p, r: APART.thing })), ...beside.map((o) => ({ p: o.p, r: APART.figure * Math.max(1, w.char(o.char)?.look.scale ?? 1) }))];
    return { ...op, at: freeSpot(spots, taken, (p) => !walls.stops([at, p]) && open(a, t, at, p)) ?? at };
  };

  return {
    'object:set': (s, req, after) => {
      const op = atFeet(s.data.actor, req.op);
      const was = 'id' in op ? handOf(op.id) : null;
      const r = objectSet(w, s.data.actor, op, { ...opEnv, way, arm, stood });
      // the delta goes out in here, so whoever is told holds the thing already
      const done = finish(r, after);
      if (r.ok && (op.kind === 'give' || op.kind === 'throw') && op.to !== undefined) safely(() => tellGiven(s, op.id, op.to!, was), undefined);
      return done;
    },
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
      if (a.role !== 'gm' && ![...w.chars()].some((c) => owns(a, c) && knownAbilities(c).some(makes))) return { ok: false, code: 'forbidden' };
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
