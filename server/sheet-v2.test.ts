import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { nameKey } from '../shared/ids.ts';
import { MERGE, merge3 } from '../shared/merge.ts';
import { LIMITS } from '../shared/limits.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Ability, Character, Page } from '../shared/model.ts';
import type { CharSet, SheetOp } from '../shared/protocol.ts';
import { printCharacter } from '../shared/stable-json.ts';
import { createReaders, parseCharacterFile } from '../shared/validate.ts';
import { viewOf } from '../shared/view.ts';
import type { Actor, CharCard, CharGm, CharSheet } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { charClaim, charCreate, charPatch, charRelease, renameOwner } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { creatingCampaign, makeAbility, makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const MIO = player('Мио');
const KATYA = player('Катя');
const SPECTATOR: Actor = { role: 'spectator' };

function opEnv(): OpEnv {
  let n = 0;
  let t = Date.UTC(2026, 10, 17, 20);
  return { now: () => (t += 1000), newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
}

/** A private page is Mio's, its author. */
const page = (id: string, vis: Page['vis'], text: string, by = nameKey('Мио')): Page =>
  vis === 'me' ? { id, title: `Страница ${id}`, text, vis, by } : { id, title: `Страница ${id}`, text, vis };

/** Rin is Mio's, Kei is Katya's. Rin starts with one page of each visibility. */
function table(o: { lock?: boolean; rin?: Partial<Character>; abilities?: Ability[] } = {}): World {
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', ...o.rin });
  if (!o.rin?.records) {
    rin.records = {
      ...rin.records,
      pages: [page('p-me', 'me', 'МЕТКА-ТОЛЬКО-МНЕ'), page('p-gm', 'gm', 'МЕТКА-ВЕДУЩЕМУ'), page('p-party', 'party', 'МЕТКА-ПАРТИИ')],
    };
  }
  return memoryWorld({
    chars: [rin, makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' })],
    tokens: [makeToken('t-rin', 'rin'), makeToken('t-kei', 'kei')],
    settings: { ...DEFAULT_SWITCHES, lockSheets: o.lock ?? false },
    campaign: creatingCampaign(),
    ...(o.abilities ? { abilities: o.abilities } : {}),
  });
}

const patch = (w: World, a: Actor, ops: SheetOp[], env = opEnv(), set: Omit<CharSet, 'ops'> = {}) => charPatch(w, a, { id: 'rin', set: { ...set, ops } }, env);
const code = (r: OpResult<unknown>) => (r.ok ? 'ok' : r.code);
function ok<T>(r: OpResult<T>): T {
  assert.ok(r.ok, JSON.stringify(r));
  return r.data;
}

// ── Sockets that record what they are sent ───────────────────────────────────

function probe(actor: Actor): { socket: TableSocket; frames: string[] } {
  const frames: string[] = [];
  const record = (event: string, ...args: unknown[]) => {
    frames.push(`${event} ${JSON.stringify(args)}`);
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { frames, socket: { data, emit: record, volatile: { emit: record } } as unknown as TableSocket };
}

describe('the views of «О себе» and of records per viewer', () => {
  test('the owner gets every page, the GM the ones for him and the party, another player only the party', () => {
    const w = table();
    const text = (a: Actor) => JSON.stringify(viewOf(w, a).chars.find((c) => c.id === 'rin'));
    assert.ok(text(MIO).includes('МЕТКА-ТОЛЬКО-МНЕ') && text(MIO).includes('МЕТКА-ВЕДУЩЕМУ') && text(MIO).includes('МЕТКА-ПАРТИИ'));
    assert.ok(!text(GM).includes('МЕТКА-ТОЛЬКО-МНЕ'), '«Только мне» never reaches the GM');
    assert.ok(text(GM).includes('МЕТКА-ВЕДУЩЕМУ') && text(GM).includes('МЕТКА-ПАРТИИ'));
    for (const other of [KATYA, SPECTATOR]) {
      assert.ok(!text(other).includes('МЕТКА-ТОЛЬКО-МНЕ') && !text(other).includes('МЕТКА-ВЕДУЩЕМУ'));
      assert.ok(text(other).includes('МЕТКА-ПАРТИИ'));
    }
    const card = viewOf(w, KATYA).chars.find((c) => c.id === 'rin') as CharCard;
    assert.equal(card.view, 'card');
    assert.deepEqual(card.records.pages.map((p) => p.id), ['p-party']);
    const gm = viewOf(w, GM).chars.find((c) => c.id === 'rin') as CharGm;
    assert.deepEqual(gm.records.pages.map((p) => p.id), ['p-gm', 'p-party']);
    // the eight blocks of «О себе» of a new sheet are private
    assert.equal(gm.bio.length, 0);
    assert.equal((viewOf(w, MIO).chars.find((c) => c.id === 'rin') as CharSheet).bio.length, 8);
  });

  test('a private inventory shows nobody but the owner its items; one for the GM shows him', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'add', list: 'items', item: { name: 'МЕТКА-ПРЕДМЕТ', qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } }]));
    const items = (a: Actor) => (viewOf(w, a).chars.find((c) => c.id === 'rin') as CharCard).records.inventory.items.length;
    assert.deepEqual([items(MIO), items(GM), items(KATYA)], [1, 0, 0]);
    ok(patch(w, MIO, [{ op: 'set', set: { inventoryVis: 'gm' } }]));
    assert.deepEqual([items(MIO), items(GM), items(KATYA)], [1, 1, 0]);
    ok(patch(w, MIO, [{ op: 'set', set: { inventoryVis: 'party' } }]));
    assert.deepEqual([items(MIO), items(GM), items(KATYA)], [1, 1, 1]);
  });

  test('no frame the GM socket gets carries a private block or page, before or after the owner edits it', () => {
    const w = table();
    const sockets = { gm: probe(GM), mio: probe(MIO), katya: probe(KATYA), spectator: probe(SPECTATOR) };
    const fan = createFanout(w, () => Object.values(sockets).map((p) => p.socket));
    fan.attach(sockets.gm.socket, GM);
    fan.attach(sockets.mio.socket, MIO);
    fan.attach(sockets.katya.socket, KATYA);
    fan.attach(sockets.spectator.socket, SPECTATOR);
    const env = opEnv();
    const run = (a: Actor, ops: SheetOp[]) => {
      const r = patch(w, a, ops, env);
      assert.ok(r.ok, JSON.stringify(r));
      fan.sync(r.touched);
    };
    run(MIO, [
      { op: 'patch', list: 'bio', id: 'backstory', set: { text: 'МЕТКА-ПРЕДЫСТОРИЯ' } },
      { op: 'add', list: 'pages', item: { title: 'Своё', text: 'МЕТКА-НОВАЯ-ЛИЧНАЯ' } },
      { op: 'add', list: 'people', item: { name: 'Назар', portrait: null, char: null, who: '', attitude: 'ally', met: '', session: 3, notes: 'МЕТКА-ЧЕЛОВЕК', tags: [], vis: 'party' } },
      { op: 'add', list: 'diary', item: { session: 3, date: '', title: 'Сессия', text: 'МЕТКА-ДНЕВНИК', quick: [], vis: 'gm' } },
    ]);
    run(MIO, [{ op: 'patch', list: 'pages', id: 'p-me', set: { text: 'МЕТКА-ТОЛЬКО-МНЕ-2' } }]);
    run(GM, [{ op: 'patch', list: 'pages', id: 'p-gm', set: { text: 'МЕТКА-ВЕДУЩЕМУ-2' } }]);
    const all = (p: { frames: string[] }) => p.frames.join('\n');
    for (const secret of ['МЕТКА-ТОЛЬКО-МНЕ', 'МЕТКА-ПРЕДЫСТОРИЯ', 'МЕТКА-НОВАЯ-ЛИЧНАЯ']) {
      assert.ok(!all(sockets.gm).includes(secret), `the GM got ${secret}`);
      assert.ok(!all(sockets.katya).includes(secret));
      assert.ok(!all(sockets.spectator).includes(secret));
    }
    assert.ok(all(sockets.gm).includes('МЕТКА-ДНЕВНИК') && all(sockets.gm).includes('МЕТКА-ЧЕЛОВЕК') && all(sockets.gm).includes('МЕТКА-ВЕДУЩЕМУ-2'));
    assert.ok(!all(sockets.katya).includes('МЕТКА-ДНЕВНИК') && !all(sockets.katya).includes('МЕТКА-ВЕДУЩЕМУ'));
    assert.ok(all(sockets.katya).includes('МЕТКА-ЧЕЛОВЕК'));
    assert.ok(all(sockets.mio).includes('МЕТКА-ТОЛЬКО-МНЕ-2') && all(sockets.mio).includes('МЕТКА-ВЕДУЩЕМУ-2'));
  });
});

