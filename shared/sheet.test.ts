import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from './limits.ts';
import { MERGE, merge3 } from './merge.ts';
import { dropPrivate, fitAuthors, gmVisAllowed, inventoryAuthors, invVis, itemVis, isOverrideKey, isRollRef, readsItem, readsVis, settleAuthors, SKILLS } from './sheet.ts';
import { sheetOpClass, sheetOpsRefusal } from './sheet-ops.ts';

const item = (name: string, by: string) => ({ id: name === 'нож' ? 'knife' : name === 'лук' ? 'bow' : name === 'ключ' ? 'key' : 'map', name, qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by });

test('who reads an item: its author\'s visibility for the inventory; a player without a choice keeps theirs private, the GM\'s are for the GM', () => {
  const inv = { vis: { 'боря': 'party' as const }, items: [] };
  assert.equal(invVis(inv, 'аня'), 'me');
  assert.equal(invVis(inv, ''), 'gm');
  assert.equal(invVis(inv, 'боря'), 'party');
  assert.deepEqual((['card', 'sheet', 'gm'] as const).map((r) => readsItem(inv, item('нож', 'аня'), r, 'аня')), [false, true, false]);
  assert.equal(readsItem(inv, item('нож', 'аня'), 'sheet', 'вика'), false);
  assert.deepEqual((['card', 'sheet', 'gm'] as const).map((r) => readsItem(inv, item('карта', ''), r, 'вика')), [false, true, true]);
  assert.deepEqual((['card', 'sheet', 'gm'] as const).map((r) => readsItem(inv, item('лук', 'боря'), r, null)), [true, true, true]);
  // one the GM read before it was handed over: never less than to the GM, never narrower than its author's choice
  const given = { ...item('нож', 'аня'), gmReads: true as const };
  assert.deepEqual((['card', 'sheet', 'gm'] as const).map((r) => readsItem(inv, given, r, 'аня')), [false, true, true]);
  assert.equal(itemVis({ ...inv, vis: { аня: 'party' } }, given), 'party');
});

test('who reads a block or an element: «только мне» its author while they own the sheet, «ведущему» the owner and the GM, «партии» everybody', () => {
  const levels = ['card', 'sheet', 'gm'] as const;
  assert.deepEqual(levels.map((r) => readsVis({ vis: 'party' }, r, 'аня')), [true, true, true]);
  assert.deepEqual(levels.map((r) => readsVis({ vis: 'gm' }, r, 'аня')), [false, true, true]);
  assert.deepEqual(levels.map((r) => readsVis({ vis: 'me', by: 'аня' }, r, 'аня')), [false, true, false]);
  // a later owner and a sheet nobody owns read none of it
  assert.equal(readsVis({ vis: 'me', by: 'аня' }, 'sheet', 'боря'), false);
  assert.equal(readsVis({ vis: 'me', by: 'аня' }, 'sheet', null), false);
  assert.equal(readsVis({ vis: 'me' }, 'sheet', 'аня'), false);
});

test("a copy keeps only what is private to the copier; a private element without an author is the owner's, or the GM's on a sheet nobody owns", () => {
  const c = {
    owner: 'Аня',
    bio: [{ id: 'a', title: 'a', text: '', vis: 'me' as const, by: 'аня' }, { id: 'b', title: 'b', text: '', vis: 'gm' as const }],
    records: {
      people: [], diary: [],
      inventory: { vis: { 'боря': 'me' as const, 'вика': 'gm' as const }, items: [item('нож', 'аня'), item('лук', 'боря'), item('ключ', 'вика'), item('карта', '')] },
      pages: [{ id: 'p', title: 'p', text: '', vis: 'me' as const, by: 'боря' }, { id: 'q', title: 'q', text: '', vis: 'party' as const }],
    },
  };
  const byGm = dropPrivate(c, []);
  assert.deepEqual(byGm.bio.map((b) => b.id), ['b']);
  assert.deepEqual(byGm.records.pages.map((p) => p.id), ['q']);
  // Аня's items are private by default, Боря's by choice; Вика's are for the GM, the GM's too
  assert.deepEqual(byGm.records.inventory, { vis: { 'вика': 'gm' }, items: [item('ключ', 'вика'), item('карта', '')] });
  const byAnya = dropPrivate(c, ['аня']);
  assert.deepEqual(byAnya.bio.map((b) => b.id), ['a', 'b']);
  assert.deepEqual(byAnya.records.pages.map((p) => p.id), ['q']);
  assert.deepEqual(byAnya.records.inventory.items.map((i) => i.name), ['нож', 'ключ', 'карта']);

  const loose = {
    owner: null as string | null,
    bio: [{ id: 'a', title: 'a', text: '', vis: 'me' as const }, { id: 'b', title: 'b', text: '', vis: 'gm' as const, by: 'x' }],
    records: { people: [], diary: [], inventory: { vis: { '': 'me' as const }, items: [] }, pages: [] },
  };
  const owned = structuredClone(loose);
  settleAuthors(owned, 'аня');
  assert.deepEqual(owned.bio, [{ id: 'a', title: 'a', text: '', vis: 'me', by: 'аня' }, { id: 'b', title: 'b', text: '', vis: 'gm' }]);
  // the GM's own items are never private
  assert.deepEqual(owned.records.inventory, { vis: { '': 'gm' }, items: [] });
  const nobody = structuredClone(loose);
  settleAuthors(nobody, null);
  assert.equal(nobody.bio[0].vis, 'gm');
  assert.equal(nobody.bio[1].by, undefined);
});

