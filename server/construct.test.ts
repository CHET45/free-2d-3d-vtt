// «Созидание» on the server: the owner of Ilya casts it for a thing of the catalog at a point within range; the thing is
// a real object every view gets, the price comes off his energy, there is no limit; a thing
// with a DC has its Intelligence check rolled and its defects written for the GM unless made without a roll; he moves,
// hands and dismisses his thing, nobody else below the GM may; too dear and too far are refused; the GM's undo takes the
// thing back with the energy, and the redo spends it again.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Counter, LibraryItem, ObjectsFile } from '../shared/model.ts';
import type { Actor } from '../shared/view.ts';
import { viewObject, objectLevelIn } from '../shared/view.ts';
import { constructThing, objectSet } from './object-ops.ts';
import type { ConstructCheck } from './object-ops.ts';
import { emptyObjects } from './objects.ts';
import { GM, crate, objectEnv, player } from './objects-testkit.ts';
import type { OpResult } from './ops.ts';
import { charPatch } from './ops.ts';
import { PERMISSIVE_HOOKS } from '../shared/hooks.ts';
import { fakeClock, makeAbility, makeChar, makeToken } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';
import { legacyOf } from '../shared/objects/v1-kit.ts';

const ILYA = player('Moonbeam');
const KATYA = player('Катя');

const counter = (id: string, name: string, cur: number, max: number | null, reset: Counter['reset'] = 'none'): Counter => ({ id, name, cur, max, reset, pinned: true });

const item = (id: string, cost: number): LibraryItem => ({
  id, group: 'Созидание · Оружие', name: `Вещь ${id}`, note: 'Простая вещь.', cost,
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.5, 0.5, 0.5], at: [0, 0, 0], color: '#888888' }] } },
  hp: 4, tough: 1, solid: false, walk: false, shatter: true, hidden: false, aura: null, rounds: null,
});
const CATALOG: LibraryItem[] = [
  item('made-knife', 1), item('made-wall', 2), item('made-rifle', 4), item('made-car', 10),
  { ...item('made-pistol', 3), dc: 14, defects: 'Огнестрел' },
];

function world(o: { energy?: number; env?: ObjectsFile } = {}): World {
  const ilya = makeChar('ilya-druzhinin', { kind: 'pc', unique: true, owner: 'Moonbeam', name: 'Илья Дружинин', abilities: ['construct'] });
  ilya.vitals = {
    ...ilya.vitals,
    counters: [counter('proklyataya-energiya', 'Проклятая энергия', o.energy ?? 7, Math.max(7, o.energy ?? 7), 'long')],
  };
  return memoryWorld({
    chars: [ilya, makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй', abilities: ['construct'] })],
    tokens: [makeToken('t-ilya', 'ilya-druzhinin', { p: [0, 0, 0] }), makeToken('t-kei', 'kei', { p: [0, 0, 4] })],
    abilities: [makeAbility('construct', { name: 'Созидание', range: 30, target: { kind: 'point' } })],
    env: o.env ?? emptyObjects('example'),
  });
}

function setup(o: { energy?: number; env?: ObjectsFile } = {}) {
  const clock = fakeClock();
  const env = { ...objectEnv(clock), frames: () => ({ origin: [0, 0, 0] as [number, number, number], frames: new Map() }) };
  const w = world(o);
  const energy = () => w.char('ilya-druzhinin')?.vitals.counters.find((c) => c.id === 'proklyataya-energiya')?.cur;
  const make = (itemId: string, a: Actor = ILYA, at: [number, number, number] = [2, 0, 1], reaction = false, check?: ConstructCheck, noCheck = false) =>
    constructThing(w, a, { caster: 't-ilya', item: itemId, at, ...(reaction ? { reaction } : {}), ...(noCheck ? { noCheck } : {}) }, CATALOG, env, check);
  return { clock, env, w, energy, make };
}

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);

