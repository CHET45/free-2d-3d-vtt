// What the panels show, read from a real store that was fed one snapshot through a stand-in wire.

import { PROTOCOL } from '../../../shared/protocol.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardSubject, hotbarState, partyList } from './select.ts';
import { createStore } from './store.ts';

const LOOK = { kind: 'standee', color: '#c8644a', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const SWITCHES = { camLock: false, marks: false, lockSheets: false };
const CAMPAIGN = {
  title: 'Кампания',
  statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
  policy: { claims: true, playerCreate: true, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4 },
};
const VITALS = { hp: 31, hpMax: 31, hpTemp: 0, counters: [] };

const sheet = (id, name, over = {}) => ({
  view: 'sheet', rev: 1, id, kind: 'pc', unique: true, owner: 'Аня', name, subtitle: '', portrait: null, look: LOOK,
  stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30, vitals: VITALS, notes: '', abilities: [], ...over,
});
const card = (id, name, over = {}) => ({
  view: 'card', rev: 1, id, kind: 'pc', owner: 'Боря', name, subtitle: '', portrait: null, look: LOOK, hp: { hp: 20, hpMax: 28, hpTemp: 0 }, ...over,
});
const gmView = (id, name, over = {}) => ({ ...sheet(id, name), view: 'gm', owner: null, gmNotes: '', ...over });
const token = (id, char, over = {}) => ({ rev: 1, id, char, p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, ...over });
const publicAbility = (id) => ({ view: 'public', rev: 1, id, name: id, icon: { glyph: '✦', color: '#3355ff' }, description: '', cost: '', range: null, target: { kind: 'self' } });
const gmAbility = (id, effective) => ({
  ...publicAbility(id), view: 'gm', source: null, gmNotes: '', fx: { blocks: [] }, status: effective === 'draft' ? 'draft' : 'approved', remarks: [], effective,
});

function memory() {
  const map = new Map();
  return { get: (k) => map.get(k) ?? null, set: (k, v) => (v === null ? map.delete(k) : map.set(k, v)) };
}

/** A store that has heard one snapshot. `main` is stored before it arrives, as a reload finds it. */
function storeWith({ you = { role: 'player', name: 'Аня' }, chars = [], tokens = [], abilities = [], settings = SWITCHES, main = null } = {}) {
  const handlers = new Map();
  let link = () => {};
  const wire = {
    connected: () => true,
    on: (event, fn) => handlers.set(event, [...(handlers.get(event) ?? []), fn]),
    onLink: (fn) => {
      link = fn;
    },
    request: () => new Promise(() => {}),
    volatile: () => {},
  };
  const prefs = memory();
  if (main) prefs.set('dnd3d-char:аня', main);
  const store = createStore({ wire, later: () => () => {}, now: () => 0, prefs, tab: memory(), onReject() {}, onResent() {}, onNotice() {} });
  const send = (event, ...args) => (handlers.get(event) ?? []).forEach((fn) => fn(...args));
  send('snapshot', {
    protocol: PROTOCOL, now: 0, scene: 'example', you, reveals: [], props: [], settings, roster: [], link: null,
    table: { campaign: CAMPAIGN, chars, tokens, abilities }, casts: [], problems: [], fxCatalog: 0,
  });
  return { store, send, goOffline: () => link(false) };
}

// ── party strip ─────────────────────────────────────────────────────────────

test('party: player characters with a figurine on the scene, the viewer own first, then by name', () => {
  const { store } = storeWith({
    chars: [
      card('nadya', 'Надя', { look: { ...LOOK, color: '#aa3366' } }),
      sheet('yuli', 'Юлий'),
      card('mirra', 'Мирра'),
      card('aoi', 'Ада'),
      card('goblin', 'Гоблин', { kind: 'npc', owner: null, hp: null }),
    ],
    tokens: [token('t-nadya', 'nadya'), token('t-yuli', 'yuli'), token('t-mirra', 'mirra'), token('t-goblin', 'goblin')],
  });
  assert.deepEqual(partyList(store), [
    { char: 'yuli', token: 't-yuli', name: 'Юлий', portrait: null, color: '#c8644a', hp: { hp: 31, hpMax: 31, hpTemp: 0 }, mine: true, here: true },
    { char: 'mirra', token: 't-mirra', name: 'Мирра', portrait: null, color: '#c8644a', hp: { hp: 20, hpMax: 28, hpTemp: 0 }, mine: false, here: true },
    { char: 'nadya', token: 't-nadya', name: 'Надя', portrait: null, color: '#aa3366', hp: { hp: 20, hpMax: 28, hpTemp: 0 }, mine: false, here: true },
  ]);
});

test('party: a ready character the GM gave to a player stands on the strip, his own and the others see it', () => {
  const chars = (mine) => [
    mine ? sheet('guard', 'Страж', { kind: 'npc' }) : card('guard', 'Страж', { kind: 'npc', owner: 'Аня', hp: null }),
    card('mirra', 'Мирра'),
    card('goblin', 'Гоблин', { kind: 'npc', owner: null, hp: null }),
  ];
  const tokens = [token('t-guard', 'guard'), token('t-mirra', 'mirra'), token('t-goblin', 'goblin')];
  const own = storeWith({ chars: chars(true), tokens });
  assert.deepEqual(partyList(own.store).map((e) => [e.char, e.mine, e.hp?.hp ?? null]), [['guard', true, 31], ['mirra', false, 20]]);
  // somebody else at the table: the figure is one of the party, its numbers stay with its player and the GM
  const other = storeWith({ you: { role: 'player', name: 'Юлий' }, chars: chars(false), tokens });
  assert.deepEqual(partyList(other.store).map((e) => [e.char, e.mine, e.hp?.hp ?? null]), [['mirra', false, 20], ['guard', false, null]]);
});

test('party: another\'s character goes by the caption the GM gave its figurine, one\'s own by its name', () => {
  const chars = [sheet('yuli', 'Юлий'), card('mirra', 'Мирра'), card('nadya', 'Надя')];
  const tokens = [token('t-yuli', 'yuli', { label: 'Гоблин' }), token('t-mirra', 'mirra', { label: 'Страж' }), token('t-nadya', 'nadya')];
  const { store } = storeWith({ chars, tokens });
  assert.deepEqual(partyList(store).map((e) => e.name), ['Юлий', 'Страж', 'Надя']);
});

test('party: the main character without a figurine stays, dimmed; another own one without a figurine does not', () => {
  const { store } = storeWith({
    chars: [sheet('yuli', 'Юлий'), sheet('mara', 'Мара'), sheet('toma', 'Тома'), card('mirra', 'Мирра')],
    tokens: [token('t-toma', 'toma'), token('t-mirra', 'mirra')],
    main: 'yuli',
  });
  assert.deepEqual(partyList(store).map((e) => [e.char, e.token, e.mine, e.here]), [
    ['toma', 't-toma', true, true],
    ['yuli', null, true, false],
    ['mirra', 't-mirra', false, true],
  ]);
});

test('party: a hidden figurine puts nobody on the strip', () => {
  const { store } = storeWith({
    you: { role: 'gm', name: '' },
    chars: [gmView('yuli', 'Юлий', { owner: 'Аня' }), gmView('mara', 'Мара', { owner: 'Боря' })],
    tokens: [token('t-yuli', 'yuli', { hidden: true }), token('t-mara', 'mara')],
  });
  assert.deepEqual(partyList(store).map((e) => [e.char, e.mine]), [['mara', false]]);
});

// ── card subject ────────────────────────────────────────────────────────────

test('card: the selected figurine, else the main character, else nothing', () => {
  const { store, send } = storeWith({
    chars: [sheet('yuli', 'Юлий'), card('mirra', 'Мирра')],
    tokens: [token('t-yuli', 'yuli'), token('t-mirra', 'mirra')],
  });
  assert.equal(cardSubject(store), null);
  store.setMainChar('yuli');
  assert.deepEqual(cardSubject(store), { char: 'yuli', token: 't-yuli' });
  store.select('t-mirra');
  assert.deepEqual(cardSubject(store), { char: 'mirra', token: 't-mirra' });
  store.select(null);
  send('delta', { gone: { tokens: ['t-yuli'] } });
  assert.deepEqual(cardSubject(store), { char: 'yuli', token: null }, 'own character without a figurine');
});

// ── hotbar ──────────────────────────────────────────────────────────────────

test('hotbar: a player sees the cells of the panel of the main character, as its bar holds them', () => {
  const bar = { rows: 1, cols: 6, cells: [{ kind: 'technique', id: 'punch' }, null, { kind: 'roll', roll: 'init' }] };
  const { store } = storeWith({
    chars: [sheet('yuli', 'Юлий', { abilities: ['punch', 'kick'], bar }), card('mirra', 'Мирра')],
    tokens: [token('t-yuli', 'yuli'), token('t-mirra', 'mirra')],
    abilities: [publicAbility('punch'), publicAbility('kick')],
    main: 'yuli',
  });
  const expected = { kind: 'slots', token: 't-yuli', char: 'yuli', cells: bar.cells };
  assert.deepEqual(hotbarState(store), expected);
  store.select('t-mirra');
  assert.deepEqual(hotbarState(store), expected, 'a foreign figurine selected: the hotbar stays with the own one');
});

test('hotbar: a view from before the bar lays the abilities in order', () => {
  const { store } = storeWith({
    chars: [sheet('yuli', 'Юлий', { abilities: ['punch', 'ghost'] })],
    tokens: [token('t-yuli', 'yuli')],
    abilities: [publicAbility('punch')],
    main: 'yuli',
  });
  assert.deepEqual(hotbarState(store), {
    kind: 'slots', token: 't-yuli', char: 'yuli', cells: [{ kind: 'technique', id: 'punch' }, { kind: 'technique', id: 'ghost' }],
  });
});

test('hotbar: a main character off the scene offers to enter it, or says why not', () => {
  const chars = [sheet('yuli', 'Юлий', { abilities: ['punch'] })];
  const abilities = [publicAbility('punch')];
  assert.deepEqual(hotbarState(storeWith({ chars, abilities, main: 'yuli' }).store), { kind: 'enter', char: 'yuli', why: 'ok' });
  const { store, goOffline } = storeWith({ chars, abilities, main: 'yuli' });
  goOffline();
  assert.deepEqual(hotbarState(store), { kind: 'enter', char: 'yuli', why: 'offline' });
});

test('hotbar: nothing for a spectator, a player who only watches, or a main character that is a template', () => {
  const tokens = [token('t-yuli', 'yuli')];
  const abilities = [publicAbility('punch')];
  assert.deepEqual(hotbarState(storeWith({ you: { role: 'spectator', name: '' }, chars: [card('yuli', 'Юлий')], tokens, abilities }).store), { kind: 'none' });
  assert.deepEqual(hotbarState(storeWith({ chars: [sheet('yuli', 'Юлий', { abilities: ['punch'] })], tokens, abilities }).store), { kind: 'none' });
  const template = sheet('imp', 'Бес', { kind: 'npc', unique: false, abilities: ['punch'] });
  assert.deepEqual(hotbarState(storeWith({ chars: [template], abilities, main: 'imp' }).store), { kind: 'none' });
});

test('hotbar: a caster without anything on the panel still shows its empty cells, to put something there', () => {
  const { store } = storeWith({ chars: [sheet('yuli', 'Юлий', { bar: { rows: 1, cols: 6, cells: [] } })], tokens: [token('t-yuli', 'yuli')], main: 'yuli' });
  assert.deepEqual(hotbarState(store), { kind: 'slots', token: 't-yuli', char: 'yuli', cells: [] });
});

test('hotbar: the GM sees the panel of the selected figurine', () => {
  const { store } = storeWith({
    you: { role: 'gm', name: '' },
    chars: [gmView('goblin', 'Гоблин', { kind: 'npc', unique: false, abilities: ['punch', 'ghost'] })],
    tokens: [token('t-gob1', 'goblin', { hidden: true })],
    abilities: [gmAbility('punch', 'approved')],
  });
  assert.deepEqual(hotbarState(store), { kind: 'none' }, 'nothing selected');
  store.select('t-gob1');
  assert.deepEqual(hotbarState(store), {
    kind: 'slots', token: 't-gob1', char: 'goblin', cells: [{ kind: 'technique', id: 'punch' }, { kind: 'technique', id: 'ghost' }],
  });
});