test('the 18 skills of the fifth edition and no others', () => {
  assert.equal(SKILLS.length, 18);
  assert.equal(new Set(SKILLS.map((s) => s.id)).size, 18);
  assert.ok(SKILLS.every((s) => s.stat >= 0 && s.stat <= 5));
  assert.ok(!SKILLS.some((s) => ['computers', 'streetwise', 'vehicles', 'mechanics'].includes(s.id)));
});

test('each skill carries the Russian label of the approved mockup', () => {
  assert.equal(new Set(SKILLS.map((s) => s.label)).size, 18);
  const label = (id: string) => SKILLS.find((s) => s.id === id)?.label;
  assert.deepEqual(['stealth', 'perception', 'investigation', 'animal-handling'].map(label), ['Скрытность', 'Восприятие', 'Анализ', 'Уход за животными']);
});

test('the keys of manual replacements and the rolls a cell may name', () => {
  for (const k of ['defense', 'initiative', 'passive', 'prof', 'ceDc', 'ceAttack', 'save.0', 'save.5', 'skill.stealth', 'custom.driving', 'hit.fist']) {
    assert.ok(isOverrideKey(k), k);
  }
  for (const k of ['hp', 'save.6', 'skill.computers', 'custom.Bad Id', 'hit.', 'speed', '__proto__']) assert.ok(!isOverrideKey(k), k);
  for (const r of ['init', 'ce', 'stat.0', 'save.3', 'skill.perception', 'custom.driving']) assert.ok(isRollRef(r), r);
  for (const r of ['stat.6', 'skill.streetwise', 'damage', '']) assert.ok(!isRollRef(r), r);
});

test('the class of an op: what «Игра» changes is open under the lock, what «Правка» changes is not, an item technique is the GM\'s', () => {
  const item = { name: 'x', qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null };
  const cases: Array<[Parameters<typeof sheetOpClass>[0], string]> = [
    [{ op: 'set', set: { conditions: [], deathSaves: { ok: 0, fail: 0 }, inventoryVis: 'gm' } }, 'play'],
    [{ op: 'set', set: { conditions: [], level: 2 } }, 'sheet'],
    [{ op: 'skill', id: 'athletics', prof: 1 }, 'sheet'],
    [{ op: 'override', key: 'defense', value: 1 }, 'sheet'],
    [{ op: 'counter', id: 'c', pinned: true }, 'play'],
    [{ op: 'counter', id: 'c', reset: 'short' }, 'sheet'],
    [{ op: 'add', list: 'pages', item: { title: 'x', text: '' } }, 'play'],
    [{ op: 'add', list: 'items', item }, 'play'],
    [{ op: 'add', list: 'items', item: { ...item, counter: 'c' } }, 'sheet'],
    [{ op: 'add', list: 'items', item: { ...item, ability: 'a' } }, 'gm'],
    [{ op: 'add', list: 'bio', item: { title: 'x', text: '' } }, 'sheet'],
    [{ op: 'patch', list: 'bio', id: 'b', set: { text: 'x', vis: 'party' } }, 'play'],
    [{ op: 'patch', list: 'bio', id: 'b', set: { title: 'x' } }, 'sheet'],
    [{ op: 'patch', list: 'items', id: 'i', set: { qty: 2, worn: true } }, 'play'],
    [{ op: 'patch', list: 'items', id: 'i', set: { attack: null } }, 'sheet'],
    [{ op: 'remove', list: 'features', id: 'f' }, 'sheet'],
    [{ op: 'order', list: 'diary', ids: [] }, 'play'],
    [{ op: 'quick', id: 'd', text: 'x' }, 'play'],
  ];
  for (const [op, want] of cases) assert.equal(sheetOpClass(op), want, JSON.stringify(op));
  assert.equal(sheetOpsRefusal('аня', [{ op: 'skill', id: 'athletics', prof: 1 }], true), 'locked');
  assert.equal(sheetOpsRefusal('аня', [{ op: 'skill', id: 'athletics', prof: 1 }], false), null);
  assert.equal(sheetOpsRefusal('аня', [{ op: 'add', list: 'items', item: { ...item, ability: 'a' } }], false), 'forbidden');
  assert.equal(sheetOpsRefusal(null, [{ op: 'add', list: 'items', item: { ...item, ability: 'a' } }], true), null);
});