describe('construct', () => {
  test('a thing of the catalog appears at the point, every view gets it, and its price comes off the energy', () => {
    const { w, energy, make } = setup();
    const r = make('made-wall');
    const data = ok(r);
    assert.equal(data.price, 2);
    const o = w.object(data.id);
    assert.ok(o);
    assert.deepEqual(legacyOf(o).made, { char: 'ilya-druzhinin', cost: 2 });
    assert.deepEqual(o.p, [2, 0, 1]);
    assert.equal(legacyOf(o).by, 'Moonbeam');
    assert.equal(o.tpl, 'made-wall');
    assert.equal(energy(), 5);
    assert.equal(o.gmNotes, '');
    assert.ok(r.ok && r.touched.objects?.has(data.id));
    assert.ok(r.ok && r.touched.chars.has('ilya-druzhinin'));
    // the other player gets it too; the id of its maker's character is its owner's alone
    const level = objectLevelIn(w, KATYA, o);
    assert.equal(level, 'public');
    const view = viewObject(o, 1, 'public');
    assert.deepEqual(view.view === 'public' && view.traits?.['jjk.made'], { cost: o.traits['jjk.made']!.cost });
    assert.equal(w.env.undo[w.env.undo.length - 1].label, 'Созидание: «Вещь made-wall»');
  });

  test('the reaction costs two more; too dear, unknown, too far and somebody else\'s figurine are refused and change nothing', () => {
    const { w, energy, make, env } = setup({ energy: 4 });
    assert.equal(ok(make('made-knife', ILYA, [1, 0, 0], true)).price, 3);
    assert.equal(energy(), 1);
    const before = w.env;
    const poor = make('made-wall');
    assert.equal(code(poor), 'bad-input');
    assert.match(!poor.ok ? poor.msg ?? '' : '', /не хватает проклятой энергии/);
    assert.equal(w.env, before);
    const s2 = setup();
    assert.equal(code(s2.make('made-car')), 'bad-input');
    assert.equal(code(s2.make('no-such')), 'bad-input');
    assert.equal(code(s2.make('made-knife', ILYA, [20, 0, 0])), 'bad-input');
    assert.equal(code(s2.make('made-knife', KATYA)), 'not-found');
    assert.equal(s2.energy(), 7);
    assert.equal(s2.w.env.objects.length, 0);
    void env;
  });

  test('no limit: every thing stays, however many', () => {
    const { w, energy, make } = setup({ energy: 20 });
    const first = ok(make('made-rifle')).id;
    ok(make('made-wall'));
    ok(make('made-rifle'));
    assert.ok(w.object(first));
    assert.equal(w.env.objects.length, 3);
    assert.equal(energy(), 10);
  });

  test('a thing with a DC: the check is rolled after every refusal, its defects go to the GM notes and a notice', () => {
    const { w, make } = setup();
    const rolled: number[] = [];
    const check = (total: number, natural: number): ConstructCheck => ({ dc }) => {
      rolled.push(dc);
      return { total, natural };
    };
    // refused requests roll nothing
    assert.equal(code(make('made-pistol', ILYA, [20, 0, 0], false, check(10, 7))), 'bad-input');
    assert.deepEqual(rolled, []);
    const r = make('made-pistol', ILYA, [2, 0, 1], false, check(10, 7));
    const o = w.object(ok(r).id);
    assert.deepEqual(rolled, [14]);
    assert.equal(o?.gmNotes, 'Созидание «Вещь made-pistol»: проверка Интеллекта 10 против Сл 14 — дефектов 4, таблица «Огнестрел». Бросает ведущий.');
    assert.deepEqual(r.ok && r.touched.notices, [{ level: 'info', code: 'object', text: o?.gmNotes }]);
    // the GM notes stay the GM's: another player's view of the thing never has them
    const view = viewObject(o!, 1, objectLevelIn(w, KATYA, o!) ?? 'public');
    assert.equal((view as { gmNotes?: string }).gmNotes, undefined);
    // a success leaves none; a thing without a DC rolls nothing
    const good = w.object(ok(make('made-pistol', ILYA, [2, 0, 1], false, check(15, 12))).id);
    assert.match(good?.gmNotes ?? '', /без дефектов\.$/);
    ok(make('made-knife', ILYA, [2, 0, 1], false, check(1, 1)));
    assert.deepEqual(rolled, [14, 14]);
  });

  test('made with time and sources: no roll, no defects, the GM is told', () => {
    const { w, make } = setup();
    let rolls = 0;
    const r = make('made-pistol', ILYA, [2, 0, 1], false, () => { rolls++; return { total: 1, natural: 1 }; }, true);
    assert.equal(rolls, 0);
    assert.match(w.object(ok(r).id)?.gmNotes ?? '', /без броска, временем и источниками — без дефектов/);
  });

  test('the GM\'s undo takes the thing back with the energy; the redo makes it again and spends it', () => {
    const { w, env, energy, make } = setup();
    const id = ok(make('made-rifle')).id;
    assert.equal(energy(), 3);
    const back = objectSet(w, GM, { kind: 'undo', seq: w.env.seq }, env);
    assert.ok(back.ok);
    assert.equal(w.object(id), undefined);
    assert.equal(energy(), 7);
    assert.ok(back.ok && back.touched.chars.has('ilya-druzhinin'));
    ok(objectSet(w, GM, { kind: 'redo', seq: w.env.seq }, env));
    assert.ok(w.object(id));
    assert.equal(energy(), 3);
  });

  test('a renamed counter of cursed energy still pays: the rename stamps its resource id first', () => {
    const { w, energy, make } = setup();
    const env = { now: () => 0, newId: () => 'unused', random: () => 0.5, hooks: PERMISSIVE_HOOKS };
    assert.equal(w.char('ilya-druzhinin')!.vitals.counters[0].resource, undefined, 'a file written before the id');
    ok(charPatch(w, ILYA, { id: 'ilya-druzhinin', set: { counters: [{ op: 'set', id: 'proklyataya-energiya', name: 'Запас сил' }] } }, env));
    const after = w.char('ilya-druzhinin')!.vitals.counters[0];
    assert.deepEqual([after.name, after.resource], ['Запас сил', 'cursed-energy']);
    assert.equal(ok(make('made-wall')).price, 2);
    assert.equal(energy(), 5);
  });
});

