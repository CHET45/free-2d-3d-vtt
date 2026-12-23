// «Созидание» as pure rules: the catalog with its checks, the price with the reaction, the
// check and its defects, one journal step that an undo takes back with the energy. No limit.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Counter, LibraryItem, ObjectsFile, SceneObject } from '../../../model.ts';
import {
  catalogItems, checkLine, checkOutcome, catalogOf, construct, listItems, d20Face, facing, inReach, kindOf, madeBy, madeThing, MAX_DEFECTS, priceOf, quote, sizeOf, SIZES, tierOf,
} from './construct.ts';
import { energyCounter } from '../../../cursed-energy.ts';
import { redo, undo } from '../../rules.ts';
import { withTrait } from '../../legacy.ts';
import { legacyOf } from '../../v1-kit.ts';

const counter = (id: string, name: string, cur: number, max: number | null): Counter => ({ id, name, cur, max, reset: 'none', pinned: true });
const ILYA: Counter[] = [counter('proklyataya-energiya', 'Проклятая энергия', 7, 7)];

const item = (id: string, cost: number | undefined, group = 'Созидание · Оружие'): LibraryItem => ({
  id, group, name: id, note: `note ${id}`,
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.5, 0.5, 0.5], at: [0, 0, 0], color: '#888888' }] } },
  hp: 4, tough: 1, solid: true, walk: false, shatter: true, hidden: false, aura: null, rounds: null, ...(cost === undefined ? {} : { cost }),
});

const made = (id: string, cost: number, since: number, char = 'ilya'): SceneObject => madeThing(item(id, cost), { id, char, by: 'Moonbeam', p: [0, 0, 0], ry: 0, hidden: false, now: since });

const file = (objects: SceneObject[]): ObjectsFile => ({ scene: 'example', block: true, seq: 0, objects, undo: [], redo: [] });

test('the catalog is the library items with a price and a shape body, grouped, cheapest first', () => {
  const zone: LibraryItem = { ...item('fog', 1), body: { kind: 'zone', area: { shape: 'circle', r: 1 }, h: 1, look: { body: 'flat', pattern: 'plain', fill: 0.5, edge: 0.5, motion: 'still' }, color: '#ffffff' } };
  const list = catalogOf([{ ...item('rifle', 4), dc: 17, defects: 'Огнестрел' }, item('knife', 1), item('crate', undefined, 'Улица'), zone, item('rope', 1, 'Созидание · Верёвки')]);
  assert.deepEqual(list.map((i) => [i.group, i.id, i.cost, i.tier, i.dc]), [['Оружие', 'knife', 1, 'I', null], ['Оружие', 'rifle', 4, 'IV', 17], ['Верёвки', 'rope', 1, 'I', null]]);
  // the defect table is the GM's: players' catalog never carries it
  assert.equal(Object.hasOwn(list[1], 'defects'), false);
  assert.equal(kindOf('Улица'), 'Улица');
  assert.equal(tierOf(12), 'VI');
});

test('the energy counter by name', () => {
  assert.equal(energyCounter(ILYA)?.id, 'proklyataya-energiya');
  assert.equal(energyCounter([counter('x', 'ПЭ', 3, 5)])?.id, 'x');
  assert.equal(energyCounter([]), null);
});

test('a price is paid from energy; the reaction (Quickened Technique) costs two more; too dear is refused with the reason', () => {
  assert.deepEqual(quote({ cost: 2, reaction: false, counters: ILYA }), { ok: true, price: 2, cur: 7 });
  const reaction = quote({ cost: 5, reaction: true, counters: ILYA });
  assert.equal(reaction.ok && reaction.price, 7);
  const poor = quote({ cost: 3, reaction: false, counters: [counter('e', 'Проклятая энергия', 2, 7)] });
  assert.equal(!poor.ok && poor.why, 'energy');
  const none = quote({ cost: 1, reaction: false, counters: [] });
  assert.equal(!none.ok && none.why, 'counter');
  // no limit: things already made cost nothing more
  assert.equal(quote({ cost: 7, reaction: false, counters: ILYA }).ok, true);
});

