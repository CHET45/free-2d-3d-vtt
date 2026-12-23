import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MERGE, changedPaths, deepEqual, merge3 } from './merge.ts';
import type { MergeSpec } from './merge.ts';
import { mulberry32 } from './rng.ts';

type Doc = Record<string, unknown>;

/** A change of the sample: gets a deep copy to edit. */
type Edit = (doc: any) => void;

function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Merges two edits of one base. All three are frozen: a merge that wrote into one of them would throw. */
function merge(base: Doc, ours: Edit, theirs: Edit, spec: MergeSpec) {
  const o = copy(base);
  ours(o);
  const t = copy(base);
  theirs(t);
  return merge3(freeze(copy(base)), freeze(o), freeze(t), spec);
}

const SHEET: Doc = {
  kind: 'pc',
  name: 'Рин',
  stats: [16, 14, 15, 10, 12, 8],
  vitals: {
    hp: 12, hpMax: 12, hpTemp: 0,
    counters: [
      { id: 'ce', name: 'Проклятая энергия', cur: 4, max: 4 },
      { id: 'focus', name: 'Концентрация', cur: 1, max: null },
      { id: 'luck', name: 'Удача', cur: 2, max: 3 },
    ],
  },
  notes: '',
  houseRule: { a: 1, b: [1, 2] },
};

const none: Edit = () => {};

test('deepEqual compares JSON values: lists in order, objects whatever the order of their keys', () => {
  const equal: Array<[unknown, unknown]> = [
    [1, 1], ['a', 'a'], [null, null], [true, true], [[], []], [{}, {}],
    [[1, [2, { a: null }]], [1, [2, { a: null }]]],
    [{ a: 1, b: { c: [1, 2], d: 'x' } }, { b: { d: 'x', c: [1, 2] }, a: 1 }],
    // a member that holds nothing is a member that is not there
    [{ a: 1, b: undefined }, { a: 1 }],
    [0, -0],
  ];
  for (const [a, b] of equal) {
    assert.ok(deepEqual(a, b), JSON.stringify([a, b]));
    assert.ok(deepEqual(b, a), JSON.stringify([b, a]));
  }
  const different: Array<[unknown, unknown]> = [
    [1, 2], [1, '1'], [0, null], [0, false], ['', null], [null, undefined], [null, {}], [[], {}], [{}, []],
    [[1, 2], [2, 1]], [[1, 2], [1, 2, 3]], [[1], [[1]]],
    [{ a: 1 }, { a: 2 }], [{ a: 1 }, { b: 1 }], [{ a: 1 }, { a: 1, b: 2 }], [{ a: null }, {}], [{ a: { b: 1 } }, { a: { b: [1] } }],
    [{ 0: 'a' }, ['a']],
  ];
  for (const [a, b] of different) {
    assert.ok(!deepEqual(a, b), JSON.stringify([a, b]));
    assert.ok(!deepEqual(b, a), JSON.stringify([b, a]));
  }
});

test('one unit, every pattern: the side that did not change gives way; when both changed, the file wins', () => {
  const rows: Array<[string, Edit, Edit, unknown, string[], string[]]> = [
    ['nobody', none, none, 'Рин', [], []],
    ['only ours', (d) => { d.name = 'Рин Осокина'; }, none, 'Рин Осокина', [], []],
    ['only theirs', none, (d) => { d.name = 'Юкио'; }, 'Юкио', ['/name'], []],
    ['both, the same', (d) => { d.name = 'Юкио'; }, (d) => { d.name = 'Юкио'; }, 'Юкио', ['/name'], []],
    ['both, differently', (d) => { d.name = 'Рин Осокина'; }, (d) => { d.name = 'Юкио'; }, 'Юкио', ['/name'], ['/name']],
    ['ours removed', (d) => { delete d.name; }, none, undefined, [], []],
    ['theirs removed', none, (d) => { delete d.name; }, undefined, ['/name'], []],
    ['both removed', (d) => { delete d.name; }, (d) => { delete d.name; }, undefined, ['/name'], []],
    ['ours removed, theirs changed', (d) => { delete d.name; }, (d) => { d.name = 'Юкио'; }, 'Юкио', ['/name'], ['/name']],
    ['ours changed, theirs removed', (d) => { d.name = 'Рин Осокина'; }, (d) => { delete d.name; }, undefined, ['/name'], ['/name']],
  ];
  for (const [what, ours, theirs, name, taken, overridden] of rows) {
    const m = merge(SHEET, ours, theirs, MERGE.character);
    assert.equal((m.value as Doc).name, name, what);
    assert.equal('name' in m.value, name !== undefined, what);
    assert.deepEqual(m.taken, taken, what);
    assert.deepEqual(m.overridden, overridden, what);
  }
});