describe('the GM and what is private', () => {
  test('a private element does not exist for the GM: no change, no removal, no place in his order', () => {
    const w = table();
    assert.equal(code(patch(w, GM, [{ op: 'patch', list: 'pages', id: 'p-me', set: { text: 'x' } }])), 'not-found');
    // the answer is the one for a page that is not there: «done» would be a lie
    for (const id of ['p-me', 'nope']) assert.equal(code(patch(w, GM, [{ op: 'remove', list: 'pages', id }])), 'not-found');
    assert.ok(w.char('rin')!.records.pages.some((p) => p.id === 'p-me'));
    // the GM orders what he gets; the private page keeps its place
    assert.equal(code(patch(w, GM, [{ op: 'order', list: 'pages', ids: ['p-party', 'p-gm', 'p-me'] }])), 'bad-input');
    ok(patch(w, GM, [{ op: 'order', list: 'pages', ids: ['p-party', 'p-gm'] }]));
    assert.deepEqual(w.char('rin')!.records.pages.map((p) => p.id), ['p-me', 'p-party', 'p-gm']);
    assert.equal(code(patch(w, GM, [{ op: 'quick', id: 'p-me', text: 'x' }])), 'not-found');
  });

  test('the GM makes private only what he writes (author ""), never a player’s element (M10); what he adds without a visibility is for him and the owner', () => {
    const w = table();
    // his own «только мне»: only he reads it (E2 fix round 1, ruling I1)
    ok(patch(w, GM, [{ op: 'add', list: 'pages', item: { id: 'g-me', title: 'x', text: 'МЕТКА-ЛИЧНОЕ-ВЕДУЩЕГО', vis: 'me' } }]));
    assert.deepEqual([w.char('rin')!.records.pages.at(-1)!.vis, w.char('rin')!.records.pages.at(-1)!.by], ['me', '']);
    const text = (a: Actor) => JSON.stringify(viewOf(w, a).chars.find((c) => c.id === 'rin'));
    assert.ok(text(GM).includes('МЕТКА-ЛИЧНОЕ-ВЕДУЩЕГО'));
    assert.ok(!text(MIO).includes('МЕТКА-ЛИЧНОЕ-ВЕДУЩЕГО') && !text(KATYA).includes('МЕТКА-ЛИЧНОЕ-ВЕДУЩЕГО'));
    // a player's element is not his to hide from its owner, nor to open wider
    assert.equal(code(patch(w, GM, [{ op: 'patch', list: 'pages', id: 'p-gm', set: { vis: 'me' } }])), 'forbidden');
    assert.equal(code(patch(w, GM, [{ op: 'patch', list: 'pages', id: 'p-gm', set: { vis: 'party' } }])), 'forbidden');
    ok(patch(w, GM, [{ op: 'patch', list: 'pages', id: 'p-party', set: { vis: 'gm' } }]));
    // his own: any reader
    ok(patch(w, GM, [{ op: 'patch', list: 'pages', id: 'g-me', set: { vis: 'gm' } }]));
    assert.equal(w.char('rin')!.records.pages.find((p) => p.id === 'g-me')!.by, undefined);
    assert.equal(code(patch(w, GM, [{ op: 'set', set: { inventoryVis: 'me' } }])), 'forbidden');
    ok(patch(w, GM, [{ op: 'add', list: 'pages', item: { title: 'От ведущего', text: '' } }]));
    assert.equal(w.char('rin')!.records.pages.at(-1)!.vis, 'gm');
    ok(patch(w, MIO, [{ op: 'add', list: 'pages', item: { title: 'Моё', text: '' } }]));
    assert.equal(w.char('rin')!.records.pages.at(-1)!.vis, 'me');
  });

  test('the GM keeps items of his own in the same inventory, for himself and the owner; the owner\'s private items stay hidden from him', () => {
    const w = table();
    const item = { name: 'Нож', qty: 1, where: 'hands' as const, worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null };
    ok(patch(w, MIO, [{ op: 'add', list: 'items', item: { ...item, name: 'МЕТКА-МОЁ' } }]));
    ok(patch(w, GM, [{ op: 'add', list: 'items', item: { ...item, name: 'МЕТКА-ОТ-ВЕДУЩЕГО' } }]));
    const items = w.char('rin')!.records.inventory.items;
    assert.deepEqual(items.map((i) => i.by), [nameKey('Мио'), '']);
    const names = (a: Actor) => (viewOf(w, a).chars.find((c) => c.id === 'rin') as CharCard).records.inventory.items.map((i) => i.name);
    assert.deepEqual(names(MIO), ['МЕТКА-МОЁ', 'МЕТКА-ОТ-ВЕДУЩЕГО']);
    assert.deepEqual(names(GM), ['МЕТКА-ОТ-ВЕДУЩЕГО']);
    assert.deepEqual(names(KATYA), []);
    // each sees only the choices of the authors whose items reach them, and their own
    assert.deepEqual((viewOf(w, GM).chars.find((c) => c.id === 'rin') as CharGm).records.inventory.vis, { '': 'gm' });
    ok(patch(w, GM, [{ op: 'set', set: { inventoryVis: 'party' } }]));
    assert.deepEqual(names(KATYA), ['МЕТКА-ОТ-ВЕДУЩЕГО']);
  });
});

describe('who may change what', () => {
  test('another player changes nothing of a sheet that is not theirs', () => {
    const w = table();
    assert.equal(code(patch(w, KATYA, [{ op: 'patch', list: 'pages', id: 'p-party', set: { text: 'x' } }])), 'forbidden');
    assert.equal(code(patch(w, SPECTATOR, [{ op: 'set', set: { level: 3 } }])), 'forbidden');
  });

  test('a locked sheet keeps «Игра» open and closes «Правка»', () => {
    const w = table({ lock: true });
    // play: conditions, death saves, records, texts of «О себе», the panel, a counter on the panel
    ok(patch(w, MIO, [
      { op: 'set', set: { conditions: [{ id: 'poisoned', n: null, rounds: null }], deathSaves: { ok: 1, fail: 0 }, bar: { rows: 1, cols: 6, cells: [null, { kind: 'roll', roll: 'init' }] } } },
      { op: 'patch', list: 'bio', id: 'goals', set: { text: 'цель', vis: 'gm' } },
      { op: 'add', list: 'items', item: { name: 'Фонарь', qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } },
    ]));
    // sheet: level, proficiencies, overrides, attacks, features, an item's bonus, renaming a block, a counter's reset
    const closed: SheetOp[][] = [
      [{ op: 'set', set: { level: 3 } }],
      [{ op: 'skill', id: 'athletics', prof: 1 }],
      [{ op: 'override', key: 'defense', value: 20 }],
      [{ op: 'add', list: 'attacks', item: { name: 'Удар', stat: 0, prof: true, hit: 0, damage: '1d6', range: '', note: '', bonuses: [] } }],
      [{ op: 'add', list: 'features', item: { name: 'Черта', source: 'feat', when: 'passive', text: '', counter: null, bonuses: [] } }],
      [{ op: 'add', list: 'items', item: { name: 'Щит', qty: 1, where: 'hands', worn: false, note: '', bonuses: [{ to: 'defense', ref: null, n: 2, stat: null }], attack: null, ability: null, counter: null } }],
      [{ op: 'patch', list: 'bio', id: 'goals', set: { title: 'Мечты' } }],
    ];
    for (const ops of closed) assert.equal(code(patch(w, MIO, ops)), 'locked', JSON.stringify(ops));
    ok(patch(w, GM, closed[0]));
  });

  test("an item's technique is the GM's to give", () => {
    const w = table();
    const item = { name: 'Талисман', qty: 1, where: 'body' as const, worn: true, note: '', bonuses: [], attack: null, ability: 'strike', counter: null };
    assert.equal(code(patch(w, MIO, [{ op: 'add', list: 'items', item }])), 'forbidden');
    ok(patch(w, MIO, [{ op: 'set', set: { inventoryVis: 'gm' } }, { op: 'add', list: 'items', item: { ...item, ability: null, id: 'amulet' } }]));
    assert.equal(code(patch(w, MIO, [{ op: 'patch', list: 'items', id: 'amulet', set: { ability: 'strike' } }])), 'forbidden');
    ok(patch(w, GM, [{ op: 'patch', list: 'items', id: 'amulet', set: { ability: 'strike' } }]));
    ok(patch(w, MIO, [{ op: 'patch', list: 'items', id: 'amulet', set: { qty: 2, worn: false } }]));
  });
});

