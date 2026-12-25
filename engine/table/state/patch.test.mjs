import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyCharPatch, applyTokenPatch, mergeCharPatch, mergeTokenPatch, splitCharPatch, splitTokenPatch,
} from './patch.ts';

const LOOK = { kind: 'standee', color: '#c8644a', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const BLUE = { ...LOOK, color: '#3355ff' };
const COUNTERS = [
  { id: 'ce', name: 'Проклятая энергия', cur: 6, max: 10 },
  { id: 'luck', name: 'Удача', cur: 1, max: null },
  { id: 'rage', name: 'Ярость', cur: 0, max: 3 },
];
const BODY = { rev: 7, id: 'yuli', kind: 'pc', owner: 'Аня', name: 'Юлий', subtitle: 'Первый курс', portrait: null, look: LOOK };
const card = (over = {}) => ({ view: 'card', ...BODY, hp: { hp: 31, hpMax: 31, hpTemp: 0 }, ...over });
const sheet = (over = {}) => ({
  view: 'sheet', ...BODY, unique: true, stats: [10, 11, 12, 13, 14, 15], defense: 15, speed: 30,
  vitals: { hp: 31, hpMax: 31, hpTemp: 0, counters: COUNTERS }, notes: 'старые заметки', abilities: ['punch', 'kick'], ...over,
});
const whole = (over = {}) => ({ ...sheet(), view: 'gm', gmNotes: 'тайна', ...over });
const token = (over = {}) => ({ rev: 3, id: 'tok1', char: 'yuli', p: [1, 0, 2], ry: 0.5, label: null, hidden: false, vitals: null, ...over });

/** A deep copy that is frozen all the way down: a write to it throws. */
function frozen(value) {
  const copy = structuredClone(value);
  const freeze = (v) => {
    if (v && typeof v === 'object') {
      Object.values(v).forEach(freeze);
      Object.freeze(v);
    }
    return v;
  };
  return freeze(copy);
}

// ── split ───────────────────────────────────────────────────────────────────

test('every field of a character patch goes into its lane', () => {
  const parts = splitCharPatch({
    name: 'Игнатий', subtitle: 'Сосуд', portrait: null, look: BLUE, stats: [1, 2, 3, 4, 5, 6], defense: 16, speed: 35,
    vitals: { hp: 24, hpMax: 40, hpTemp: 5 },
    counters: [{ op: 'set', id: 'ce', cur: 4 }, { op: 'remove', id: 'luck' }, { op: 'order', ids: ['rage', 'ce'] }],
    notes: { base: 'aaaa', text: 'новые' }, abilities: ['kick', 'punch'],
    gmNotes: { base: 'bbbb', text: 'секрет' }, owner: null, kind: 'npc', unique: false,
  });
  assert.deepEqual(parts, {
    play: { vitals: { hp: 24, hpTemp: 5 }, counters: [{ op: 'set', id: 'ce', cur: 4 }] },
    sheet: {
      name: 'Игнатий', subtitle: 'Сосуд', portrait: null, look: BLUE, stats: [1, 2, 3, 4, 5, 6], defense: 16, speed: 35,
      vitals: { hpMax: 40 },
      counters: [{ op: 'remove', id: 'luck' }, { op: 'order', ids: ['rage', 'ce'] }],
      abilities: ['kick', 'punch'], owner: null, kind: 'npc', unique: false,
    },
    notes: { notes: { base: 'aaaa', text: 'новые' } },
    gmNotes: { gmNotes: { base: 'bbbb', text: 'секрет' } },
  });
});

test('a lane without fields is not in the split', () => {
  assert.deepEqual(splitCharPatch({ vitals: { hp: 3 } }), { play: { vitals: { hp: 3 } } });
  assert.deepEqual(splitCharPatch({ name: 'Юлий' }), { sheet: { name: 'Юлий' } });
  assert.deepEqual(splitCharPatch({ vitals: { hpMax: 9 } }), { sheet: { vitals: { hpMax: 9 } } });
  assert.deepEqual(splitCharPatch({ notes: { base: 'a', text: 'b' } }), { notes: { notes: { base: 'a', text: 'b' } } });
  assert.deepEqual(splitCharPatch({}), {});
  assert.deepEqual(splitCharPatch({ vitals: {}, counters: [] }), {});
});

test('a counter set that carries the value and the structure is split in two', () => {
  assert.deepEqual(splitCharPatch({ counters: [{ op: 'set', id: 'ce', cur: 2, max: 12 }] }), {
    play: { counters: [{ op: 'set', id: 'ce', cur: 2 }] },
    sheet: { counters: [{ op: 'set', id: 'ce', max: 12 }] },
  });
  assert.deepEqual(splitCharPatch({ counters: [{ op: 'set', id: 'ce', cur: 2, name: 'ПЭ', max: null }] }), {
    play: { counters: [{ op: 'set', id: 'ce', cur: 2 }] },
    sheet: { counters: [{ op: 'set', id: 'ce', max: null, name: 'ПЭ' }] },
  });
});

test('a counter set with only a name or a maximum is structure', () => {
  assert.deepEqual(splitCharPatch({ counters: [{ op: 'set', id: 'ce', name: 'ПЭ' }, { op: 'set', id: 'luck', max: null }] }), {
    sheet: { counters: [{ op: 'set', id: 'ce', name: 'ПЭ' }, { op: 'set', id: 'luck', max: null }] },
  });
});

test('a new counter is structure', () => {
  const add = { op: 'add', name: 'Удача', cur: 0, max: null };
  assert.deepEqual(splitCharPatch({ counters: [add] }), { sheet: { counters: [add] } });
});

test('a token patch splits the same way', () => {
  assert.deepEqual(
    splitTokenPatch({
      hidden: true, label: 'Проклятие 3', vitals: { hp: 5, hpMax: 9, hpTemp: 1 },
      counters: [{ op: 'set', id: 'ce', cur: 1, max: 4 }, { op: 'remove', id: 'luck' }],
    }),
    {
      play: { vitals: { hp: 5, hpTemp: 1 }, counters: [{ op: 'set', id: 'ce', cur: 1 }] },
      sheet: { hidden: true, label: 'Проклятие 3', vitals: { hpMax: 9 }, counters: [{ op: 'set', id: 'ce', max: 4 }, { op: 'remove', id: 'luck' }] },
    },
  );
  assert.deepEqual(splitTokenPatch({ label: null }), { sheet: { label: null } });
  assert.deepEqual(splitTokenPatch({ vitals: { hp: 1 } }), { play: { vitals: { hp: 1 } } });
  assert.deepEqual(splitTokenPatch({}), {});
});

// ── merge ───────────────────────────────────────────────────────────────────

test('the later scalar, look, scores and ability list win', () => {
  const a = { name: 'А', subtitle: 'а', portrait: 'aaaaaaaaaaaaaaaaaaaa.png', look: LOOK, stats: [1, 1, 1, 1, 1, 1], defense: 1, abilities: ['punch'], owner: 'Аня', kind: 'pc' };
  const b = { name: 'Б', portrait: null, look: BLUE, stats: [2, 2, 2, 2, 2, 2], speed: 40, abilities: ['kick', 'punch'], owner: null, unique: true };
  assert.deepEqual(mergeCharPatch(a, b), {
    name: 'Б', subtitle: 'а', portrait: null, look: BLUE, stats: [2, 2, 2, 2, 2, 2], defense: 1, speed: 40,
    abilities: ['kick', 'punch'], owner: null, kind: 'pc', unique: true,
  });
});

test('a key that is present but undefined does not erase the earlier value', () => {
  assert.deepEqual(mergeCharPatch({ name: 'А', defense: 3 }, { name: undefined, defense: undefined, speed: 30 }), { name: 'А', defense: 3, speed: 30 });
  assert.deepEqual(mergeCharPatch({ vitals: { hp: 5 } }, { vitals: { hp: undefined, hpTemp: 2 } }), { vitals: { hp: 5, hpTemp: 2 } });
});

test('vitals merge number by number', () => {
  assert.deepEqual(mergeCharPatch({ vitals: { hp: 20, hpTemp: 3 } }, { vitals: { hp: 18, hpMax: 40 } }), { vitals: { hp: 18, hpTemp: 3, hpMax: 40 } });
  assert.deepEqual(mergeCharPatch({ vitals: { hp: 20 } }, { name: 'Б' }), { vitals: { hp: 20 }, name: 'Б' });
});

test('two sets of one counter fold into one', () => {
  const merged = mergeCharPatch(
    { counters: [{ op: 'set', id: 'ce', cur: 5 }, { op: 'set', id: 'luck', cur: 0 }] },
    { counters: [{ op: 'set', id: 'ce', cur: 4 }, { op: 'set', id: 'ce', name: 'ПЭ', max: null }] },
  );
  assert.deepEqual(merged, { counters: [{ op: 'set', id: 'ce', cur: 4, name: 'ПЭ', max: null }, { op: 'set', id: 'luck', cur: 0 }] });
});

test('a later remove drops the earlier ops of that counter, and nothing follows it', () => {
  const merged = mergeCharPatch(
    { counters: [{ op: 'set', id: 'ce', cur: 5 }, { op: 'set', id: 'luck', cur: 0 }] },
    { counters: [{ op: 'remove', id: 'ce' }, { op: 'remove', id: 'ce' }, { op: 'set', id: 'ce', cur: 1 }] },
  );
  assert.deepEqual(merged, { counters: [{ op: 'set', id: 'luck', cur: 0 }, { op: 'remove', id: 'ce' }] });
});

test('a later order replaces an earlier one', () => {
  const merged = mergeCharPatch(
    { counters: [{ op: 'order', ids: ['ce', 'luck', 'rage'] }, { op: 'remove', id: 'luck' }] },
    { counters: [{ op: 'order', ids: ['rage', 'ce'] }] },
  );
  assert.deepEqual(merged, { counters: [{ op: 'remove', id: 'luck' }, { op: 'order', ids: ['rage', 'ce'] }] });
});

test('new counters keep their place in the queue', () => {
  const add = { op: 'add', name: 'Удача', cur: 0, max: null };
  assert.deepEqual(
    mergeCharPatch({ counters: [add] }, { counters: [{ op: 'set', id: 'ce', cur: 1 }, add] }),
    { counters: [add, { op: 'set', id: 'ce', cur: 1 }, add] },
  );
});

test('a text keeps the first base and takes the last text', () => {
  assert.deepEqual(
    mergeCharPatch({ notes: { base: 'first', text: 'один' } }, { notes: { base: 'second', text: 'два' } }),
    { notes: { base: 'first', text: 'два' } },
  );
  assert.deepEqual(
    mergeCharPatch({ gmNotes: { base: 'first', text: 'один' } }, { gmNotes: { base: 'second', text: 'два' } }),
    { gmNotes: { base: 'first', text: 'два' } },
  );
  assert.deepEqual(mergeCharPatch({}, { notes: { base: 'second', text: 'два' } }), { notes: { base: 'second', text: 'два' } });
  assert.deepEqual(mergeCharPatch({ notes: { base: 'first', text: 'один' } }, {}), { notes: { base: 'first', text: 'один' } });
});

test('token patches merge like character patches', () => {
  assert.deepEqual(
    mergeTokenPatch(
      { hidden: true, label: 'Проклятие 3', vitals: { hp: 5 }, counters: [{ op: 'set', id: 'ce', cur: 3 }] },
      { hidden: false, label: null, vitals: { hpTemp: 2 }, counters: [{ op: 'set', id: 'ce', cur: 2 }] },
    ),
    { hidden: false, label: null, vitals: { hp: 5, hpTemp: 2 }, counters: [{ op: 'set', id: 'ce', cur: 2 }] },
  );
  assert.deepEqual(mergeTokenPatch({ label: 'А' }, {}), { label: 'А' });
});

// ── apply ───────────────────────────────────────────────────────────────────

test('a card takes what a card shows', () => {
  const next = applyCharPatch(card(), {
    name: 'Игнатий', subtitle: 'Сосуд', portrait: 'aaaaaaaaaaaaaaaaaaaa.png', look: BLUE, kind: 'npc', owner: null,
    vitals: { hp: 24, hpTemp: 5 }, stats: [1, 2, 3, 4, 5, 6], defense: 20, notes: { base: 'x', text: 'нет' },
  });
  assert.deepEqual(next, card({
    name: 'Игнатий', subtitle: 'Сосуд', portrait: 'aaaaaaaaaaaaaaaaaaaa.png', look: BLUE, kind: 'npc', owner: null,
    hp: { hp: 24, hpMax: 31, hpTemp: 5 },
  }));
});

test('a card without HP stays without it', () => {
  const npc = card({ kind: 'npc', owner: null, hp: null });
  assert.deepEqual(applyCharPatch(npc, { vitals: { hp: 3, hpMax: 9 } }), npc);
});

test('a sheet takes every field it has', () => {
  const next = applyCharPatch(sheet(), {
    name: 'Игнатий', subtitle: 'Сосуд', portrait: 'aaaaaaaaaaaaaaaaaaaa.png', look: BLUE, stats: [1, 2, 3, 4, 5, 6],
    defense: 16, speed: 35, vitals: { hp: 24, hpMax: 40, hpTemp: 5 }, notes: { base: 'x', text: 'новые заметки' },
    abilities: ['kick', 'punch'], owner: 'Боря', kind: 'npc', unique: false, gmNotes: { base: 'y', text: 'не для игрока' },
  });
  assert.deepEqual(next, sheet({
    name: 'Игнатий', subtitle: 'Сосуд', portrait: 'aaaaaaaaaaaaaaaaaaaa.png', look: BLUE, stats: [1, 2, 3, 4, 5, 6],
    defense: 16, speed: 35, vitals: { hp: 24, hpMax: 40, hpTemp: 5, counters: COUNTERS }, notes: 'новые заметки',
    abilities: ['kick', 'punch'], owner: 'Боря', kind: 'npc', unique: false,
  }));
  assert.equal('gmNotes' in next, false, 'a sheet has no GM notes to take');
});

test('the GM view takes the GM notes too', () => {
  const next = applyCharPatch(whole(), { gmNotes: { base: 'y', text: 'новая тайна' }, notes: { base: 'x', text: 'видно всем' } });
  assert.deepEqual(next, whole({ gmNotes: 'новая тайна', notes: 'видно всем' }));
});

test('counter ops set, remove and reorder', () => {
  const next = applyCharPatch(sheet(), {
    counters: [
      { op: 'set', id: 'ce', cur: 4 },
      { op: 'set', id: 'luck', name: 'Везение', max: 5 },
      { op: 'set', id: 'rage', max: null },
      { op: 'remove', id: 'luck' },
      { op: 'order', ids: ['rage', 'ce'] },
    ],
  });
  assert.deepEqual(next.vitals.counters, [
    { id: 'rage', name: 'Ярость', cur: 0, max: null },
    { id: 'ce', name: 'Проклятая энергия', cur: 4, max: 10 },
  ]);
});

test('an order that names only some counters leaves the rest behind them', () => {
  const next = applyCharPatch(sheet(), { counters: [{ op: 'order', ids: ['rage', 'ghost', 'rage'] }] });
  assert.deepEqual(next.vitals.counters.map((c) => c.id), ['rage', 'ce', 'luck']);
});

test('ops for a counter that is not there change nothing', () => {
  const next = applyCharPatch(sheet(), { counters: [{ op: 'set', id: 'ghost', cur: 1 }, { op: 'remove', id: 'ghost' }] });
  assert.deepEqual(next, sheet());
});

test('a new counter waits for the server', () => {
  const next = applyCharPatch(sheet(), { counters: [{ op: 'add', name: 'Удача', cur: 0, max: null }] });
  assert.deepEqual(next.vitals.counters, COUNTERS);
  const figurine = token({ vitals: { hp: 5, hpMax: 9, hpTemp: 0, counters: COUNTERS } });
  assert.deepEqual(applyTokenPatch(figurine, { counters: [{ op: 'add', name: 'Удача', cur: 0, max: null }] }), figurine);
});

test('a token takes the label and the hidden flag', () => {
  assert.deepEqual(applyTokenPatch(token(), { hidden: true, label: 'Проклятие 3' }), token({ hidden: true, label: 'Проклятие 3' }));
  assert.deepEqual(applyTokenPatch(token({ label: 'Проклятие 3' }), { label: null }), token({ label: null }));
  const aura = { r: 10, color: '#ff8800' };
  assert.deepEqual(applyTokenPatch(token(), { aura }), token({ aura }));
  assert.deepEqual(applyTokenPatch(token({ aura }), { hidden: true }), token({ aura, hidden: true }));
  assert.deepEqual(applyTokenPatch(token({ aura }), { aura: null }), token());
});

test('a token without vitals of its own ignores vitals and counters', () => {
  const next = applyTokenPatch(token(), { vitals: { hp: 1 }, counters: [{ op: 'set', id: 'ce', cur: 1 }] });
  assert.deepEqual(next, token());
});

test('a token with its own vitals takes them', () => {
  const figurine = token({ vitals: { hp: 5, hpMax: 9, hpTemp: 0, counters: COUNTERS } });
  const next = applyTokenPatch(figurine, { vitals: { hp: 2, hpTemp: 4 }, counters: [{ op: 'set', id: 'ce', cur: 0 }, { op: 'remove', id: 'rage' }] });
  assert.deepEqual(next.vitals, {
    hp: 2, hpMax: 9, hpTemp: 4,
    counters: [{ id: 'ce', name: 'Проклятая энергия', cur: 0, max: 10 }, { id: 'luck', name: 'Удача', cur: 1, max: null }],
  });
  assert.deepEqual(next.p, [1, 0, 2]);
});

test('a key that is present but undefined leaves the view alone', () => {
  assert.deepEqual(applyCharPatch(sheet(), { name: undefined, portrait: undefined, vitals: { hp: undefined }, counters: [{ op: 'set', id: 'ce', cur: undefined, max: undefined }] }), sheet());
  assert.deepEqual(applyTokenPatch(token(), { hidden: undefined, label: undefined }), token());
});

// ── nothing is ever changed in place ────────────────────────────────────────

test('split, merge and apply never write to what they were given', () => {
  const patch = frozen({
    name: 'Игнатий', look: BLUE, stats: [1, 2, 3, 4, 5, 6], vitals: { hp: 24, hpMax: 40 },
    counters: [{ op: 'set', id: 'ce', cur: 4, max: 9 }, { op: 'remove', id: 'luck' }, { op: 'order', ids: ['rage', 'ce'] }],
    notes: { base: 'x', text: 'новые' }, abilities: ['kick'],
  });
  const other = frozen({ vitals: { hpTemp: 1 }, counters: [{ op: 'set', id: 'ce', cur: 1 }, { op: 'order', ids: ['ce', 'rage'] }], notes: { base: 'z', text: 'ещё' } });
  splitCharPatch(patch);
  mergeCharPatch(patch, other);
  for (const view of [frozen(card()), frozen(sheet()), frozen(whole())]) applyCharPatch(view, patch);

  const tokenPatch = frozen({ hidden: true, vitals: { hp: 1, hpMax: 2 }, counters: [{ op: 'set', id: 'ce', cur: 0, name: 'ПЭ' }, { op: 'order', ids: ['luck', 'ce'] }] });
  splitTokenPatch(tokenPatch);
  mergeTokenPatch(tokenPatch, frozen({ label: 'А', counters: [{ op: 'remove', id: 'ce' }] }));
  applyTokenPatch(frozen(token()), tokenPatch);
  applyTokenPatch(frozen(token({ vitals: { hp: 5, hpMax: 9, hpTemp: 0, counters: COUNTERS } })), tokenPatch);
});

test('what comes out shares no array with what went in', () => {
  const patch = { stats: [1, 2, 3, 4, 5, 6], abilities: ['kick'], counters: [{ op: 'order', ids: ['rage', 'ce'] }] };
  const merged = mergeCharPatch(patch, {});
  merged.stats[0] = 99;
  merged.abilities.push('punch');
  merged.counters[0].ids.push('luck');
  assert.deepEqual(patch, { stats: [1, 2, 3, 4, 5, 6], abilities: ['kick'], counters: [{ op: 'order', ids: ['rage', 'ce'] }] });

  const view = sheet();
  const applied = applyCharPatch(view, patch);
  applied.stats[1] = 99;
  applied.vitals.counters.pop();
  assert.deepEqual(patch.stats, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(view, sheet());
});

test('condition steps of a figurine fold by id while they wait, and never pass what the server reads', () => {
  let p = {};
  for (let i = 0; i < 60; i++) p = mergeTokenPatch(p, { conditions: [{ id: i % 2 ? 'prone' : 'stunned', set: i % 3 ? { n: i % 5 + 1 } : null }] });
  assert.ok(p.conditions.length <= 32);
  assert.deepEqual(mergeTokenPatch({ conditions: [{ id: 'prone', set: {} }] }, { conditions: [{ id: 'prone', set: { rounds: 2 } }] }), { conditions: [{ id: 'prone', set: { rounds: 2 } }] });
});