test('a key that one side adds is kept; added by both with different values, the file wins', () => {
  const ours = merge(SHEET, (d) => { d.subtitle = 'экзорцист'; }, none, MERGE.character);
  assert.equal((ours.value as Doc).subtitle, 'экзорцист');
  assert.deepEqual([ours.taken, ours.overridden], [[], []]);

  const theirs = merge(SHEET, none, (d) => { d.subtitle = '1 ур.'; }, MERGE.character);
  assert.equal((theirs.value as Doc).subtitle, '1 ур.');
  assert.deepEqual([theirs.taken, theirs.overridden], [['/subtitle'], []]);

  const both = merge(SHEET, (d) => { d.subtitle = 'экзорцист'; }, (d) => { d.subtitle = '1 ур.'; }, MERGE.character);
  assert.equal((both.value as Doc).subtitle, '1 ur.'.replace('ur', 'ур'));
  assert.deepEqual([both.taken, both.overridden], [['/subtitle'], ['/subtitle']]);
});

test('a list without a key and a key the schema does not know are each one unit', () => {
  const stats = merge(SHEET, (d) => { d.stats[0] = 18; }, (d) => { d.stats[5] = 9; }, MERGE.character);
  assert.deepEqual((stats.value as Doc).stats, [16, 14, 15, 10, 12, 9]);
  assert.deepEqual([stats.taken, stats.overridden], [['/stats'], ['/stats']]);

  const unknown = merge(SHEET, (d) => { d.houseRule.a = 2; }, (d) => { d.houseRule.b = [1]; }, MERGE.character);
  assert.deepEqual((unknown.value as Doc).houseRule, { a: 1, b: [1] });
  assert.deepEqual([unknown.taken, unknown.overridden], [['/houseRule'], ['/houseRule']]);

  const kept = merge(SHEET, (d) => { d.houseRule.a = 2; }, (d) => { d.notes = 'из файла'; }, MERGE.character);
  assert.deepEqual((kept.value as Doc).houseRule, { a: 2, b: [1, 2] });
  assert.equal((kept.value as Doc).notes, 'из файла');
  assert.deepEqual([kept.taken, kept.overridden], [['/notes'], []]);
});

test('a statblock fixed in the file meets hit points changed at the table: both survive', () => {
  const m = merge(SHEET, (d) => { d.vitals.hp = 7; }, (d) => { d.stats = [18, 14, 15, 10, 12, 8]; }, MERGE.character);
  assert.deepEqual((m.value as Doc).stats, [18, 14, 15, 10, 12, 8]);
  assert.equal((m.value as any).vitals.hp, 7);
  assert.deepEqual(m.taken, ['/stats']);
  assert.deepEqual(m.overridden, []);
});

test('inside vitals every number is its own unit', () => {
  const apart = merge(SHEET, (d) => { d.vitals.hp = 7; }, (d) => { d.vitals.hpMax = 14; d.vitals.hpTemp = 3; }, MERGE.character);
  assert.deepEqual([(apart.value as any).vitals.hp, (apart.value as any).vitals.hpMax, (apart.value as any).vitals.hpTemp], [7, 14, 3]);
  assert.deepEqual([apart.taken, apart.overridden], [['/vitals/hpMax', '/vitals/hpTemp'], []]);

  const clash = merge(SHEET, (d) => { d.vitals.hp = 7; }, (d) => { d.vitals.hp = 12 - 9; }, MERGE.character);
  assert.equal((clash.value as any).vitals.hp, 3);
  assert.deepEqual([clash.taken, clash.overridden], [['/vitals/hp'], ['/vitals/hp']]);
});

const counters = (m: { value: object }) => (m.value as any).vitals.counters as Array<{ id: string; cur: number }>;
const ids = (m: { value: object }) => counters(m).map((c) => c.id);

test('counters are matched by id: changes of different counters both survive', () => {
  const m = merge(SHEET, (d) => { d.vitals.counters[0].cur = 1; }, (d) => { d.vitals.counters[2].cur = 0; }, MERGE.character);
  assert.deepEqual(counters(m).map((c) => c.cur), [1, 1, 0]);
  assert.deepEqual([m.taken, m.overridden], [['/vitals/counters/luck'], []]);
});

