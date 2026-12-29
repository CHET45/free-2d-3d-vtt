// The numbers of the sheet as the server sends them: computed from the whole character, per viewer; Защита of the
// file kept final; the numbers of every migrated character equal its version 1 file.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { PERMISSIVE_HOOKS } from '../shared/hooks.ts';
import { nameKey } from '../shared/ids.ts';
import { migrate } from '../shared/migrate.ts';
import { defaultSettings, DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Character, Item } from '../shared/model.ts';
import type { SheetOp } from '../shared/protocol.ts';
import { HIDDEN_ITEM } from '../shared/sheet-calc.ts';
import { printCharacter } from '../shared/stable-json.ts';
import { createReaders, parseCharacterFile } from '../shared/validate.ts';
import { calcFor, viewOf } from '../shared/view.ts';
import type { Actor, CharGm, CharSheet } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { charClaim, charCreate, charPatch, charRelease } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { fakeClock, makeAbility, makeChar, makeToken, removeScratch, scratch, testHooks, writeCampaign } from './testkit.ts';
import { finalOnRead, memoryWorld, openWorld } from './world.ts';
import type { World } from './world.ts';

const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const MIO = player('Мио');
const KATYA = player('Катя');

function opEnv(): OpEnv {
  let n = 0;
  let t = Date.UTC(2026, 10, 17, 20);
  return { now: () => (t += 1000), newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
}

/** Rin is Mio's: Dexterity 14, no override. */
function table(rin: Partial<Character> = {}): World {
  return memoryWorld({
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', stats: [10, 14, 10, 10, 10, 10], defense: 12, ...rin }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' }),
    ],
    tokens: [makeToken('t-rin', 'rin'), makeToken('t-kei', 'kei')],
    settings: { ...DEFAULT_SWITCHES },
    campaign: defaultSettings(),
  });
}

const env = opEnv();
const patch = (w: World, a: Actor, ops: SheetOp[], set = {}) => charPatch(w, a, { id: 'rin', set: { ...set, ops } }, env);
function ok<T>(r: OpResult<T>): T {
  assert.ok(r.ok, JSON.stringify(r));
  return r.data;
}
const rinOf = (w: World, a: Actor) => viewOf(w, a).chars.find((c) => c.id === 'rin') as CharSheet | CharGm;
const vest: Omit<Item, 'id' | 'by'> = {
  name: 'МЕТКА-ЖИЛЕТ', qty: 1, where: 'body', worn: true, note: 'МЕТКА-ЗАМЕТКА', bonuses: [{ to: 'defense', ref: null, n: 1, stat: null }],
  attack: null, ability: null, counter: null,
};