describe('every new member through char:patch', () => {
  test('set, skills, overrides, counters, the lists with add, patch, remove and order, the quick note', () => {
    // Scout level 2 plus the chosen Charisma modifier +1 derives the same three-point pool.
    const w = table({ rin: { stats: [10, 10, 10, 10, 10, 12], vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [{ id: 'ce', name: 'ПЭ', cur: 3, max: 3, reset: 'none', pinned: true }] } } });
    ok(patch(w, MIO, [
      { op: 'set', set: { level: 2, class: 'Разведчик', origin: 'человек', profession: 'спортсменка', ceAbility: 5, wealth: 3, saves: [1, 0, 1, 0, 0, 0], dice: { body: '#123456', digits: '#ffffff', material: 'glass' } } },
      { op: 'skill', id: 'athletics', prof: 2 },
      { op: 'override', key: 'defense', value: 12 },
      { op: 'counter', id: 'ce', reset: 'long', pinned: false },
      { op: 'add', list: 'customSkills', item: { id: 'driving', name: 'Вождение', stat: 1, prof: 1 } },
      { op: 'add', list: 'attacks', item: { id: 'kick', name: 'Пинок', stat: 0, prof: true, hit: 0, damage: '1d4', range: '5 фт', note: '', bonuses: [] } },
      { op: 'add', list: 'features', item: { name: 'Бдительный', source: 'feat', when: 'passive', text: '', counter: null, bonuses: [{ to: 'initiative', ref: null, n: 5, stat: null }] } },
      { op: 'add', list: 'sections', item: { id: 'own', title: 'Своё', rows: [{ id: 'r1', kind: 'number', label: 'Число', n: 3 }] } },
      { op: 'add', list: 'diary', item: { id: 's1', session: 1, date: '2026-11-17', title: 'Сессия 1', text: '', quick: [] } },
      { op: 'quick', id: 's1', text: 'вошли в порт' },
    ]));
    let c = w.char('rin')!;
    assert.equal(c.level, 2);
    assert.equal(c.class, 'Разведчик');
    assert.equal(c.wealth, 3);
    assert.deepEqual(c.skills, { athletics: 2 });
    assert.deepEqual(c.overrides, { defense: 12 });
    // the counter found by its name gets the resource id of cursed energy as the server writes the sheet
    assert.deepEqual(c.vitals.counters[0], { id: 'ce', name: 'ПЭ', cur: 3, max: 3, reset: 'long', pinned: false, resource: 'cursed-energy' });
    assert.equal(c.features[0].id, 'gen000000001');
    assert.equal(c.records.diary[0].quick.length, 1);
    assert.ok(c.records.diary[0].quick[0].at > 0);
    ok(patch(w, MIO, [
      { op: 'skill', id: 'athletics', prof: 0 },
      { op: 'override', key: 'defense', value: null },
      { op: 'patch', list: 'attacks', id: 'kick', set: { damage: '1d6' } },
      { op: 'add', list: 'attacks', item: { id: 'punch', name: 'Удар', stat: 0, prof: true, hit: 0, damage: '1d4', range: '', note: '', bonuses: [] } },
      { op: 'order', list: 'attacks', ids: ['punch', 'kick'] },
      { op: 'remove', list: 'customSkills', id: 'driving' },
      { op: 'remove', list: 'customSkills', id: 'driving' },
    ]));
    c = w.char('rin')!;
    assert.deepEqual(c.skills, {});
    assert.deepEqual(c.overrides, {});
    assert.deepEqual(c.attacks.map((a) => [a.id, a.damage]), [['punch', '1d4'], ['kick', '1d6']]);
    assert.deepEqual(c.customSkills, []);
    // the old members still travel together with the ops, in one step
    ok(patch(w, MIO, [{ op: 'set', set: { level: 3 } }], opEnv(), { vitals: { hp: 4 } }));
    assert.deepEqual([w.char('rin')!.level, w.char('rin')!.vitals.hp], [3, 4]);
  });

  test('all or nothing: one failing op leaves the sheet as it was', () => {
    const w = table();
    const before = structuredClone(w.char('rin'));
    assert.equal(code(patch(w, MIO, [{ op: 'set', set: { level: 5 } }, { op: 'patch', list: 'pages', id: 'nope', set: { text: 'x' } }])), 'not-found');
    assert.deepEqual(w.char('rin'), before);
    assert.equal(code(patch(w, MIO, [{ op: 'counter', id: 'nope', pinned: true }])), 'not-found');
    assert.equal(code(patch(w, MIO, [{ op: 'add', list: 'pages', item: { id: 'p-gm', title: 'x', text: '' } }])), 'bad-input');
  });

  test('the limits of the spec: pages, features, overrides, quick lines, and the size of the file', () => {
    const many = Array.from({ length: LIMITS.pages }, (_, i) => page(`p${i}`, 'me', ''));
    const w = table({ rin: { records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: many } } });
    assert.equal(code(patch(w, MIO, [{ op: 'add', list: 'pages', item: { title: 'ещё', text: '' } }])), 'limit');
    const features = Array.from({ length: LIMITS.features }, (_, i) => ({ id: `f${i}`, name: 'x', source: 'other' as const, when: 'passive' as const, text: '', counter: null, bonuses: [] }));
    const w2 = table({ rin: { features } });
    assert.equal(code(patch(w2, MIO, [{ op: 'add', list: 'features', item: { name: 'ещё', source: 'other', when: 'passive', text: '', counter: null, bonuses: [] } }])), 'limit');
    // a sheet that would not fit its file is refused
    const text = 'я'.repeat(LIMITS.pageText);
    const full = Array.from({ length: 40 }, (_, i) => page(`big${i}`, 'me', text));
    const w3 = table({ rin: { records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: full } } });
    assert.equal(code(patch(w3, MIO, [{ op: 'add', list: 'pages', item: { title: 'ещё', text } }])), 'limit');
  });

  test('how much the owner may write does not tell how long the GM\'s notes on his sheet are, and the file fits with the longest', () => {
    const text = 'я'.repeat(LIMITS.pageText);
    // the longest text the last three pages take, over a sheet three pages short of its file
    const last = ['one', 'two', 'three'];
    const room = (gmNotes: string): number => {
      const pages = [...Array.from({ length: 29 }, (_, i) => page(`big${i}`, 'me', text)), ...last.map((id) => page(id, 'me', ''))];
      const w = table({ rin: { gmNotes, records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages } } });
      const write = (n: number) => code(patch(w, MIO, last.map((id, i): SheetOp => (
        { op: 'patch', list: 'pages', id, set: { text: text.slice(0, Math.max(0, n - i * LIMITS.pageText)) } }))));
      let [fits, over] = [0, last.length * LIMITS.pageText + 1];
      while (over - fits > 1) {
        const n = (fits + over) >> 1;
        if (write(n) === 'ok') fits = n;
        else over = n;
        // the next try begins with room again
        assert.equal(write(0), 'ok');
      }
      assert.equal(write(fits), 'ok');
      assert.ok(Buffer.byteLength(printCharacter(w.char('rin')!)) <= LIMITS.fileBytes.characters);
      return fits;
    };
    const free = room('');
    assert.ok(free > 0 && free < last.length * LIMITS.pageText, String(free));
    assert.equal(room('Он предатель.'), free);
    assert.equal(room('語'.repeat(LIMITS.notes)), free);
  });

  test('what the owner may add does not tell of elements he does not get: neither their number nor their length', () => {
    const text = 'я'.repeat(LIMITS.pageText);
    const hers = { people: LIMITS.people, diary: LIMITS.diary, pages: LIMITS.pages, items: LIMITS.items } as const;
    const secret = (n: number, body: string): Partial<Character> => ({
      bio: Array.from({ length: Math.min(n, LIMITS.bioBlocks) }, (_, i) => ({ id: `s${i}`, title: 'x', text: '', vis: 'me' as const, by: '' })),
      records: {
        people: Array.from({ length: Math.min(n, LIMITS.people) }, (_, i) => ({ id: `s${i}`, name: 'x', portrait: null, char: null, who: '', attitude: 'unknown' as const, met: '', session: null, notes: '', tags: [], vis: 'me' as const, by: '' })),
        diary: Array.from({ length: Math.min(n, LIMITS.diary) }, (_, i) => ({ id: `s${i}`, session: null, date: '', title: '', text: '', quick: [], vis: 'me' as const, by: '' })),
        inventory: { vis: { '': 'me' }, items: Array.from({ length: Math.min(n, LIMITS.items) }, (_, i) => ({ id: `s${i}`, name: 'x', qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: '' })) },
        // two former owners left theirs too
        pages: Array.from({ length: n }, (_, i) => page(`s${i}`, 'me', i < 25 ? body : '', ['', nameKey('Катя'), nameKey('Лев')][Math.floor(i / LIMITS.pages)])),
      },
    });
    const elements: { [L in keyof typeof hers | 'bio']: SheetOp } = {
      bio: { op: 'add', list: 'bio', item: { title: 'x', text: '', vis: 'me' } },
      people: { op: 'add', list: 'people', item: { name: 'x', portrait: null, char: null, who: '', attitude: 'ally', met: '', session: null, notes: '', tags: [], vis: 'me' } },
      diary: { op: 'add', list: 'diary', item: { session: null, date: '', title: '', text: '', quick: [], vis: 'me' } },
      pages: { op: 'add', list: 'pages', item: { title: 'x', text: '', vis: 'me' } },
      items: { op: 'add', list: 'items', item: { name: 'x', qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } },
    };
    const answers = (rin: Partial<Character>) => {
      const w = table({ rin });
      const out: string[] = [];
      for (const [list, op] of Object.entries(elements)) {
        let n = 0;
        // a request is taken whole or not at all, so tens first and then one by one stop at the same element
        for (const at of [10, 1]) while (code(patch(w, MIO, Array<SheetOp>(at).fill(op))) === 'ok') n += at;
        out.push(`${list} ${n}`);
      }
      const back = parseCharacterFile(JSON.parse(printCharacter(w.char('rin')!)), 'rin', testHooks());
      assert.ok(back.ok, `the file reads back: ${JSON.stringify(back.ok ? null : back.issues[0])}`);
      return out;
    };
    const plain = answers(secret(0, ''));
    assert.deepEqual(plain, [`bio ${LIMITS.bioBlocks}`, `people ${LIMITS.people}`, `diary ${LIMITS.diary}`, `pages ${LIMITS.pages}`, `items ${LIMITS.items}`]);
    assert.deepEqual(answers(secret(3, '')), plain);
    assert.deepEqual(answers(secret(2 * LIMITS.pages + 50, '')), plain);

    // long pages, until the sheet is full
    const pages = (rin: Partial<Character>) => {
      const w = table({ rin });
      let n = 0;
      while (code(patch(w, MIO, [{ op: 'add', list: 'pages', item: { title: 'x', text, vis: 'me' } }])) === 'ok') n++;
      assert.ok(Buffer.byteLength(printCharacter(w.char('rin')!)) <= LIMITS.fileBytes.characters);
      return n;
    };
    const free = pages(secret(0, ''));
    assert.ok(free > 20 && free < LIMITS.pages, String(free));
    assert.equal(pages(secret(25, text)), free);
    assert.equal(pages({ ...secret(25, text), gmNotes: 'я'.repeat(LIMITS.notes) }), free);
  });

  test('a sheet filled past what a player may write is still played by its owner, and made shorter', () => {
    const pages = Array.from({ length: 32 }, (_, i) => page(`big${i}`, 'me', 'я'.repeat(i < 31 ? LIMITS.pageText : 5_000)));
    const w = table({ rin: { vitals: { ...makeChar('rin').vitals, hp: 9, hpMax: 20 }, records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages } } });
    for (const hp of [10, 9, -1, 0, 12]) assert.equal(code(patch(w, MIO, [], opEnv(), { vitals: { hp } })), 'ok', `${hp}`);
    assert.equal(w.char('rin')!.vitals.hp, 12);
    assert.equal(code(patch(w, MIO, [{ op: 'patch', list: 'pages', id: 'big0', set: { title: 'Страница длиннее' } }])), 'limit');
    assert.equal(code(patch(w, MIO, [{ op: 'patch', list: 'pages', id: 'big0', set: { text: 'короче' } }])), 'ok');
  });

  test('a file full of what former owners wrote for themselves makes room, after a copy; without a copy nothing goes', () => {
    const text = 'я'.repeat(LIMITS.pageText);
    const theirs = Array.from({ length: 60 }, (_, i) => page(`s${i}`, 'me', text, nameKey(i < 30 ? 'Катя' : 'Лев')));
    const add = (vis: Page['vis'], body: string): SheetOp[] => [{ op: 'add', list: 'pages', item: { title: 'x', text: body, vis } }];
    for (const who of [MIO, GM]) {
      const w = table({ rin: { records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [page('mine', 'me', 'СВОЁ'), page('gms', 'me', 'ВЕДУЩЕГО', ''), ...theirs] } } });
      const copies: Character[] = [];
      const write = (setAside: boolean, body: string) => patch(w, who, add('gm', body), { ...opEnv(), setAside: (c) => setAside && copies.push(c) > 0 });
      // while there is room their pages stay
      ok(write(true, 'короткая'));
      assert.equal([w.char('rin')!.records.pages.length, copies.length].join(), '63,0');
      let r = write(false, text);
      for (let n = 0; r.ok && n < 10; n++) r = write(false, text);
      assert.ok(!r.ok && r.code === 'limit' && r.msg?.includes(String(LIMITS.sheetBytes)), JSON.stringify(r));
      assert.ok(w.char('rin')!.records.pages.some((p) => p.id === 's0'));
      const before = w.char('rin')!;
      ok(write(true, text));
      assert.deepEqual(copies, [before]);
      const left = w.char('rin')!.records.pages.map((p) => p.id);
      assert.ok(left.includes('mine') && left.includes('gms') && !left.some((id) => /^s\d/.test(id)), left.join());
    }
  });

  test('a write that is refused all the same takes nothing off the sheet and leaves no copy', () => {
    const text = 'я'.repeat(LIMITS.pageText);
    const many = (n: number, id: string, by?: string) => Array.from({ length: n }, (_, i) => page(`${id}${i}`, 'me', text, by));
    const w = table({ rin: { records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [...many(30, 'g', ''), ...many(30, 'm'), page('f', 'me', 'мало', nameKey('Катя'))] } } });
    let copies = 0;
    const add = () => code(patch(w, MIO, [{ op: 'add', list: 'pages', item: { title: 'x', text, vis: 'me' } }], { ...opEnv(), setAside: () => ++copies > 0 }));
    let said = add();
    for (let i = 0; said === 'ok' && i < 9; i++) said = add();
    assert.deepEqual([said, add(), add()], ['limit', 'limit', 'limit']);
    assert.equal(copies, 0);
    assert.ok(w.char('rin')!.records.pages.some((p) => p.id === 'f'));
  });

  test('what the whole party reads of one sheet has a limit', () => {
    const text = 'я'.repeat(LIMITS.pageText);
    const open = Math.floor(LIMITS.partyText / LIMITS.pageText);
    const pages = Array.from({ length: open }, (_, i) => page(`o${i}`, 'party', text));
    const w = table({ rin: { records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages } } });
    const add = (vis: Page['vis']): SheetOp[] => [{ op: 'add', list: 'pages', item: { title: 'ещё', text, vis } }];
    const no = patch(w, MIO, add('party'));
    assert.ok(!no.ok && no.code === 'limit' && no.msg?.includes('личными'), JSON.stringify(no));
    assert.equal(code(patch(w, MIO, add('me'))), 'ok', 'a private one goes on the same sheet');
    assert.equal(code(patch(w, MIO, [{ op: 'patch', list: 'pages', id: 'o0', set: { vis: 'me' } }])), 'ok');
    assert.equal(code(patch(w, MIO, add('party'))), 'ok', 'after one was closed');
    // a new character brings no records past the limit either, and no player brings any
    const made = (a: Actor, n: number) => charCreate(w, a, { kind: 'pc', name: 'Новый', init: { ops: Array.from({ length: n }, () => add('party')).flat() } }, opEnv());
    const before = [...w.chars()].length;
    const full = made(GM, open + 1);
    assert.ok(!full.ok && full.code === 'limit' && full.msg?.includes('личными'), JSON.stringify(full));
    assert.equal(code(made(KATYA, 1)), 'forbidden');
    assert.equal([...w.chars()].length, before, 'a refused one leaves no character');
    assert.equal(code(made(GM, open)), 'ok');
  });
});