test('one counter changed on both sides: the file wins and the counter is named', () => {
  const m = merge(SHEET, (d) => { d.vitals.counters[0].cur = 1; }, (d) => { d.vitals.counters[0].max = 6; }, MERGE.character);
  assert.deepEqual(counters(m)[0], { id: 'ce', name: 'Проклятая энергия', cur: 4, max: 6 });
  assert.deepEqual([m.taken, m.overridden], [['/vitals/counters/ce'], ['/vitals/counters/ce']]);
});

test('a counter added on either side is kept: the order of the file first, then what only the table added', () => {
  const add = (id: string): Edit => (d) => { d.vitals.counters.push({ id, name: id, cur: 0, max: null }); };
  const m = merge(SHEET, add('ours-new'), (d) => { d.vitals.counters.unshift({ id: 'theirs-new', name: 'x', cur: 0, max: null }); }, MERGE.character);
  assert.deepEqual(ids(m), ['theirs-new', 'ce', 'focus', 'luck', 'ours-new']);
  assert.deepEqual([m.taken, m.overridden], [['/vitals/counters/theirs-new'], []]);

  const same = merge(SHEET, add('both'), add('both'), MERGE.character);
  assert.deepEqual(ids(same), ['ce', 'focus', 'luck', 'both']);
  assert.deepEqual([same.taken, same.overridden], [['/vitals/counters/both'], []]);
});

test('a counter removed on one side and untouched on the other is removed', () => {
  const ours = merge(SHEET, (d) => { d.vitals.counters.splice(1, 1); }, none, MERGE.character);
  assert.deepEqual(ids(ours), ['ce', 'luck']);
  assert.deepEqual([ours.taken, ours.overridden], [[], []]);

  const theirs = merge(SHEET, (d) => { d.vitals.counters[0].cur = 0; }, (d) => { d.vitals.counters.splice(1, 1); }, MERGE.character);
  assert.deepEqual(ids(theirs), ['ce', 'luck']);
  assert.equal(counters(theirs)[0].cur, 0);
  assert.deepEqual([theirs.taken, theirs.overridden], [['/vitals/counters/focus'], []]);
});

test('a counter removed on one side and changed on the other takes the state of the file', () => {
  const gone = merge(SHEET, (d) => { d.vitals.counters[1].cur = 0; }, (d) => { d.vitals.counters.splice(1, 1); }, MERGE.character);
  assert.deepEqual(ids(gone), ['ce', 'luck']);
  assert.deepEqual([gone.taken, gone.overridden], [['/vitals/counters/focus'], ['/vitals/counters/focus']]);

  const back = merge(SHEET, (d) => { d.vitals.counters.splice(1, 1); }, (d) => { d.vitals.counters[1].cur = 0; }, MERGE.character);
  assert.deepEqual(ids(back), ['ce', 'focus', 'luck']);
  assert.equal(counters(back)[1].cur, 0);
  assert.deepEqual([back.taken, back.overridden], [['/vitals/counters/focus'], ['/vitals/counters/focus']]);
});

test('the order of a keyed list is a unit of its own, named by the list', () => {
  const swap: Edit = (d) => { d.vitals.counters.reverse(); };
  const rotate: Edit = (d) => { d.vitals.counters.push(d.vitals.counters.shift()); };

  const ours = merge(SHEET, swap, (d) => { d.vitals.counters[0].cur = 0; d.vitals.counters.push({ id: 'new', name: 'n', cur: 0, max: null }); }, MERGE.character);
  assert.deepEqual(ids(ours), ['luck', 'focus', 'ce', 'new']);
  assert.equal(counters(ours)[2].cur, 0);
  assert.deepEqual([ours.taken, ours.overridden], [['/vitals/counters/ce', '/vitals/counters/new'], []]);

  const theirs = merge(SHEET, (d) => { d.vitals.counters[0].cur = 0; }, swap, MERGE.character);
  assert.deepEqual(ids(theirs), ['luck', 'focus', 'ce']);
  assert.equal(counters(theirs)[2].cur, 0);
  assert.deepEqual([theirs.taken, theirs.overridden], [['/vitals/counters'], []]);

  const same = merge(SHEET, swap, swap, MERGE.character);
  assert.deepEqual(ids(same), ['luck', 'focus', 'ce']);
  assert.deepEqual([same.taken, same.overridden], [['/vitals/counters'], []]);

  const clash = merge(SHEET, swap, rotate, MERGE.character);
  assert.deepEqual(ids(clash), ['focus', 'luck', 'ce']);
  assert.deepEqual([clash.taken, clash.overridden], [['/vitals/counters'], ['/vitals/counters']]);
});