function probe(actor: Actor): { socket: TableSocket; frames: string[] } {
  const frames: string[] = [];
  const record = (event: string, ...args: unknown[]) => {
    frames.push(`${event} ${JSON.stringify(args)}`);
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { frames, socket: { data, emit: record, volatile: { emit: record } } as unknown as TableSocket };
}

describe('the numbers per viewer', () => {
  test('the owner sees the worn item by name; the GM the true Защита with «скрытый предмет» and no name; no GM frame carries it', () => {
    const w = table();
    const sockets = { gm: probe(GM), mio: probe(MIO) };
    const fan = createFanout(w, () => Object.values(sockets).map((p) => p.socket));
    fan.attach(sockets.gm.socket, GM);
    fan.attach(sockets.mio.socket, MIO);
    const r = patch(w, MIO, [{ op: 'add', list: 'items', item: { ...vest, id: 'vest' } }]);
    assert.ok(r.ok, JSON.stringify(r));
    fan.sync(r.touched);
    const mine = rinOf(w, MIO).calc.defense;
    assert.deepEqual(mine, {
      value: 13, parts: [{ label: 'База', n: 10, base: true }, { label: 'Ловкость', n: 2 }, { label: 'МЕТКА-ЖИЛЕТ', n: 1, note: 'надет' }], override: null,
    });
    const gm = rinOf(w, GM);
    assert.deepEqual(gm.calc.defense.parts.at(-1), { label: HIDDEN_ITEM, n: 1 });
    assert.equal(gm.calc.defense.value, 13);
    assert.equal(gm.defense, 13);
    assert.ok(sockets.mio.frames.join('\n').includes('МЕТКА-ЖИЛЕТ'));
    for (const secret of ['МЕТКА-ЖИЛЕТ', 'МЕТКА-ЗАМЕТКА']) assert.ok(!sockets.gm.frames.join('\n').includes(secret), secret);
  });

  test('a later owner gets the former owner\'s private item as a hidden addend; the author who claims back sees its name', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'add', list: 'items', item: { ...vest, id: 'vest' } }]));
    ok(charRelease(w, MIO, 'rin'));
    ok(charClaim(w, KATYA, 'rin'));
    const katya = rinOf(w, KATYA);
    assert.deepEqual(katya.calc.defense.parts.at(-1), { label: HIDDEN_ITEM, n: 1 });
    assert.ok(!JSON.stringify(katya).includes('МЕТКА'));
    ok(charRelease(w, KATYA, 'rin'));
    ok(charClaim(w, MIO, 'rin'));
    assert.equal(rinOf(w, MIO).calc.defense.parts.at(-1)?.label, 'МЕТКА-ЖИЛЕТ');
  });

  test('an item shown to the GM shows him its name; another player gets no numbers of a sheet not theirs', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'set', set: { inventoryVis: 'gm' } }, { op: 'add', list: 'items', item: { ...vest, id: 'vest' } }]));
    assert.equal(rinOf(w, GM).calc.defense.parts.at(-1)?.label, 'МЕТКА-ЖИЛЕТ');
    const card = viewOf(w, KATYA).chars.find((c) => c.id === 'rin');
    assert.equal(card?.view, 'card');
    assert.ok(!('calc' in (card as object)));
  });
});