test('the check: points short are defects, a natural 20 has none, a natural 1 adds one, past ten a dud', () => {
  assert.deepEqual(checkOutcome(17, 10, 7), { dc: 17, total: 10, natural: 7, defects: 7, dud: false });
  assert.equal(checkOutcome(14, 14, 11).defects, 0);
  assert.equal(checkOutcome(20, 15, 20).defects, 0);
  assert.deepEqual(checkOutcome(14, 4, 1), { dc: 14, total: 4, natural: 1, defects: 11, dud: true });
  assert.equal(checkOutcome(14, 6, 1).defects, 9);
  assert.equal(checkOutcome(20, 9, 6).dud, true);
  assert.equal(checkOutcome(20, 10, 7).defects, MAX_DEFECTS);
  assert.equal(checkOutcome(20, 10, 7).dud, false);
  assert.equal(checkLine('Пистолет', checkOutcome(14, 16, 13), 'Огнестрел'), 'Созидание «Пистолет»: проверка Интеллекта 16 против Сл 14 — без дефектов.');
  assert.match(checkLine('Дрон', checkOutcome(17, 10, 7), 'Электроника и устройства'), /дефектов 7, таблица «Электроника и устройства». Бросает ведущий.$/);
  assert.match(checkLine('Дрон', checkOutcome(17, 4, 1), null), /натуральная 1.*дефектов 14, больше 10: муляж/);
  assert.match(checkLine('Нож', checkOutcome(17, 9, 1), 'X'), /из опасной половины/);
});

test("the face of the check's d20 among the parts of a roll", () => {
  assert.equal(d20Face([{ kind: 'dice', sign: 1, sides: 20, faces: [13], kept: [true], keep: null, value: 13 }, { kind: 'const', sign: 1, value: 3 }]), 13);
  assert.equal(d20Face([{ kind: 'dice', sign: 1, sides: 20, faces: [4, 17], kept: [false, true], keep: null, value: 17 }]), 17);
  assert.equal(d20Face([{ kind: 'dice', sign: 1, sides: 6, faces: [4], kept: [true], keep: null, value: 4 }]), null);
});

test('the things of a maker, oldest first; a destroyed one is no more his', () => {
  const objects = [made('b', 3, 20), made('a', 2, 10), made('c', 2, 30), made('other', 5, 5, 'kei')];
  assert.deepEqual(madeBy(objects.map(legacyOf), 'ilya').map((o) => o.id), ['a', 'b', 'c']);
  const broken = [{ ...made('a', 7, 1), wreck: { at: 1, hpBefore: 4, colors: [], pieces: [] } }];
  assert.deepEqual(madeBy(broken.map(legacyOf), 'ilya'), []);
});

test('one journal step makes the thing and remembers the energy; the old things stay; undo and redo carry it', () => {
  const old = made('old', 6, 1);
  const thing = made('new', 3, 100);
  const next = construct(file([old]), thing, { char: 'ilya', token: null, id: 'proklyataya-energiya', was: 7 }, 100);
  assert.notEqual(next, 'limit');
  if (next === 'limit') return;
  assert.deepEqual(next.objects.map((o) => o.id), ['old', 'new']);
  assert.equal(next.undo.length, 1);
  assert.equal(next.undo[0].label, 'Созидание: «new»');
  assert.deepEqual(next.undo[0].counters, [{ char: 'ilya', token: null, id: 'proklyataya-energiya', was: 7 }]);
  const back = undo(next, 200, undefined, () => 4);
  assert.ok(back);
  assert.deepEqual(back.file.objects.map((o) => o.id), ['old']);
  assert.deepEqual(back.counters, [{ char: 'ilya', token: null, id: 'proklyataya-energiya', was: 7 }]);
  // the redo remembers what the counter held when the undo ran
  assert.deepEqual(back.file.redo[0].counters, [{ char: 'ilya', token: null, id: 'proklyataya-energiya', was: 4 }]);
  const again = redo(back.file, 300, undefined, () => 7);
  assert.ok(again);
  assert.deepEqual(again.file.objects.map((o) => o.id), ['old', 'new']);
  assert.deepEqual(again.counters.map((c) => c.was), [4]);
});