test('a counter the table put between two others stays there while the file changes something else', () => {
  const between: Edit = (d) => { d.vitals.counters.splice(1, 0, { id: 'mid', name: 'm', cur: 0, max: null }); };
  const m = merge(SHEET, between, (d) => { d.name = 'Юкио'; }, MERGE.character);
  assert.deepEqual(ids(m), ['ce', 'mid', 'focus', 'luck']);
  assert.deepEqual([m.taken, m.overridden], [['/name'], []]);

  // the file put one in as well: each keeps its place among the counters both sides have
  const both = merge(SHEET, between, (d) => { d.vitals.counters.splice(2, 0, { id: 'file', name: 'f', cur: 0, max: null }); }, MERGE.character);
  assert.deepEqual(ids(both), ['ce', 'mid', 'focus', 'file', 'luck']);
  assert.deepEqual([both.taken, both.overridden], [['/vitals/counters/file'], []]);
});

test('a counter both sides added at different places stands where the table put it', () => {
  const item = { id: 'twin', name: 't', cur: 0, max: null };
  const m = merge(SHEET, (d) => { d.vitals.counters.unshift(item); }, (d) => { d.vitals.counters.push(item); }, MERGE.character);
  assert.deepEqual(ids(m), ['twin', 'ce', 'focus', 'luck']);
  assert.deepEqual([m.taken, m.overridden], [['/vitals/counters/twin'], []]);
});

test('a list whose items cannot be told apart by the key is merged as one unit', () => {
  const twins: Doc = { vitals: { counters: [{ id: 'a', cur: 1 }, { id: 'a', cur: 2 }] } };
  const m = merge(twins, (d) => { d.vitals.counters[0].cur = 5; }, (d) => { d.vitals.counters[1].cur = 7; }, MERGE.character);
  assert.deepEqual(counters(m).map((c) => c.cur), [1, 7]);
  assert.deepEqual([m.taken, m.overridden], [['/vitals/counters'], ['/vitals/counters']]);

  const odd: Doc = { vitals: { counters: [{ id: 'a' }, 5, null] } };
  const kept = merge(odd, (d) => { d.vitals.counters.push('x'); }, none, MERGE.character);
  assert.deepEqual((kept.value as any).vitals.counters, [{ id: 'a' }, 5, null, 'x']);
  assert.deepEqual([kept.taken, kept.overridden], [[], []]);
});

test('where the three do not all hold an object, the member named by the schema is one unit', () => {
  const flat: Doc = { vitals: 5, name: 'x' };
  const m = merge(flat, (d) => { d.vitals = { hp: 1 }; }, (d) => { d.vitals = { hp: 2 }; }, MERGE.character);
  assert.deepEqual((m.value as Doc).vitals, { hp: 2 });
  assert.deepEqual([m.taken, m.overridden], [['/vitals'], ['/vitals']]);
});

// Remarks and the rest of an ability, as a file would give them; fx is one unit whatever is inside.
const ABILITY: Doc = JSON.parse(`{
  "name": "Усиленный удар", "status": "draft", "range": 5,
  "remarks": [
    { "at": 1794510000000, "text": "Сделай удар резче", "done": false },
    { "at": 1794510000500, "text": "Звук позже", "done": false }
  ],
  "icon": { "glyph": "拳", "color": "#4aa3ff" },
  "target": { "kind": "token" },
  "fx": { "blocks": [{ "type": "aura", "dur": 0.7 }, { "type": "strike", "id": "punch", "at": 0.25 }] }
}`);

test('remarks are matched by their time: the developer resolves one while the GM adds another', () => {
  const m = merge(
    ABILITY,
    (d) => { d.remarks.push({ at: 1794510001000, text: 'И тряску', done: false }); },
    (d) => { d.remarks[0].done = true; d.remarks[0].reply = 'windup 0.18'; d.fx.blocks[0].dur = 0.5; },
    MERGE.ability,
  );
  assert.deepEqual((m.value as any).remarks, [
    { at: 1794510000000, text: 'Сделай удар резче', done: true, reply: 'windup 0.18' },
    { at: 1794510000500, text: 'Звук позже', done: false },
    { at: 1794510001000, text: 'И тряску', done: false },
  ]);
  assert.equal((m.value as any).fx.blocks[0].dur, 0.5);
  assert.deepEqual([m.taken, m.overridden], [['/remarks/1794510000000', '/fx'], []]);
});