describe('Защита of the file is the final one', () => {
  test('taking an item off or putting it in the bag drops its bonus from Защита at once, in the file and in every view', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'add', list: 'items', item: { ...vest, id: 'vest' } }]));
    assert.equal(w.char('rin')!.defense, 13);
    ok(patch(w, MIO, [{ op: 'patch', list: 'items', id: 'vest', set: { worn: false } }]));
    assert.equal(w.char('rin')!.defense, 12);
    assert.deepEqual([rinOf(w, MIO).calc.defense.value, rinOf(w, GM).calc.defense.value], [12, 12]);
    ok(patch(w, MIO, [{ op: 'patch', list: 'items', id: 'vest', set: { where: 'hands' } }]));
    assert.equal(w.char('rin')!.defense, 13);
    assert.equal(rinOf(w, MIO).calc.defense.parts.at(-1)?.note, 'в руках');
  });

  test('a worn item put in the bag or left at home gives nothing, though still marked «надето»; back on the body it counts again', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'add', list: 'items', item: { ...vest, id: 'vest' } }]));
    assert.equal(w.char('rin')!.defense, 13);
    for (const where of ['bag', 'home'] as const) {
      ok(patch(w, MIO, [{ op: 'patch', list: 'items', id: 'vest', set: { where } }]));
      const c = w.char('rin')!;
      assert.equal(c.records.inventory.items[0].worn, true, where);
      assert.equal(c.defense, 12, where);
      assert.deepEqual([rinOf(w, MIO).calc.defense.value, rinOf(w, GM).calc.defense.value], [12, 12], where);
      assert.equal(rinOf(w, MIO).calc.defense.parts.length, 2, where);
    }
    ok(patch(w, MIO, [{ op: 'patch', list: 'items', id: 'vest', set: { where: 'body' } }]));
    assert.equal(w.char('rin')!.defense, 13);
  });

  test('an override replaces it and keeps the calculation; clearing it brings the sum back; Dexterity moves the sum', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'override', key: 'defense', value: 15 }]));
    assert.equal(w.char('rin')!.defense, 15);
    assert.deepEqual(rinOf(w, MIO).calc.defense, {
      value: 15, parts: [{ label: 'База', n: 10, base: true }, { label: 'Ловкость', n: 2 }], override: 15,
    });
    ok(patch(w, MIO, [{ op: 'override', key: 'defense', value: null }]));
    assert.equal(w.char('rin')!.defense, 12);
    ok(charPatch(w, MIO, { id: 'rin', set: { stats: [10, 18, 10, 10, 10, 10] } }, env));
    assert.equal(w.char('rin')!.defense, 14);
  });

  test('the number typed into Защита of the old sheet is a manual replacement, as the migration made it', () => {
    const w = table();
    ok(charPatch(w, MIO, { id: 'rin', set: { defense: 17 } }, env));
    const c = w.char('rin')!;
    assert.deepEqual([c.defense, c.overrides.defense], [17, 17]);
    // a later change of the stats does not move it
    ok(charPatch(w, MIO, { id: 'rin', set: { stats: [10, 8, 10, 10, 10, 10] } }, env));
    assert.equal(w.char('rin')!.defense, 17);
    assert.equal(rinOf(w, MIO).calc.defense.value, 17);
  });

  test('a sum past what the file holds is stored at the bound; the view keeps the true number', () => {
    const w = table();
    ok(patch(w, GM, [{ op: 'add', list: 'features', item: { name: 'Крепость', source: 'feat', when: 'passive', text: '', counter: null, bonuses: [{ to: 'defense', ref: null, n: 99, stat: null }] } }]));
    assert.equal(w.char('rin')!.defense, 99);
    assert.equal(rinOf(w, GM).calc.defense.value, 111);
  });

  test('a new character gets the computed Защита, with no override', () => {
    const w = table();
    const { id } = ok(charCreate(w, GM, { kind: 'npc', name: 'Страж', init: { stats: [10, 16, 10, 10, 10, 10] } }, env));
    assert.equal(w.char(id)!.defense, 13);
    assert.equal(calcFor(w.char(id)!, 'gm').defense.override, null);
  });
});

/** Stats and Защита of the 11 live characters' version 1 files (copy of 17 November), and whether 10 + Dex gives it. */
const LIVE: Array<[id: string, stats: number[], defense: number]> = [
  ['akira', [14, 14, 14, 11, 10, 16], 12],
  ['aristarkh-kuznetsov', [15, 13, 14, 10, 8, 12], 13],
  ['ilya-druzhinin', [12, 14, 12, 17, 16, 11], 12],
  ['ilya-karson', [16, 12, 14, 10, 14, 10], 13],
  ['ilya-dorin', [10, 14, 16, 13, 10, 17], 12],
  ['jack-karson', [30, 22, 24, 18, 20, 20], 20],
  ['kasl', [0, 0, 0, 0, 0, 0], 0],
  ['masato-kurokawa', [0, 0, 0, 0, 0, 0], 0],
  ['nazar-kento', [18, 15, 20, 16, 17, 12], 17],
  ['osip', [15, 13, 14, 13, 10, 17], 11],
  ['ti', [11, 16, 14, 12, 10, 16], 13],
];