describe('the request of char:patch with ops', () => {
  const read = createReaders(testHooks())['char:patch'];
  const refused = (ops: unknown) => {
    const r = read({ id: 'rin', set: { ops } });
    assert.ok(!r.ok, JSON.stringify(ops));
    return r.issues[0];
  };
  test('every op is bounded and strict', () => {
    assert.ok(read({ id: 'rin', set: { ops: [{ op: 'set', set: { level: 2 } }] } }).ok);
    const add = read({ id: 'rin', set: { ops: [{ op: 'add', list: 'pages', item: { title: 'x' } }] } });
    assert.ok(add.ok);
    // what the element does not name takes its blank; the visibility is left to the server
    assert.deepEqual((add.value.set.ops![0] as { item: unknown }).item, { title: 'x', text: '' });
    for (const [ops, path] of [
      [[], '/set/ops'],
      [[{ op: 'nope' }], '/set/ops/0/op'],
      [[{ op: 'set', set: { level: 21 } }], '/set/ops/0/set/level'],
      [[{ op: 'set', set: { secret: 1 } }], '/set/ops/0/set/secret'],
      [[{ op: 'skill', id: 'computers', prof: 1 }], '/set/ops/0/id'],
      [[{ op: 'skill', id: 'athletics', prof: 3 }], '/set/ops/0/prof'],
      [[{ op: 'override', key: 'hp', value: 3 }], '/set/ops/0/key'],
      [[{ op: 'counter', id: 'ce' }], '/set/ops/0'],
      [[{ op: 'add', list: 'spells', item: {} }], '/set/ops/0/list'],
      [[{ op: 'add', list: 'pages', item: { title: 'x', vis: 'all' } }], '/set/ops/0/item/vis'],
      [[{ op: 'add', list: 'pages', item: { title: 'x', extra: 1 } }], '/set/ops/0/item/extra'],
      [[{ op: 'add', list: 'pages', item: { title: 'x', text: 'я'.repeat(LIMITS.pageText + 1) } }], '/set/ops/0/item/text'],
      [[{ op: 'patch', list: 'pages', id: 'p', set: {} }], '/set/ops/0/set'],
      [[{ op: 'patch', list: 'pages', id: 'p', set: { id: 'q' } }], '/set/ops/0/set/id'],
      [[{ op: 'set', set: { bar: { rows: 1, cols: 3, cells: [null, null, null, null] } } }], '/set/ops/0/set/bar/cells'],
      [[{ op: 'set', set: { bar: { rows: 5, cols: 3, cells: [] } } }], '/set/ops/0/set/bar/rows'],
      [[{ op: 'set', set: { bar: { rows: 1, cols: 3, cells: [{ kind: 'roll', roll: 'skill.computers' }] } } }], '/set/ops/0/set/bar/cells/0/roll'],
      [[{ op: 'add', list: 'features', item: { name: 'x', bonuses: [{ to: 'luck', n: 1 }] } }], '/set/ops/0/item/bonuses/0/to'],
      [[{ op: 'cell', at: -1, cell: null, was: null }], '/set/ops/0/at'],
      [[{ op: 'cell', at: 160, cell: null, was: null }], '/set/ops/0/at'],
      [[{ op: 'cell', at: 0, cell: { kind: 'roll', roll: 'skill.computers' }, was: null }], '/set/ops/0/cell/roll'],
      [[{ op: 'cell', at: 0, cell: null }], '/set/ops/0/was'],
    ] as Array<[unknown, string]>) {
      assert.equal(refused(ops).path, path, JSON.stringify(ops));
    }
    const tooMany = Array.from({ length: LIMITS.sheetOps + 1 }, () => ({ op: 'set', set: { level: 2 } }));
    assert.equal(refused(tooMany).code, 'count');
  });
});