test('fx, target and icon are units: where the inspector and the file both changed one, the file wins whole', () => {
  const m = merge(
    ABILITY,
    (d) => { d.fx.blocks[1].at = 0.3; d.icon.color = '#ffffff'; d.range = 10; },
    (d) => { d.fx.blocks[0].dur = 0.5; d.icon.glyph = '*'; },
    MERGE.ability,
  );
  assert.deepEqual((m.value as any).fx, { blocks: [{ type: 'aura', dur: 0.5 }, { type: 'strike', id: 'punch', at: 0.25 }] });
  assert.deepEqual((m.value as any).icon, { glyph: '*', color: '#4aa3ff' });
  assert.equal((m.value as Doc).range, 10);
  assert.deepEqual([m.taken, m.overridden], [['/icon', '/fx'], ['/icon', '/fx']]);
});

test('the policy of the campaign is merged switch by switch', () => {
  const settings: Doc = { title: 'Кампания', statLabels: ['1', '2', '3', '4', '5', '6'], policy: { claims: true, playerCreate: true, maxOwned: 4 } };
  const m = merge(settings, (d) => { d.policy.maxOwned = 2; d.title = 'Сессия'; }, (d) => { d.policy.claims = false; d.statLabels[0] = 'СИЛ'; }, MERGE.settings);
  assert.deepEqual(m.value, { title: 'Сессия', statLabels: ['СИЛ', '2', '3', '4', '5', '6'], policy: { claims: false, playerCreate: true, maxOwned: 2 } });
  assert.deepEqual([m.taken, m.overridden], [['/statLabels', '/policy/claims'], []]);
});

test('the keys of the result follow the file, then come the keys only the table has', () => {
  const base: Doc = { a: 1, b: 2, c: 3 };
  const m = merge3(base, { a: 1, b: 2, c: 3, mine: true }, { c: 3, yours: true, a: 1, b: 2 }, {});
  assert.deepEqual(Object.keys(m.value), ['c', 'yours', 'a', 'b', 'mine']);
  const vitals = merge3({ vitals: { hp: 1, hpMax: 2 } }, { vitals: { hp: 1, hpMax: 2, note: 'x' } }, { vitals: { hpMax: 2, hp: 5 } }, MERGE.character);
  assert.deepEqual(Object.keys((vitals.value as any).vitals), ['hpMax', 'hp', 'note']);
});

test('a pointer escapes the slash and the tilde of a key', () => {
  const base: Doc = { 'a/b': 1, 'm~n': 1, vitals: { counters: [{ id: 'x/y', cur: 1 }] } };
  const m = merge(base, none, (d) => { d['a/b'] = 2; d['m~n'] = 2; d.vitals.counters[0].cur = 2; }, MERGE.character);
  assert.deepEqual(m.taken, ['/a~1b', '/m~0n', '/vitals/counters/x~1y']);
});

test('a key called like something every object has is merged like any other', () => {
  const base = JSON.parse('{ "toString": 1, "constructor": { "a": 1 }, "name": "x" }');
  const theirs = JSON.parse('{ "toString": 2, "constructor": { "a": 1 }, "name": "x" }');
  const ours = JSON.parse('{ "toString": 1, "constructor": { "a": 2 }, "name": "x" }');
  const m = merge3(base, ours, theirs, MERGE.character);
  assert.equal(JSON.stringify(m.value), '{"toString":2,"constructor":{"a":2},"name":"x"}');
  assert.deepEqual([m.taken, m.overridden], [['/toString'], []]);
  assert.deepEqual(changedPaths(ours, theirs, MERGE.character), ['/toString', '/constructor']);
});

test('what is not an object at the top is one unit, named by the empty pointer', () => {
  const m = merge3([1, 2], [1, 2, 3], [0, 2], {});
  assert.deepEqual(m, { value: [0, 2], taken: [''], overridden: [''] });
  assert.deepEqual(changedPaths([1], [2], {}), ['']);
  assert.deepEqual(changedPaths([1], [1], {}), []);
});