describe('the migrated characters', () => {
  test('every number of a version 1 file stays: Защита is computed where 10 + Ловкость gives it, the override elsewhere, final in the file and in every view', () => {
    const formula: string[] = [];
    for (const [id, stats, defense] of LIVE) {
      const raw = { v: 1, id, kind: 'pc', unique: true, owner: 'Игрок', name: id, look: {}, stats, defense, speed: 30, vitals: { hp: 1, hpMax: 1, hpTemp: 0, counters: [] } };
      const m = migrate('characters', raw);
      assert.ok(m.ok);
      const r = parseCharacterFile(m.raw, id, PERMISSIVE_HOOKS);
      assert.ok(r.ok, id);
      const c = r.value;
      assert.deepEqual(c.stats, stats, id);
      for (const level of ['sheet', 'gm'] as const) {
        const d = calcFor(c, level).defense;
        const computed = 10 + Math.floor((stats[1] - 10) / 2);
        assert.deepEqual([d.value, d.override], [defense, computed === defense ? null : defense], `${id} ${level}`);
      }
      // a patch that touches nothing of the numbers leaves Защита as it was
      const w = memoryWorld({ chars: [c], tokens: [], settings: { ...DEFAULT_SWITCHES }, campaign: defaultSettings() });
      ok(charPatch(w, GM, { id, set: { subtitle: 'новое' } }, env));
      assert.equal(w.char(id)!.defense, defense, id);
      const sum = calcFor(c, 'gm').defense.parts.reduce((s, p) => s + p.n, 0);
      if (sum === defense) formula.push(id);
    }
    // where 10 + Dexterity already gives the stored number (no override: it follows Ловкость); the others keep it through the override
    assert.deepEqual(formula, ['akira', 'ilya-druzhinin', 'ilya-dorin', 'osip', 'ti']);
  });
});