describe('a cell of the bottom panel is one change against what the sender saw there (master plan F1, fix round 1)', () => {
  const tech = (id: string) => ({ kind: 'technique' as const, id });
  const roll = { kind: 'roll' as const, roll: 'init' };
  test('the owner puts a cell on an empty position past the stored rows; the bar grows to hold it', () => {
    const w = table({ rin: { bar: { rows: 1, cols: 6, cells: [tech('a')] } } });
    ok(patch(w, MIO, [{ op: 'cell', at: 7, cell: roll, was: null }]));
    const bar = w.char('rin')!.bar;
    assert.deepEqual(bar.cells, [tech('a'), null, null, null, null, null, null, roll]);
    assert.ok(bar.rows * bar.cols >= 8);
  });

  test('a change of a player made on a stale copy cannot undo a technique the GM has just placed', () => {
    const w = table({ rin: { abilities: [], bar: { rows: 1, cols: 6, cells: [roll] } }, abilities: [makeAbility('spark')] });
    // the GM assigns: the server places the technique on the first empty cell, position 1
    ok(charPatch(w, GM, { id: 'rin', set: { abilities: ['spark'] } }, opEnv()));
    assert.deepEqual(w.char('rin')!.bar.cells, [roll, tech('spark')]);
    // Мио, who had not seen it yet, puts a roll on what he saw as an empty position 1
    const stale = patch(w, MIO, [{ op: 'cell', at: 1, cell: { kind: 'roll', roll: 'ce' }, was: null }]);
    assert.equal(code(stale), 'conflict');
    // his swap of 0 and 1 as he saw them (the roll onto an empty cell) is refused whole
    const swap = patch(w, MIO, [{ op: 'cell', at: 0, cell: null, was: roll }, { op: 'cell', at: 1, cell: roll, was: null }]);
    assert.equal(code(swap), 'conflict');
    assert.deepEqual(w.char('rin')!.bar.cells, [roll, tech('spark')], 'the technique stays');
    // a change to another position goes through and keeps it
    ok(patch(w, MIO, [{ op: 'cell', at: 3, cell: { kind: 'roll', roll: 'ce' }, was: null }]));
    assert.deepEqual(w.char('rin')!.bar.cells, [roll, tech('spark'), null, { kind: 'roll', roll: 'ce' }]);
  });

  test('a cell of an ability the GM took for himself is empty to the owner, and he may use it', () => {
    const w = table({ rin: { abilities: ['spark'], bar: { rows: 1, cols: 6, cells: [tech('spark')] } }, abilities: [makeAbility('spark', { castBy: 'gm' })] });
    ok(patch(w, MIO, [{ op: 'cell', at: 0, cell: roll, was: null }]));
    assert.deepEqual(w.char('rin')!.bar.cells, [roll]);
  });

  test('the cells of the GM a player never sees stay in the file whatever he does to the panel, and leave no empty ones behind', () => {
    const gms = [makeAbility('mark', { castBy: 'gm' }), makeAbility('dash')];
    const start = (cells: Character['bar']['cells']) => table({ rin: { abilities: ['mark', 'dash'], bar: { rows: 1, cols: 6, cells } }, abilities: gms });
    const cells = (w: World) => w.char('rin')!.bar.cells;
    const seen = (w: World) => (viewOf(w, MIO).chars.find((c) => c.id === 'rin') as CharSheet).bar;
    const ce = { kind: 'roll' as const, roll: 'ce' };
    // another cell, an empty one onto an empty one, one before the end where the GM's stands
    let w = start([tech('mark'), tech('dash')]);
    ok(patch(w, MIO, [{ op: 'cell', at: 3, cell: roll, was: null }]));
    assert.deepEqual(cells(w), [tech('mark'), tech('dash'), null, roll]);
    const kept = w.char('rin');
    ok(patch(w, MIO, [{ op: 'cell', at: 4, cell: null, was: null }]));
    assert.equal(w.char('rin'), kept, 'nothing is written');
    w = start([tech('dash'), null, tech('mark')]);
    assert.deepEqual(seen(w).cells, [tech('dash')]);
    ok(patch(w, MIO, [{ op: 'cell', at: 0, cell: null, was: tech('dash') }]));
    assert.deepEqual([cells(w), seen(w).cells], [[null, null, tech('mark')], []]);
    // the whole panel sent back as he sees it, with a change; the order of his abilities; hit points
    w = start([tech('mark'), tech('dash')]);
    ok(patch(w, MIO, [{ op: 'set', set: { bar: { ...seen(w), cells: [null, tech('dash'), roll] } } }]));
    assert.deepEqual(cells(w), [tech('mark'), tech('dash'), roll]);
    ok(patch(w, MIO, [], opEnv(), { abilities: ['dash'], vitals: { hp: 3 } }));
    assert.deepEqual([cells(w), w.char('rin')!.abilities], [[tech('mark'), tech('dash'), roll], ['mark', 'dash']]);
    // onto its place he may put his own
    ok(patch(w, MIO, [{ op: 'cell', at: 0, cell: ce, was: null }]));
    assert.deepEqual(cells(w), [ce, tech('dash'), roll]);
  });

  test('a player puts onto the panel only abilities he sees on the sheet: one the GM alone casts is refused as one that is not there', () => {
    const w = table({
      rin: { abilities: ['mark', 'dash'], bar: { rows: 1, cols: 6, cells: [tech('dash'), tech('old')] } },
      abilities: [makeAbility('mark', { castBy: 'gm' }), makeAbility('other', { castBy: 'gm' }), makeAbility('dash')],
    });
    const was = w.char('rin');
    const guess = (id: string) => [
      patch(w, MIO, [{ op: 'cell', at: 3, cell: tech(id), was: null }]),
      patch(w, MIO, [{ op: 'set', set: { bar: { rows: 1, cols: 6, cells: [tech(id)] } } }]),
      patch(w, MIO, [{ op: 'cell', at: 3, cell: null, was: tech(id) }]),
    ].map((r) => JSON.stringify(r));
    assert.deepEqual([guess('mark'), guess('other')], [guess('nothing'), guess('nothing')]);
    assert.equal(code(patch(w, MIO, [{ op: 'cell', at: 3, cell: tech('mark'), was: null }])), 'not-found');
    assert.equal(w.char('rin'), was);
    // his own goes on, and one that is on the panel already, though no longer on the sheet, changes places
    ok(patch(w, MIO, [{ op: 'cell', at: 0, cell: tech('old'), was: tech('dash') }, { op: 'cell', at: 1, cell: tech('dash'), was: tech('old') }]));
    assert.deepEqual(w.char('rin')!.bar.cells, [tech('old'), tech('dash')]);
  });

  test('a cell op is play: open under the lock; another player may not write it', () => {
    const w = table({ lock: true, rin: { bar: { rows: 1, cols: 6, cells: [] } } });
    ok(patch(w, MIO, [{ op: 'cell', at: 0, cell: roll, was: null }]));
    assert.equal(code(patch(w, KATYA, [{ op: 'cell', at: 1, cell: roll, was: null }])), 'forbidden');
  });
});

