// One way to bring a thing out: an ability whose `does` is `make` takes an item of a library list
// or of the caster's stash. «Достать» without a price puts the item at the aimed point, or into the hand without one,
// gives it to the character and spends nothing; a paid one takes the price off the named counter, which the GM's undo
// gives back with the thing; an item outside the list, an ability that makes nothing are refused and change nothing.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AbilityDoes, Counter, Item, LibraryItem } from '../shared/model.ts';
import { priceOf } from '../shared/objects/traits/jjk/construct.ts';
import { makeThing, objectSet } from './object-ops.ts';
import type { ConstructCheck } from './object-ops.ts';
import { emptyObjects } from './objects.ts';
import { GM, objectEnv, player } from './objects-testkit.ts';
import type { OpResult } from './ops.ts';
import { fakeClock, makeAbility, makeChar, makeToken } from './testkit.ts';
import { memoryWorld } from './world.ts';
import { legacyOf } from '../shared/objects/v1-kit.ts';

const ILYA = player('Moonbeam');
const KATYA = player('Катя');

const counter = (id: string, cur: number): Counter => ({ id, name: 'Проклятая энергия', cur, max: 9, reset: 'long', pinned: true });
const item = (id: string, extra: Partial<LibraryItem> = {}): LibraryItem => ({
  id, group: 'Снаряжение', name: `Вещь ${id}`, note: 'Простая вещь.',
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.5, 0.5, 0.5], at: [0, 0, 0], color: '#888888' }] } },
  hp: 2, tough: 1, solid: false, walk: false, shatter: true, hidden: false, aura: null, rounds: null, ...extra,
});
const LIBRARY: LibraryItem[] = [
  item('rope', { lists: ['gear'] }),
  item('lamp', { lists: ['gear'], cost: 2, dc: 12 }),
  item('made-knife', { group: 'Созидание · Оружие', cost: 1 }),
];
const stored: Item = {
  id: 'camera', name: 'Камера', qty: 1, where: 'stash', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: 'ilya', thing: 'rope',
};

function setup() {
  const clock = fakeClock();
  const env = { ...objectEnv(clock), frames: () => ({ origin: [0, 0, 0] as [number, number, number], frames: new Map() }) };
  const ilya = makeChar('ilya', { kind: 'pc', unique: true, owner: 'Moonbeam', name: 'Илья', abilities: ['fetch', 'forge', 'gm-fetch', 'out', 'idle'] });
  ilya.vitals = { ...ilya.vitals, counters: [counter('ce', 7)] };
  ilya.records.inventory.items = [stored];
  const does = (d: AbilityDoes) => ({ range: 30, target: { kind: 'point' as const }, does: d });
  const w = memoryWorld({
    chars: [ilya, makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' })],
    tokens: [makeToken('t-ilya', 'ilya', { p: [0, 0, 0] }), makeToken('t-kei', 'kei', { p: [0, 0, 4] })],
    abilities: [
      makeAbility('fetch', { name: 'Достать', ...does({ kind: 'make', from: { list: 'gear' } }) }),
      makeAbility('forge', { name: 'Ковка', ...does({ kind: 'make', from: { list: 'gear' }, pay: { counter: 'ce', extra: 1 }, check: true }) }),
      makeAbility('gm-fetch', { name: 'Подбросить', ...does({ kind: 'make', from: { list: 'gear' }, owner: false }) }),
      makeAbility('out', { name: 'Из рисунка', target: { kind: 'self' }, does: { kind: 'make', from: { stash: true } } }),
      makeAbility('idle', { name: 'Пусто', range: 30, target: { kind: 'point' } }),
    ],
    env: emptyObjects('example'),
  });
  const energy = () => w.char('ilya')?.vitals.counters[0].cur;
  const make = (ability: string, it: string, o: { at?: [number, number, number] | null; check?: ConstructCheck } = {}) =>
    makeThing(w, ILYA, { caster: 't-ilya', ability, item: it, ...(o.at === null ? {} : { at: o.at ?? [2, 0, 1] }) }, LIBRARY, env, o.check);
  return { w, env, energy, make };
}

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);

describe('make', () => {
  test('«Достать» without a price puts the item of the list at the point and gives it to the character; nothing is spent', () => {
    const { w, env, energy, make } = setup();
    const data = ok(make('fetch', 'rope'));
    assert.equal(data.price, 0);
    const o = w.object(data.id);
    assert.ok(o);
    assert.deepEqual(legacyOf(o).made, { char: 'ilya', cost: 0 });
    assert.equal(legacyOf(o).ability, 'fetch');
    assert.equal(o.tpl, 'rope');
    assert.deepEqual(o.p, [2, 0, 1]);
    assert.equal(energy(), 7);
    assert.equal(w.env.undo.at(-1)?.label, 'Достать: «Вещь rope»');
    assert.equal(w.env.undo.at(-1)?.counters, undefined);
    // the character's player handles it as a thing of «Созидание»; another player does not
    assert.equal(code(objectSet(w, KATYA, { kind: 'remove', ids: [data.id] }, env)), 'forbidden');
  });

  test('without a point the thing comes into the caster\'s hand', () => {
    const { w, make } = setup();
    const o = w.object(ok(make('fetch', 'rope', { at: null })).id);
    assert.equal(o?.carrier?.kind, 'token');
    assert.equal(o?.carrier?.id, 't-ilya');
  });

  test('an item outside the list, an ability that makes nothing, a point out of range: refused, nothing changes', () => {
    const { w, make } = setup();
    assert.equal(code(make('fetch', 'made-knife')), 'bad-input');
    assert.equal(code(make('fetch', 'nothing')), 'bad-input');
    assert.equal(code(make('idle', 'rope')), 'bad-input');
    assert.equal(code(make('fetch', 'rope', { at: [40, 0, 0] })), 'bad-input');
    assert.equal(w.env.objects.length, 0);
  });

  test('a paid make takes the price and its extra off the counter, rolls the check; the GM\'s undo gives both back', () => {
    const { w, env, energy, make } = setup();
    let rolled = 0;
    const check: ConstructCheck = ({ dc }) => {
      rolled = dc;
      return { total: 20, natural: 15 };
    };
    const data = ok(make('forge', 'lamp', { check }));
    const lamp = LIBRARY[1];
    assert.equal(data.price, priceOf(lamp) + 1);
    assert.equal(energy(), 7 - data.price);
    assert.equal(rolled, 12);
    assert.deepEqual(legacyOf(w.object(data.id)!).made, { char: 'ilya', cost: priceOf(lamp) });
    ok(objectSet(w, GM, { kind: 'undo', seq: w.env.seq }, env));
    assert.equal(w.object(data.id), undefined);
    assert.equal(energy(), 7);
    // a free make never rolls, whatever the item's DC
    rolled = 0;
    ok(make('fetch', 'lamp', { check }));
    assert.equal(rolled, 0);
  });

  test('owner false: the thing is the GM\'s, not the character\'s', () => {
    const { w, make } = setup();
    const o = w.object(ok(make('gm-fetch', 'rope')).id);
    assert.equal(legacyOf(o!).made, undefined);
  });

  test('from the stash: the sheet item\'s thing comes into the hand under the item\'s name, as stash:take does', () => {
    const { w, make } = setup();
    const o = w.object(ok(make('out', 'camera', { at: null })).id);
    assert.equal(o?.name, 'Камера');
    assert.deepEqual(legacyOf(o!).made, { char: 'ilya', cost: 0, item: 'camera' });
    assert.equal(o?.carrier?.id, 't-ilya');
  });
});