test('the record of a made thing carries its maker and price; it faces the caster; the range has the ring slack', () => {
  const o = made('wall', 2, 5);
  assert.deepEqual(legacyOf(o).made, { char: 'ilya', cost: 2 });
  assert.equal(o.tpl, 'wall');
  assert.equal(legacyOf(o).ability, 'construct');
  assert.equal(legacyOf(o).cast, null);
  assert.equal(facing([0, 0, 0], [0, 0, 3]), 0);
  assert.equal(facing([0, 0, 0], [3, 0, 0]), 1.571);
  assert.equal(inReach([0, 0, 0], [9.3, 0, 0], 30, 0.3048), true);
  assert.equal(inReach([0, 0, 0], [9.7, 0, 0], 30, 0.3048), false);
  assert.equal(inReach([0, 0, 0], [99, 0, 0], null, 0.3048), true);
});

test('the maker\'s player handles his thing as he acts; another player, a hidden thing, an unmade one are refused', async () => {
  const { mayHandleMade } = await import('../../../permissions.ts');
  const { defaultCharacter } = await import('../../../model.ts');
  const { normalizeLook } = await import('../../../figure.ts');
  const ilya = { ...defaultCharacter('ilya', 'pc', 'Илья', 'Moonbeam', normalizeLook({})), unique: true };
  const me = { role: 'player' as const, name: 'Moonbeam', key: 'moonbeam' };
  const other = { role: 'player' as const, name: 'Катя', key: 'катя' };
  const thing = made('t', 1, 1);
  assert.deepEqual(mayHandleMade(me, thing, ilya), { ok: true });
  assert.deepEqual(mayHandleMade(other, thing, ilya), { ok: false, code: 'forbidden' });
  assert.deepEqual(mayHandleMade(me, { ...thing, hidden: true }, ilya), { ok: false, code: 'not-found' });
  const plain = withTrait(thing, 'jjk.made', undefined);
  assert.deepEqual(mayHandleMade(me, plain, ilya), { ok: false, code: 'forbidden' });
  assert.deepEqual(mayHandleMade({ role: 'gm' }, { ...thing, hidden: true }, undefined), { ok: true });
});

const boxed = (id: string, cost: number, size: [number, number, number], group = 'Созидание · Быт'): LibraryItem => ({
  ...item(id, cost, group), body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size, at: [0, 0, 0], color: '#888888' }] } },
});

test('a thing made of an item gets its door and its behaviours made fresh; without them it has neither', () => {
  const chest: LibraryItem = {
    ...item('chest', 1), mech: { kind: 'door', hinge: [-0.25, 0], angle: 1.571 }, traits: { portable: {}, container: { inside: 'Пусто', shown: true } },
  };
  const o = madeThing(chest, { id: 'c', char: 'ilya', by: '', p: [0, 0, 0], ry: 0, hidden: false, now: 7 });
  assert.deepEqual(legacyOf(o).mech, chest.mech);
  assert.deepEqual(legacyOf(o).state, { v: 'closed', from: 'closed', since: 7 });
  // the item's behaviours, and the grant of control every made thing has
  const { control, ...own } = legacyOf(o).traits!;
  assert.deepEqual(own, chest.traits);
  assert.notEqual(o.traits.container, chest.traits!.container);
  assert.deepEqual(control, { who: ['ilya'], may: ['move', 'turn', 'carry', 'dismiss'] });
  const bare = legacyOf(made('knife', 1, 7));
  assert.equal(bare.mech, undefined);
  assert.deepEqual(Object.keys(bare.traits!), ['portable', 'control']);
});