describe('the maker handles his thing', () => {
  test('he puts it down elsewhere, hands it to his figurine and dismisses it', () => {
    const { w, env, make } = setup();
    const id = ok(make('made-wall'));
    void id;
    const thing = w.env.objects[0].id;
    ok(objectSet(w, ILYA, { kind: 'place', id: thing, at: [3, 0, 3] }, env));
    ok(objectSet(w, ILYA, { kind: 'give', id: thing, to: 't-ilya' }, env));
    assert.equal(w.object(thing)?.carrier?.id, 't-ilya');
    ok(objectSet(w, ILYA, { kind: 'carry', id: thing, by: null }, env));
    ok(objectSet(w, ILYA, { kind: 'remove', ids: [thing] }, env));
    assert.equal(w.object(thing), undefined);
  });

  test('another player, other operations and other objects are refused', () => {
    const { w, env, make } = setup();
    ok(make('made-wall'));
    const thing = w.env.objects[0].id;
    assert.equal(code(objectSet(w, KATYA, { kind: 'place', id: thing, at: [3, 0, 3] }, env)), 'forbidden');
    assert.equal(code(objectSet(w, KATYA, { kind: 'remove', ids: [thing] }, env)), 'forbidden');
    assert.equal(code(objectSet(w, ILYA, { kind: 'patch', id: thing, set: { name: 'Моё' } }, env)), 'forbidden');
    assert.equal(code(objectSet(w, ILYA, { kind: 'carry', id: thing, by: { kind: 'token', id: 't-kei' } }, env)), 'forbidden');
    const crateId = ok(objectSet(w, GM, { kind: 'add', items: [crate('Ящик', { p: [5, 0, 5] })] }, env)).ids[0];
    assert.equal(code(objectSet(w, ILYA, { kind: 'remove', ids: [crateId] }, env)), 'forbidden');
    assert.equal(code(objectSet(w, ILYA, { kind: 'place', id: crateId, at: [1, 0, 1] }, env)), 'forbidden');
    // the GM keeps every object
    ok(objectSet(w, GM, { kind: 'patch', id: thing, set: { name: 'Стена Ильи' } }, env));
    // a thing the GM hid does not exist for its maker
    ok(objectSet(w, GM, { kind: 'patch', id: thing, set: { hidden: true } }, env));
    assert.equal(code(objectSet(w, ILYA, { kind: 'remove', ids: [thing] }, env)), 'not-found');
  });

});