describe('what is private belongs to its author, not to the sheet', () => {
  const text = (w: World, a: Actor, id = 'rin') => JSON.stringify(viewOf(w, a).chars.find((c) => c.id === id) ?? null);
  const secrets = (w: World) => {
    ok(patch(w, MIO, [
      { op: 'patch', list: 'bio', id: 'undisclosed', set: { text: 'МЕТКА-СЕКРЕТ' } },
      { op: 'add', list: 'items', item: { id: 'knife', name: 'МЕТКА-НОЖ', qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } },
      { op: 'add', list: 'diary', item: { id: 'd1', session: 1, date: '', title: 'МЕТКА-ДНЕВНИК', text: '', quick: [], vis: 'me' } },
    ]));
  };
  const PRIVATE = ['МЕТКА-СЕКРЕТ', 'МЕТКА-НОЖ', 'МЕТКА-ДНЕВНИК', 'МЕТКА-ТОЛЬКО-МНЕ'];

  test('release, then another player claims: the new owner reads none of it; the author who claims it back reads it all', () => {
    const w = table();
    secrets(w);
    ok(charRelease(w, MIO, 'rin'));
    for (const s of PRIVATE) assert.ok(!text(w, GM).includes(s), s);
    ok(charClaim(w, KATYA, 'rin'));
    const katya = text(w, KATYA);
    for (const s of PRIVATE) assert.ok(!katya.includes(s), `the next owner got ${s}`);
    assert.ok(katya.includes('МЕТКА-ВЕДУЩЕМУ') && katya.includes('МЕТКА-ПАРТИИ'));
    // the inventory she gets is her own, empty and private by default; the author's choice does not reach her
    const inv = (viewOf(w, KATYA).chars.find((c) => c.id === 'rin') as CharSheet).records.inventory;
    assert.deepEqual(inv, { vis: { [nameKey('Катя')]: 'me' }, items: [] });
    ok(charRelease(w, KATYA, 'rin'));
    ok(charClaim(w, MIO, 'rin'));
    for (const s of PRIVATE) assert.ok(text(w, MIO).includes(s), s);
  });

  test('a non-author owner is treated as the GM: not-found, nothing removed, the slot kept, no item, no visibility', () => {
    const w = table();
    secrets(w);
    ok(charPatch(w, GM, { id: 'rin', set: { owner: 'Катя' } }, opEnv()));
    for (const s of PRIVATE) assert.ok(!text(w, KATYA).includes(s), s);
    assert.equal(code(patch(w, KATYA, [{ op: 'patch', list: 'pages', id: 'p-me', set: { text: 'x' } }])), 'not-found');
    assert.equal(code(patch(w, KATYA, [{ op: 'patch', list: 'bio', id: 'undisclosed', set: { vis: 'party' } }])), 'not-found');
    assert.equal(code(patch(w, KATYA, [{ op: 'quick', id: 'd1', text: 'x' }])), 'not-found');
    assert.equal(code(patch(w, KATYA, [{ op: 'remove', list: 'pages', id: 'p-me' }])), 'not-found');
    assert.ok(w.char('rin')!.records.pages.some((p) => p.id === 'p-me'));
    ok(patch(w, KATYA, [{ op: 'order', list: 'pages', ids: ['p-party', 'p-gm'] }]));
    assert.deepEqual(w.char('rin')!.records.pages.map((p) => p.id), ['p-me', 'p-party', 'p-gm']);
    const item = { name: 'Фонарь', qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null };
    // the author's private item is not there for her; her own inventory works
    assert.equal(code(patch(w, KATYA, [{ op: 'patch', list: 'items', id: 'knife', set: { qty: 2 } }])), 'not-found');
    assert.equal(code(patch(w, KATYA, [{ op: 'remove', list: 'items', id: 'knife' }])), 'not-found');
    assert.ok(w.char('rin')!.records.inventory.items.some((i) => i.id === 'knife'));
    ok(patch(w, KATYA, [{ op: 'add', list: 'items', item }, { op: 'set', set: { inventoryVis: 'party' } }]));
    // an id an element she does not get holds is replaced quietly
    ok(patch(w, KATYA, [{ op: 'add', list: 'pages', item: { id: 'p-me', title: 'Моя', text: 'МЕТКА-КАТИ', vis: 'me' } }]));
    const pages = w.char('rin')!.records.pages;
    assert.equal(pages.filter((p) => p.id === 'p-me').length, 1);
    const hers = pages.find((p) => p.text === 'МЕТКА-КАТИ')!;
    assert.deepEqual([hers.vis, hers.by], ['me', nameKey('Катя')]);
    assert.ok(text(w, KATYA).includes('МЕТКА-КАТИ') && !text(w, GM).includes('МЕТКА-КАТИ'));
  });

  test('a copy keeps none of the private parts', () => {
    const w = table();
    secrets(w);
    const r = charCreate(w, GM, { kind: 'pc', name: 'Копия', from: 'rin' }, opEnv());
    assert.ok(r.ok);
    const copy = w.char(r.data.id)!;
    for (const s of PRIVATE) assert.ok(!JSON.stringify(copy).includes(s), `the copy holds ${s}`);
    assert.deepEqual(copy.records.inventory, { vis: {}, items: [] });
    assert.ok(JSON.stringify(copy).includes('МЕТКА-ВЕДУЩЕМУ'));
    // a player who claims the copy finds nothing of the original's author
    ok(charClaim(w, KATYA, copy.id));
    for (const s of PRIVATE) assert.ok(!text(w, KATYA, copy.id).includes(s));
  });

  test('a PC the GM prepares, owned by nobody: its blocks and inventory are his to fill; the player who claims it may make them private', () => {
    const w = table();
    const r = charCreate(w, GM, { kind: 'pc', name: 'Заготовка' }, opEnv());
    assert.ok(r.ok);
    const id = r.data.id;
    const c = w.char(id)!;
    assert.ok(c.bio.every((b) => b.vis === 'gm' && b.by === undefined));
    assert.deepEqual(c.records.inventory, { vis: {}, items: [] });
    const item = { name: 'Талисман', qty: 1, where: 'body' as const, worn: true, note: '', bonuses: [], attack: null, ability: null, counter: null };
    ok(charPatch(w, GM, { id, set: { ops: [{ op: 'patch', list: 'bio', id: 'backstory', set: { text: 'от ведущего' } }, { op: 'add', list: 'items', item }] } }, opEnv()));
    ok(charClaim(w, KATYA, id));
    ok(charPatch(w, KATYA, { id, set: { ops: [{ op: 'patch', list: 'bio', id: 'backstory', set: { vis: 'me' } }, { op: 'set', set: { inventoryVis: 'me' } }] } }, opEnv()));
    const now = w.char(id)!;
    assert.deepEqual([now.bio[0].vis, now.bio[0].by], ['me', nameKey('Катя')]);
    // her choice is hers: the GM's talisman stays his and in his view
    assert.deepEqual(now.records.inventory.vis, { [nameKey('Катя')]: 'me' });
    assert.ok(!text(w, GM, id).includes('от ведущего') && text(w, GM, id).includes('Талисман'));
    assert.ok(text(w, KATYA, id).includes('Талисман'));
    // made public again, it carries no author
    ok(charPatch(w, KATYA, { id, set: { ops: [{ op: 'patch', list: 'bio', id: 'backstory', set: { vis: 'gm' } }] } }, opEnv()));
    assert.equal(w.char(id)!.bio[0].by, undefined);
  });

  test('a player who makes a sheet of their own owns its private blocks', () => {
    const w = table();
    const r = charCreate(w, MIO, { kind: 'pc', name: 'Своя' }, opEnv());
    assert.ok(r.ok);
    const c = w.char(r.data.id)!;
    assert.ok(c.bio.every((b) => b.vis === 'me' && b.by === nameKey('Мио')));
    assert.deepEqual(c.records.inventory, { vis: {}, items: [] });
  });
});

