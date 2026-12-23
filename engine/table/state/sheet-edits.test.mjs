import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultSheetV2 } from '../../../shared/model.ts';
import {
  addElement, orderList, patchElement, pinCounter, quickNote, removeElement, setCounterReset, setOverride, setSheet, setSkill,
} from './edits.ts';
import { applyCharPatch, mergeCharPatch, splitCharPatch } from './patch.ts';

const LOOK = { kind: 'standee', color: '#c8644a', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const page = (id, vis) => (vis === 'me' ? { id, title: id, text: '', vis, by: 'аня' } : { id, title: id, text: '', vis });
const sheet = (over = {}) => ({
  view: 'sheet', rev: 1, id: 'yuli', kind: 'pc', unique: true, owner: 'Аня', name: 'Юлий', subtitle: '', portrait: null, look: LOOK,
  stats: [10, 11, 12, 13, 14, 15], defense: 15, speed: 30,
  vitals: { hp: 31, hpMax: 31, hpTemp: 0, counters: [{ id: 'ce', name: 'ПЭ', cur: 6, max: 10, reset: 'none', pinned: true }] },
  notes: '', abilities: [], ...defaultSheetV2(),
  records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [page('a', 'me'), page('b', 'gm'), page('c', 'party')] },
  ...over,
});

test('each builder makes one op of the sheet', () => {
  assert.deepEqual(setSheet({ level: 2 }), { ops: [{ op: 'set', set: { level: 2 } }] });
  assert.deepEqual(setSkill('athletics', 1), { ops: [{ op: 'skill', id: 'athletics', prof: 1 }] });
  assert.deepEqual(setOverride('defense', null), { ops: [{ op: 'override', key: 'defense', value: null }] });
  assert.deepEqual(setCounterReset('ce', 'long'), { ops: [{ op: 'counter', id: 'ce', reset: 'long' }] });
  assert.deepEqual(pinCounter('ce', false), { ops: [{ op: 'counter', id: 'ce', pinned: false }] });
  assert.deepEqual(addElement('pages', { id: 'p1', title: 'x', text: '' }), { ops: [{ op: 'add', list: 'pages', item: { id: 'p1', title: 'x', text: '' } }] });
  assert.deepEqual(patchElement('pages', 'p1', { text: 'y' }), { ops: [{ op: 'patch', list: 'pages', id: 'p1', set: { text: 'y' } }] });
  assert.deepEqual(removeElement('pages', 'p1'), { ops: [{ op: 'remove', list: 'pages', id: 'p1' }] });
  assert.deepEqual(orderList('pages', ['b', 'a']), { ops: [{ op: 'order', list: 'pages', ids: ['b', 'a'] }] });
  assert.deepEqual(quickNote('s1', 'строка'), { ops: [{ op: 'quick', id: 's1', text: 'строка' }] });
});

test('the ops of one edit travel in one lane: «Игра» when all are open under the lock, else the lane of the lock', () => {
  const play = splitCharPatch({ ...setSheet({ conditions: ['Отравлен'] }), vitals: { hp: 3 } });
  assert.deepEqual(Object.keys(play), ['play']);
  assert.deepEqual(play.play, { vitals: { hp: 3 }, ops: [{ op: 'set', set: { conditions: ['Отравлен'] } }] });
  const mixed = { ops: [...addElement('items', { id: 'i1', name: 'Щит' }).ops, ...patchElement('items', 'i1', { bonuses: [] }).ops] };
  assert.deepEqual(Object.keys(splitCharPatch(mixed)), ['sheet']);
  assert.deepEqual(Object.keys(splitCharPatch(setSkill('athletics', 1))), ['sheet']);
  assert.deepEqual(Object.keys(splitCharPatch(pinCounter('ce', true))), ['play']);
});

test('merged ops keep their order; after a remove nothing names the removed element', () => {
  const a = { ops: [...patchElement('pages', 'a', { text: '1' }).ops] };
  const b = { ops: [...removeElement('pages', 'a').ops, ...patchElement('pages', 'a', { text: '2' }).ops, ...setSheet({ level: 2 }).ops] };
  assert.deepEqual(mergeCharPatch(a, b).ops, [
    { op: 'patch', list: 'pages', id: 'a', set: { text: '1' } },
    { op: 'remove', list: 'pages', id: 'a' },
    { op: 'set', set: { level: 2 } },
  ]);
  assert.equal(mergeCharPatch({ vitals: { hp: 1 } }, { vitals: { hp: 2 } }).ops, undefined);
});

test('an edit shows at once on the own sheet; an element without an id and a quick line wait for the server', () => {
  const c = sheet();
  const next = applyCharPatch(c, { ops: [
    ...setSheet({ level: 3 }).ops, ...addElement('pages', { id: 'd', title: 'd', text: '', vis: 'party' }).ops,
    ...addElement('pages', { title: 'без id', text: '' }).ops, ...orderList('pages', ['d', 'c', 'b', 'a']).ops,
  ] });
  // the add without an id is left out, and the order names exactly what is shown
  assert.equal(next.level, 3);
  assert.deepEqual(next.records.pages.map((p) => p.id), ['d', 'c', 'b', 'a']);
  assert.equal(c.level, 1, 'the view it was given is untouched');
  assert.deepEqual(applyCharPatch(c, quickNote('nope', 'x')), c);
  // an op the server would refuse shows nothing
  assert.deepEqual(applyCharPatch(c, patchElement('pages', 'nope', { text: 'x' })), c);
});

test("on the GM's page the ops act on what he gets; a card takes none", () => {
  const gm = { ...sheet(), view: 'gm', gmNotes: '', records: { ...sheet().records, pages: [page('b', 'gm'), page('c', 'party')] } };
  const next = applyCharPatch(gm, orderList('pages', ['c', 'b']));
  assert.deepEqual(next.records.pages.map((p) => p.id), ['c', 'b']);
  const card = { view: 'card', rev: 1, id: 'yuli', kind: 'pc', owner: 'Аня', name: 'Юлий', subtitle: '', portrait: null, look: LOOK, hp: null, bio: [], records: sheet().records };
  assert.deepEqual(applyCharPatch(card, setSheet({ level: 9 })), card);
});