describe('fix round 1', () => {
  test('a copy the GM makes drops the private item and with it its bonus: the copy\'s file holds the Защита it shows', () => {
    const w = table();
    ok(patch(w, MIO, [{ op: 'add', list: 'items', item: { ...vest, id: 'vest' } }]));
    assert.equal(w.char('rin')!.defense, 13);
    const { id } = ok(charCreate(w, GM, { kind: 'pc', name: 'Копия', from: 'rin' }, env));
    const copy = w.char(id)!;
    assert.equal(copy.records.inventory.items.length, 0);
    assert.equal(copy.defense, 12);
    assert.equal(calcFor(copy, 'gm').defense.value, 12);
  });

  test('a file whose Защита is stale (edited by hand) is taken by the world with the final one; whatever the world stores is made final', async () => {
    const stale = { ...makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', stats: [10, 16, 10, 10, 10, 10] }), defense: 15 };
    // the shared reader keeps the number as written: the migration reads a version 1 file with it for the old numbers
    const raw = JSON.parse(printCharacter(stale));
    const read = parseCharacterFile(raw, 'rin', PERMISSIVE_HOOKS);
    assert.ok(read.ok);
    assert.equal(read.value.defense, 15);
    const taken = finalOnRead(read);
    assert.ok(taken.ok);
    assert.equal(taken.value.defense, 13);
    assert.equal(finalOnRead(parseCharacterFile({ ...raw, overrides: { defense: 15 } }, 'rin', PERMISSIVE_HOOKS)).ok && 15, 15);
    // a world opened on the folder: what it loads is final
    const root = scratch('sheet-calc');
    const campaignDir = path.join(root, 'campaign');
    writeCampaign(campaignDir, { chars: [stale], table: { scene: 'example', tokens: [] } });
    const opened = await openWorld({
      campaignDir, scene: 'example', hooks: testHooks(), settings: { ...DEFAULT_SWITCHES }, assets: () => undefined,
      clock: fakeClock().now, pollMs: 0, log: () => {},
    });
    try {
      assert.equal(opened.world.char('rin')!.defense, 13);
    } finally {
      await opened.close();
      removeScratch();
    }
    // and whatever is put into a world
    const w = table();
    w.putChar({ ...w.char('rin')!, defense: 40 });
    assert.equal(w.char('rin')!.defense, 12);
  });

  test('the Защита override takes the range of the file\'s Защита: 100 is refused, in a request and in a file; other keys keep theirs', () => {
    const read = createReaders(testHooks())['char:patch'];
    const op = (key: string, value: number) => read({ id: 'rin', set: { ops: [{ op: 'override', key, value }] } });
    for (const v of [100, -1]) {
      const r = op('defense', v);
      assert.ok(!r.ok);
      assert.deepEqual([r.issues[0].path, r.issues[0].code], ['/set/ops/0/value', 'range']);
    }
    assert.ok(op('defense', 99).ok && op('defense', 0).ok);
    assert.ok(op('skill.athletics', 100).ok);
    const raw = {
      v: 2, id: 'rin', kind: 'pc', unique: true, owner: null, name: 'Рин', look: {}, stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30,
      vitals: { hp: 1, hpMax: 1, hpTemp: 0, counters: [] },
    };
    const bad = parseCharacterFile({ ...raw, overrides: { defense: 100 } }, 'rin', PERMISSIVE_HOOKS);
    assert.ok(!bad.ok);
    assert.equal(bad.issues[0].path, '/overrides/defense');
    assert.ok(parseCharacterFile({ ...raw, overrides: { defense: 99, 'skill.arcana': 120 } }, 'rin', PERMISSIVE_HOOKS).ok);
  });

  test('a bonus ref: null for a target without one; a stat 0–5 for a save, a skill or custom.<id> for a skill, an attack id for a hit', () => {
    const read = createReaders(testHooks())['char:patch'];
    const add = (to: string, ref: string | null) => read({
      id: 'rin', set: { ops: [{ op: 'add', list: 'features', item: { name: 'Черта', bonuses: [{ to, ref, n: 1, stat: null }] } }] },
    });
    for (const to of ['defense', 'hpMax', 'speed', 'initiative', 'passive', 'ceDc', 'ceAttack']) {
      assert.ok(add(to, null).ok, to);
      const r = add(to, 'stealth');
      assert.ok(!r.ok, to);
      assert.deepEqual([r.issues[0].path, r.issues[0].code], ['/set/ops/0/item/bonuses/0/ref', 'invariant'], to);
    }
    for (const [to, ref, good] of [
      ['save', '4', true], ['save', '6', false], ['save', 'dex', false],
      ['skill', 'stealth', true], ['skill', 'custom.driving', true], ['skill', 'computers', false],
      ['hit', 'fist', true], ['hit', 'Кулак', false],
    ] as Array<[string, string, boolean]>) assert.equal(add(to, ref).ok, good, `${to} ${ref}`);
    // the same in a file: a sheet whose feature aims a Defense bonus at a ref does not read
    const raw = {
      v: 2, id: 'rin', kind: 'pc', unique: true, owner: null, name: 'Рин', look: {}, stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30,
      vitals: { hp: 1, hpMax: 1, hpTemp: 0, counters: [] },
      features: [{ id: 'f', name: 'Черта', source: 'feat', when: 'passive', text: '', counter: null, bonuses: [{ to: 'defense', ref: 'x', n: 1, stat: null }] }],
    };
    assert.ok(!parseCharacterFile(raw, 'rin', PERMISSIVE_HOOKS).ok);
  });
});

test('a sheet read before the ability it names: the word about the missing one goes when the ability comes', async () => {
  const campaignDir = path.join(scratch('sheet-first'), 'campaign');
  writeCampaign(campaignDir, { chars: [makeChar('rin', { abilities: ['spark'] })], table: { scene: 'example', tokens: [] } });
  const opened = await openWorld({
    campaignDir, scene: 'example', hooks: testHooks(), settings: { ...DEFAULT_SWITCHES }, assets: () => undefined,
    clock: fakeClock().now, pollMs: 25, log: () => {},
  });
  try {
    const missing = () => opened.problems().filter((p) => p.file === 'characters/rin.json');
    assert.deepEqual(missing().map((p) => p.issues.map((i) => [i.level, i.code, i.path])), [[['warn', 'ref', '/abilities/0']]]);
    let told = 0;
    opened.onProblems(() => told++);
    fs.mkdirSync(path.join(campaignDir, 'abilities'), { recursive: true });
    writeCampaign(campaignDir, { abilities: [makeAbility('spark')] });
    for (let i = 0; i < 400 && (missing().length > 0 || told === 0); i++) await sleep(25);
    assert.deepEqual(missing(), []);
    assert.ok(told > 0, 'the GM\u2019s page is told');
  } finally {
    await opened.close();
    removeScratch();
  }
});