describe('the inventory per author', () => {
  const item = (name: string) => ({ name, qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null });
  const names = (w: World, a: Actor, id = 'rin') => ((viewOf(w, a).chars.find((c) => c.id === id) ?? { records: { inventory: { items: [] } } }) as CharCard).records.inventory.items.map((i) => i.name).sort();

  test('release and claim: the new owner fills an inventory of their own; the author who claims back sees theirs and, as it is shown, the other\'s', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'add', list: 'items', item: item('нож Мио') }]));
    ok(charRelease(w, MIO, 'rin'));
    ok(charClaim(w, KATYA, 'rin'));
    ok(patch(w, KATYA, [{ op: 'add', list: 'items', item: item('лук Кати') }, { op: 'add', list: 'items', item: item('тайник Кати') }]));
    assert.deepEqual(names(w, KATYA), ['лук Кати', 'тайник Кати']);
    assert.deepEqual(names(w, GM), []);
    ok(patch(w, KATYA, [{ op: 'set', set: { inventoryVis: 'gm' } }]));
    assert.deepEqual(names(w, GM), ['лук Кати', 'тайник Кати']);
    ok(charRelease(w, KATYA, 'rin'));
    ok(charClaim(w, MIO, 'rin'));
    // Katya's items are for the GM and the owner: Mio, owner again, reads them beside his own private knife
    assert.deepEqual(names(w, MIO), ['лук Кати', 'нож Мио', 'тайник Кати']);
    // had she kept them private, he would not
    ok(charRelease(w, MIO, 'rin'));
    ok(charClaim(w, KATYA, 'rin'));
    ok(patch(w, KATYA, [{ op: 'set', set: { inventoryVis: 'me' } }]));
    ok(charRelease(w, KATYA, 'rin'));
    ok(charClaim(w, MIO, 'rin'));
    assert.deepEqual(names(w, MIO), ['нож Мио']);
    assert.deepEqual(names(w, GM), []);
  });

  test('a released PC: the GM keeps items there and changes the visibility of his own, nobody else\'s', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'add', list: 'items', item: item('нож Мио') }]));
    ok(charRelease(w, MIO, 'rin'));
    ok(patch(w, GM, [{ op: 'add', list: 'items', item: item('ключ') }, { op: 'set', set: { inventoryVis: 'party' } }]));
    assert.deepEqual(names(w, GM), ['ключ']);
    assert.deepEqual(names(w, KATYA), ['ключ']);
    const inv = w.char('rin')!.records.inventory;
    assert.deepEqual(inv.vis, { '': 'party' });
  });
});