test('size: the largest face of the box against 3 × 3 ft, one 5-ft cell and 10 × 10 ft adds 0 to 3', () => {
  assert.deepEqual(SIZES.map((x) => x.extra), [0, 1, 2, 3]);
  // a long thin thing stays small: its largest face is long × narrow
  assert.deepEqual(sizeOf(boxed('spear', 1, [0.08, 0.12, 2.3])), { face: 0.276, name: 'маленький', extra: 0 });
  assert.equal(sizeOf(boxed('crate', 1, [0.9, 0.9, 0.9])).extra, 0);
  assert.equal(sizeOf(boxed('table', 1, [1.6, 0.8, 1.3])).extra, 1);
  assert.equal(sizeOf(boxed('wall', 1, [2.5, 2.2, 0.5])).extra, 2);
  assert.equal(sizeOf(boxed('container', 2, [6, 2.6, 2.5])).extra, 3);
  // the face exactly at a bound is still the smaller size
  assert.equal(sizeOf(boxed('edge', 1, [0.9144, 0.9144, 0.1])).extra, 0);
  // a model is as tall as it is drawn, even where its collision parts stop lower
  const model: LibraryItem = { ...item('boat', 2), body: { kind: 'shape', shape: { kind: 'model', asset: 'a1b2c3d4e5f6a7b8c9d0.glb', yaw: 0, height: 2,
    color: '#888888', collide: [{ kind: 'box', size: [1, 0.5, 1], at: [0, 0, 0], color: '#888888' }] } } };
  assert.deepEqual(sizeOf(model), { face: 2, name: 'средний', extra: 1 });
  // the price is the complexity and the size; the tier stays the complexity's
  assert.equal(priceOf(boxed('wall', 1, [2.5, 2.2, 0.5])), 3);
  const [wall] = catalogOf([boxed('wall', 1, [2.5, 2.2, 0.5], 'Созидание · Защита и укрытия')]);
  assert.deepEqual([wall.cost, wall.tier, wall.size, wall.extra, wall.price], [1, 'I', 'большой', 2, 3]);
  // what a made thing remembers having cost is the price paid
  assert.equal(legacyOf(madeThing(boxed('wall', 1, [2.5, 2.2, 0.5]), { id: 'w', char: 'ilya', by: '', p: [0, 0, 0], ry: 0, hidden: false, now: 0 })).made?.cost, 3);
});

test('a list of items: the items marked with it; «construct» also takes an unmarked item with a price', () => {
  const gear = { ...item('rope', undefined, 'Снаряжение'), lists: ['gear'] };
  const both = { ...item('lamp', 2, 'Созидание · Быт'), lists: ['gear', 'construct'] };
  const onlyGear = { ...item('saw', 2, 'Созидание · Инструменты'), lists: ['gear'] };
  const old = item('knife', 1);
  const plain = item('crate', undefined, 'Улица');
  const all = [gear, both, onlyGear, old, plain];
  assert.deepEqual(listItems(all, 'gear').map((i) => i.id), ['rope', 'lamp', 'saw']);
  // an item marked with lists is in the catalog only when it says so; an old file without the mark keeps its place by price
  assert.deepEqual(listItems(all, 'construct').map((i) => i.id), ['lamp', 'knife']);
  assert.deepEqual(catalogItems(all).map((i) => i.id), ['lamp', 'knife']);
  assert.deepEqual(listItems(all, 'nothing'), []);
  // a free list shows no price: an item without one costs 0
  const rope = catalogOf(all, 'gear').find((i) => i.id === 'rope')!;
  assert.deepEqual([rope.id, rope.cost, rope.price], ['rope', 0, 0]);
});