test('the limits of the spec live in shared/limits.ts', () => {
  assert.deepEqual(
    [LIMITS.counters, LIMITS.features, LIMITS.attacks, LIMITS.items, LIMITS.sections, LIMITS.customSkills, LIMITS.people, LIMITS.pages, LIMITS.diary],
    [24, 40, 40, 200, 16, 30, 100, 200, 200],
  );
});

test('an outside edit of one page merges with a table edit of another; neither overrides the other', () => {
  const page = (id: string, text: string) => ({ id, title: id, text, vis: 'gm' as const });
  const sheet = (a: string, b: string) => ({ records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [page('a', a), page('b', b)] } });
  const m = merge3(sheet('', ''), sheet('стол', ''), sheet('', 'файл'), MERGE.character);
  assert.deepEqual(m.value.records.pages.map((p) => p.text), ['стол', 'файл']);
  assert.deepEqual(m.overridden, []);
});

test('an inventory a write leaves: within the limit as it is; past it, the choices of authors without an item and none of `keep` go first; still past it, null', () => {
  const max = LIMITS.inventoryAuthors;
  const keys = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `${tag} ${i}`);
  const items = (authors: string[]) => authors.map((by, i) => ({ ...item('карта', by), id: `item-${i}` }));
  const choices = (authors: string[]) => Object.fromEntries(authors.map((a) => [a, 'gm' as const]));
  assert.deepEqual([...inventoryAuthors({ vis: { 'аня': 'gm' }, items: items(['аня', 'боря', '']) })].sort(), ['', 'аня', 'боря']);
  const full = { vis: choices(keys(max, 'ушёл')), items: [] };
  assert.equal(fitAuthors(full, ['ушёл 0']), full);
  // one more choice: everyone who left without an item makes way, except whom `keep` names
  const over = { vis: { ...full.vis, 'новый': 'party' as const }, items: [] };
  assert.deepEqual(fitAuthors(over, ['новый', 'ушёл 3']), { vis: { 'ушёл 3': 'gm', 'новый': 'party' }, items: [] });
  // authors with items keep their choices
  const owning = { vis: { ...choices(keys(2, 'с вещью')), ...full.vis }, items: items(keys(2, 'с вещью')) };
  assert.deepEqual(fitAuthors(owning, [])!.vis, choices(keys(2, 'с вещью')));
  // every author owns an item: nothing can make way
  const crowded = { vis: { 'новый': 'gm' as const }, items: items(keys(max, 'с вещью')) };
  assert.equal(fitAuthors(crowded, ['новый']), null);
  assert.equal(fitAuthors({ vis: {}, items: items([...keys(max, 'с вещью'), 'новый']) }, ['новый']), null);
});

test('the GM writes «только мне» of his own too (author ""): only the GM reads it, never the owner or the party; a copy and a new owner do not take it', () => {
  const levels = ['card', 'sheet', 'gm'] as const;
  assert.deepEqual(levels.map((r) => readsVis({ vis: 'me', by: '' }, r, 'аня')), [false, false, true]);
  assert.deepEqual(levels.map((r) => readsVis({ vis: 'me', by: '' }, r, null)), [false, false, true]);
  const c = { owner: 'Аня', bio: [], records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [{ id: 'g', title: 'g', text: '', vis: 'me' as const, by: '' }] } };
  const read = structuredClone(c);
  settleAuthors(read, 'аня');
  assert.equal(read.records.pages[0].by, '', 'a file keeps the GM as the author');
  assert.deepEqual(dropPrivate(c, ['аня']).records.pages, []);
});

test('ruling M10: on a sheet with an owner the GM never widens what he did not write; his own «только мне» and an ownerless sheet are his to open', () => {
  const owned = true;
  // a player's «ведущему» or «партии» element (no author is kept for them): only narrowing party → gm
  assert.equal(gmVisAllowed({ vis: 'gm' }, 'party', owned), false);
  assert.equal(gmVisAllowed({ vis: 'gm' }, 'me', owned), false, 'taking it away from its owner is not his either');
  assert.equal(gmVisAllowed({ vis: 'party' }, 'me', owned), false);
  assert.equal(gmVisAllowed({ vis: 'party' }, 'gm', owned), true);
  assert.equal(gmVisAllowed({ vis: 'gm' }, 'gm', owned), true, 'the same visibility is no change');
  // his own private element: any reader he picks
  for (const to of ['me', 'gm', 'party'] as const) assert.equal(gmVisAllowed({ vis: 'me', by: '' }, to, owned), true);
  // an NPC nobody owns: the GM's sheet
  for (const from of ['gm', 'party'] as const) for (const to of ['me', 'gm', 'party'] as const) assert.equal(gmVisAllowed({ vis: from }, to, false), true);
});