test('changedPaths lists the units that differ, in the order of the second value', () => {
  const b = copy(SHEET) as any;
  b.name = 'Юкио';
  b.stats[0] = 1;
  b.vitals.hp = 3;
  b.vitals.counters[1].cur = 0;
  b.vitals.counters.splice(2, 1);
  b.vitals.counters.push({ id: 'new', name: 'n', cur: 0, max: null });
  b.houseRule.a = 2;
  b.added = true;
  delete b.notes;
  assert.deepEqual(changedPaths(SHEET, b, MERGE.character), [
    '/name', '/stats', '/vitals/hp', '/vitals/counters/focus', '/vitals/counters/new', '/vitals/counters/luck', '/houseRule', '/added', '/notes',
  ]);
  assert.deepEqual(changedPaths(SHEET, copy(SHEET), MERGE.character), []);
  // without a schema every top-level key is a unit
  assert.deepEqual(changedPaths(SHEET, b, {}), ['/name', '/stats', '/vitals', '/houseRule', '/added', '/notes']);

  const moved = copy(SHEET) as any;
  moved.vitals.counters.reverse();
  assert.deepEqual(changedPaths(SHEET, moved, MERGE.character), ['/vitals/counters']);
});

// ── Properties over random edits ─────────────────────────────────────────────

function randomEdit(rnd: () => number): Edit {
  const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)];
  const steps: Edit[] = [];
  for (let n = Math.floor(rnd() * 4); n > 0; n--) {
    const value = pick<unknown>([0, 1, 2, 'a', 'b', null, [1], { x: 1 }]);
    const id = pick(['ce', 'focus', 'luck', 'n1', 'n2']);
    const place = rnd();
    steps.push(pick<Edit>([
      (d) => { d.name = value; },
      (d) => { d.notes = value; },
      (d) => { delete d.kind; },
      (d) => { d.stats = [value]; },
      (d) => { d.vitals.hp = value; },
      (d) => { d.vitals.hpTemp = value; },
      (d) => { d.vitals.extra = value; },
      (d) => { d.houseRule = value; },
      (d) => { d.fresh = value; },
      (d) => { const c = d.vitals.counters.find((x: any) => x.id === id); if (c) c.cur = value; },
      (d) => { d.vitals.counters = d.vitals.counters.filter((x: any) => x.id !== id); },
      (d) => { if (!d.vitals.counters.some((x: any) => x.id === id)) d.vitals.counters.push({ id, cur: value }); },
      (d) => {
        const list = d.vitals.counters;
        if (!list.some((x: any) => x.id === id)) list.splice(Math.floor(place * (list.length + 1)), 0, { id, cur: value });
      },
      (d) => { d.vitals.counters.reverse(); },
      (d) => { d.vitals.counters.push(d.vitals.counters.shift()); },
    ]));
  }
  return (d) => { for (const step of steps) step(d); };
}

test('3 000 random merges keep the promises of the merge', () => {
  const rnd = mulberry32(20261113);
  const spec = MERGE.character;
  const sorted = (list: string[]) => [...list].sort();
  let overrides = 0;
  for (let n = 0; n < 3000; n++) {
    const base = freeze(copy(SHEET));
    const ours = copy(SHEET);
    randomEdit(rnd)(ours);
    const theirs = copy(SHEET);
    randomEdit(rnd)(theirs);
    freeze(ours);
    freeze(theirs);
    const m = merge3(base, ours, theirs, spec);
    const fromOurs = changedPaths(base, ours, spec);
    const fromTheirs = changedPaths(base, theirs, spec);

    // what the file changed is exactly what is reported as taken
    assert.deepEqual(sorted(m.taken), sorted(fromTheirs));
    // only a unit both sides changed can be overridden
    for (const pointer of m.overridden) assert.ok(fromOurs.includes(pointer) && fromTheirs.includes(pointer), pointer);
    if (fromOurs.length === 0) assert.ok(deepEqual(m.value, theirs));
    if (fromTheirs.length === 0) assert.ok(deepEqual(m.value, ours));
    if (deepEqual(ours, theirs)) assert.deepEqual(m.overridden, []);
    // nothing of the table is lost unless it is reported: every unit of ours that the result does not have is overridden
    for (const pointer of changedPaths(ours, m.value, spec)) {
      assert.ok(fromTheirs.includes(pointer), `${pointer} changed without the file changing it`);
      if (fromOurs.includes(pointer)) assert.ok(m.overridden.includes(pointer), `${pointer} of ours was lost silently`);
    }
    // the same three always give the same result, and merging the result again changes nothing
    assert.deepEqual(merge3(base, ours, theirs, spec), m);
    assert.ok(deepEqual(merge3(theirs, m.value, theirs, spec).value, m.value));
    overrides += m.overridden.length;
  }
  assert.ok(overrides > 100, `only ${overrides} overrides were exercised`);
});