describe('a rename that carries the characters', () => {
  test('what the player wrote private follows the new name, on the sheets they own and on those they owned before', () => {
    const w = table();
    ok(patch(w, MIO, [
      { op: 'patch', list: 'bio', id: 'undisclosed', set: { text: 'МЕТКА-СЕКРЕТ' } },
      { op: 'add', list: 'items', item: { name: 'МЕТКА-НОЖ', qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } },
      { op: 'set', set: { inventoryVis: 'gm' } },
    ]));
    // a sheet Mio owned before keeps a page of his
    const kei = w.char('kei')!;
    w.putChar({ ...kei, records: { ...kei.records, pages: [{ id: 'old', title: 'старое', text: 'МЕТКА-СТАРОЕ', vis: 'me', by: nameKey('Мио') }] } });
    const r = renameOwner(w, nameKey('Мио'), 'Мио Ито');
    assert.ok(r.ok);
    const ito = player('Мио Ито');
    const rin = w.char('rin')!;
    assert.equal(rin.owner, 'Мио Ито');
    assert.ok(rin.bio.filter((b) => b.vis === 'me').every((b) => b.by === nameKey('Мио Ито')));
    assert.equal(rin.records.inventory.items[0].by, nameKey('Мио Ито'));
    assert.deepEqual(rin.records.inventory.vis, { [nameKey('Мио Ито')]: 'gm' });
    assert.equal(w.char('kei')!.records.pages[0].by, nameKey('Мио Ито'));
    assert.ok(r.touched.chars.has('kei'));
    const view = JSON.stringify(viewOf(w, ito).chars.find((c) => c.id === 'rin'));
    assert.ok(view.includes('МЕТКА-СЕКРЕТ') && view.includes('МЕТКА-НОЖ'));
    // the author keeps editing under the new name
    ok(charPatch(w, ito, { id: 'rin', set: { ops: [{ op: 'patch', list: 'bio', id: 'undisclosed', set: { text: 'ещё' } }, { op: 'set', set: { inventoryVis: 'me' } }] } }, opEnv()));
    // nothing is carried, nothing re-keyed, to a name that owns characters already
    const w2 = table();
    ok(patch(w2, MIO, [{ op: 'patch', list: 'bio', id: 'undisclosed', set: { text: 'x' } }]));
    renameOwner(w2, nameKey('Мио'), 'Катя');
    assert.ok(w2.char('rin')!.bio.filter((b) => b.vis === 'me').every((b) => b.by === nameKey('Мио')));
  });
});

describe('the authors of an inventory stay within what its file holds', () => {
  const item = (name: string) => ({ name, qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null });
  /** The character as its file holds it, read back by the table's own reader. */
  const reread = (w: World, id = 'rin') => parseCharacterFile(JSON.parse(printCharacter(w.char(id)!)), id, testHooks());
  const authors = (w: World) => {
    const inv = w.char('rin')!.records.inventory;
    return new Set([...Object.keys(inv.vis), ...inv.items.map((i) => i.by)]);
  };
  /** Rin with one item by each of `keys`. */
  function crowded(keys: string[]): World {
    const w = table();
    const rin = w.char('rin')!;
    const items = keys.map((by, i) => ({ id: `item-${i}`, ...item(`вещь ${i}`), by }));
    w.putChar({ ...rin, records: { ...rin.records, inventory: { vis: {}, items } } });
    return w;
  }
  const others = (n: number) => Array.from({ length: n }, (_, i) => nameKey(`Автор ${i}`));

  test('owners who came, chose and left without an item: their choices make way, and the file still reads', () => {
    const w = table();
    let last = MIO;
    for (let i = 0; i < 66; i++) {
      const p = player(`Игрок ${i}`);
      ok(charRelease(w, last, 'rin'));
      ok(charClaim(w, p, 'rin'));
      ok(patch(w, p, [{ op: 'set', set: { inventoryVis: 'gm' } }]));
      last = p;
    }
    const vis = w.char('rin')!.records.inventory.vis;
    assert.ok(Object.keys(vis).length <= LIMITS.inventoryAuthors);
    assert.equal(vis[nameKey('Игрок 65')], 'gm');
    const back = reread(w);
    assert.ok(back.ok, JSON.stringify(!back.ok && back.issues));
  });

  test('an author with an item keeps their choice when the owner\'s makes room', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'add', list: 'items', item: item('нож Мио') }, { op: 'set', set: { inventoryVis: 'party' } }]));
    let last = MIO;
    for (let i = 0; i < 66; i++) {
      const p = player(`Игрок ${i}`);
      ok(charRelease(w, last, 'rin'));
      ok(charClaim(w, p, 'rin'));
      ok(patch(w, p, [{ op: 'set', set: { inventoryVis: 'gm' } }]));
      last = p;
    }
    assert.equal(w.char('rin')!.records.inventory.vis[nameKey('Мио')], 'party');
    assert.ok(reread(w).ok);
  });

  test('64 authors who all own items: a 65th is refused with limit, by a set and by an add, and the file stays as it was', () => {
    const w = crowded([...others(63), nameKey('Мио')]);
    // the owner is one of them: his choice adds no author
    ok(patch(w, MIO, [{ op: 'set', set: { inventoryVis: 'gm' } }, { op: 'add', list: 'items', item: item('ещё нож') }]));
    ok(charRelease(w, MIO, 'rin'));
    ok(charClaim(w, KATYA, 'rin'));
    const before = structuredClone(w.char('rin'));
    assert.equal(code(patch(w, KATYA, [{ op: 'set', set: { inventoryVis: 'gm' } }])), 'limit');
    assert.equal(code(patch(w, KATYA, [{ op: 'add', list: 'items', item: item('лук Кати') }])), 'limit');
    assert.equal(code(patch(w, GM, [{ op: 'set', set: { inventoryVis: 'party' } }])), 'limit');
    assert.equal(code(patch(w, GM, [{ op: 'add', list: 'items', item: item('ключ') }])), 'limit');
    assert.deepEqual(w.char('rin'), before);
    assert.equal(authors(w).size, LIMITS.inventoryAuthors);
    assert.ok(reread(w).ok);
    // a copy keeps fewer, never more
    const copy = charCreate(w, GM, { kind: 'npc', name: 'Копия', from: 'rin' }, opEnv());
    assert.ok(copy.ok);
    assert.ok(reread(w, copy.data.id).ok);
  });

  test('a rename at the limit: the new name takes the old one\'s place, two names that meet become one, the file reads', () => {
    const w = crowded([...others(63), nameKey('Мио')]);
    ok(patch(w, MIO, [{ op: 'set', set: { inventoryVis: 'party' } }]));
    assert.ok(renameOwner(w, nameKey('Мио'), 'Мио Ито').ok);
    assert.equal(authors(w).size, LIMITS.inventoryAuthors);
    assert.ok(authors(w).has(nameKey('Мио Ито')) && !authors(w).has(nameKey('Мио')));
    assert.ok(reread(w).ok);
    // under the new name he still changes his choice: no new author
    ok(charPatch(w, player('Мио Ито'), { id: 'rin', set: { ops: [{ op: 'set', set: { inventoryVis: 'gm' } }] } }, opEnv()));
    // renamed onto another author who owns no character: their items join under one name
    assert.ok(renameOwner(w, nameKey('Мио Ито'), 'Автор 0').ok);
    assert.equal(authors(w).size, LIMITS.inventoryAuthors - 1);
    assert.ok(reread(w).ok);
  });

  test('outside edits that together pass the limit do not merge: the reader refuses the merge, so the file wins whole', () => {
    const base = crowded(others(63)).char('rin')!;
    const withItem = (id: string, by: string): Character => {
      const inv = base.records.inventory;
      return { ...base, records: { ...base.records, inventory: { ...inv, items: [...inv.items, { id, ...item('ещё'), by }] } } };
    };
    const ours = withItem('ours', nameKey('Мио'));
    const theirs = withItem('theirs', nameKey('Катя'));
    const parse = (c: Character) => parseCharacterFile(JSON.parse(printCharacter(c)), 'rin', testHooks());
    assert.ok(parse(ours).ok && parse(theirs).ok);
    const m = merge3(base, ours, theirs, MERGE.character);
    assert.equal(m.value.records.inventory.items.length, 65);
    assert.equal(parse(m.value).ok, false);
  });
});
