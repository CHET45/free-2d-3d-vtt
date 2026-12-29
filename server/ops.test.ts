import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { abilityTag, effectiveStatus } from '../shared/approval.ts';
import { normalizeLook } from '../shared/figure.ts';
import type { SchemaHooks } from '../shared/hooks.ts';
import { HOOKS as SCHEMA_HOOKS } from '../shared/schema.ts';
import { parseAbilityFile } from '../shared/validate.ts';
import { nameKey, textTag } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Ability, AssetMeta, Character, Token } from '../shared/model.ts';
import { printAbility } from '../shared/stable-json.ts';
import { createReaders } from '../shared/validate.ts';
import type { SaveOp } from '../shared/protocol.ts';
import type { Actor } from '../shared/view.ts';
import {
  abilityBlock, abilityDelete, abilityNew, abilityRemark, abilitySave, abilityStatus, campaignPatch, charClaim, charCreate, charDelete, charPatch, charRelease,
  emptyTouched, normalize, renameOwner, tokenAdd, tokenMove, tokenPatch, tokenRemove,
} from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import { creatingCampaign, makeAbility, makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const NOW = Date.UTC(2026, 10, 13, 19, 0, 0);
const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const MIO = player('Мио');
const KATYA = player('Катя');
const SPECTATOR: Actor = { role: 'spectator' };

function opEnv(o: { now?: number; hooks?: SchemaHooks } = {}): OpEnv {
  let n = 0;
  return { now: () => o.now ?? NOW, newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.25, hooks: o.hooks ?? testHooks() };
}

const IMAGE: AssetMeta = { id: '0123456789abcdef0123.png', kind: 'image', bytes: 10, name: 'a.png', by: 'gm', at: 1 };
const MODEL: AssetMeta = { id: '0123456789abcdef0123.glb', kind: 'model', bytes: 10, name: 'a.glb', by: 'gm', at: 1 };

/** Rin is Mio's PC, Aoi a free PC, the curse a template, the guard a unique NPC; one figurine each, the guard's hidden. */
function table(o: { settings?: Partial<typeof DEFAULT_SWITCHES>; extraChars?: Character[]; extraTokens?: Token[]; abilities?: Ability[]; reserved?: string[] } = {}): World {
  const rin = makeChar('rin', {
    kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['strike'],
    vitals: { hp: 12, hpMax: 12, hpTemp: 0, counters: [{ id: 'ce', name: 'ПЭ', cur: 4, max: 4, reset: 'none', pinned: true }] },
  });
  const aoi = makeChar('aoi', { kind: 'pc', unique: true, name: 'Ада' });
  const curse = makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', vitals: { hp: 22, hpMax: 22, hpTemp: 0, counters: [] } });
  const guard = makeChar('guard', { kind: 'npc', unique: true, name: 'Стражник', gmNotes: 'тайна' });
  return memoryWorld({
    chars: [rin, aoi, curse, guard, ...(o.extraChars ?? [])],
    tokens: [
      makeToken('t-rin', 'rin', { p: [1, 0, 1] }),
      makeToken('t-curse', 'curse', { label: 'Проклятие 1', vitals: { hp: 22, hpMax: 22, hpTemp: 0, counters: [] } }),
      makeToken('t-guard', 'guard', { hidden: true }),
      ...(o.extraTokens ?? []),
    ],
    abilities: o.abilities ?? [makeAbility('strike'), makeAbility('bolt'), makeAbility('wave', { status: 'approved' })],
    settings: { ...DEFAULT_SWITCHES, ...o.settings },
    campaign: creatingCampaign(),
    assets: [IMAGE, MODEL],
    reserved: o.reserved,
  });
}

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}

function code<T>(r: OpResult<T>): string {
  return r.ok ? 'ok' : r.code;
}

const touchedOf = <T>(r: OpResult<T>) => {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.touched;
};

describe('char:create', () => {
  test('the GM makes a whole sheet at once: counters under the ids it names, and what spends them', () => {
    const w = table();
    const add = (id: string) => ({ op: 'add', name: 'Ячейки', cur: 2, max: 2, id, reset: 'long' }) as const;
    const { id } = ok(charCreate(w, GM, { kind: 'pc', name: 'Рин', init: { counters: [add('slots'), add('slots')], ops: [
      { op: 'set', set: { level: 1, class: 'Волшебница' } },
      { op: 'add', list: 'features', item: { name: 'Заклинания', when: 'passive', text: '', source: 'class', counter: 'slots', bonuses: [] } },
    ] } }, opEnv()));
    const c = w.char(id)!;
    assert.deepEqual([c.class, c.features[0].counter, c.vitals.counters[0]], ['Волшебница', 'slots', { id: 'slots', name: 'Ячейки', cur: 2, max: 2, reset: 'long', pinned: true }]);
    assert.notEqual(c.vitals.counters[1].id, 'slots', 'an id that is taken is replaced');
    // a sheet that does not hold together makes nobody
    const before = [...w.chars()].length;
    assert.notEqual(code(charCreate(w, GM, { kind: 'pc', name: 'Мио', init: { ops: [{ op: 'remove', list: 'attacks', id: 'none' }] } }, opEnv())), 'ok');
    assert.equal([...w.chars()].length, before);
  });

  test('the GM makes an NPC with an id that does not hold its name, the defaults and the default look', () => {
    const w = table();
    const r = charCreate(w, GM, { kind: 'npc', name: 'Болотник 2 яруса' }, opEnv());
    const { id } = ok(r);
    assert.equal(id, 'gen000000001');
    const c = w.char(id)!;
    assert.equal(c.kind, 'npc');
    assert.equal(c.unique, false);
    assert.equal(c.owner, null);
    assert.deepEqual(c.stats, [10, 10, 10, 10, 10, 10]);
    assert.deepEqual(c.look, normalizeLook({}));
    assert.ok(touchedOf(r).chars.has(id));
    assert.equal(touchedOf(r).access, true);
  });

  test('a taken id and an id held by a broken file are skipped', () => {
    const w = table({ reserved: ['rin-2'] });
    assert.equal(ok(charCreate(w, GM, { kind: 'pc', name: 'Rin' }, opEnv())).id, 'rin-3');
    const held = table({ reserved: ['gen000000001'] });
    assert.equal(ok(charCreate(held, GM, { kind: 'npc', name: 'Rin' }, opEnv())).id, 'gen000000002');
  });

  test('a new player character gets an id that does not tell whether another character holds that name', () => {
    const w = table({ reserved: ['nadya'] });
    const ids = ['Rin', 'Guard', 'Nadya', 'Skarna'].map((name) => ok(charCreate(w, player(`Игрок ${name}`), { kind: 'pc', name }, opEnv())).id);
    // rin and guard exist (the guard hidden), nadya is a broken file, skarna is free: one shape for all four
    ids.forEach((id, i) => assert.match(id, new RegExp(`^${['rin', 'guard', 'nadya', 'skarna'][i]}-[a-z0-9]{6}$`), id));
  });

  test('a name without letters gets a random id', () => {
    const w = table();
    assert.equal(ok(charCreate(w, GM, { kind: 'pc', name: '!!!' }, opEnv())).id, 'gen000000001');
  });

  test('a player makes their own PC, with the look from init', () => {
    const w = table();
    const look = { ...normalizeLook({}, '#112233'), scale: 1.2 };
    const { id } = ok(charCreate(w, KATYA, { kind: 'pc', name: 'Юки', init: { look } }, opEnv()));
    const c = w.char(id)!;
    assert.equal(c.owner, 'Катя');
    assert.equal(c.unique, true);
    assert.equal(c.look.color, '#112233');
    assert.equal(c.look.scale, 1.2);
  });

  test('init notes start from the empty text', () => {
    const w = table();
    const { id } = ok(charCreate(w, KATYA, { kind: 'pc', name: 'Юки', init: { notes: { base: textTag(''), text: 'план' } } }, opEnv()));
    assert.equal(w.char(id)!.notes, 'план');
  });

  test('what a player may not create', () => {
    assert.equal(code(charCreate(table(), KATYA, { kind: 'npc', name: 'X' }, opEnv())), 'forbidden');
    assert.equal(code(charCreate(table(), KATYA, { kind: 'pc', name: 'X', from: 'rin' }, opEnv())), 'forbidden');
    assert.equal(code(charCreate(table({ settings: { lockSheets: true } }), KATYA, { kind: 'pc', name: 'X' }, opEnv())), 'locked');
    const w = table();
    w.setCampaign({ ...w.campaign, policy: { ...w.campaign.policy, playerCreate: false } });
    assert.equal(code(charCreate(w, KATYA, { kind: 'pc', name: 'X' }, opEnv())), 'forbidden');
    assert.equal(code(charCreate(table(), SPECTATOR, { kind: 'pc', name: 'X' }, opEnv())), 'forbidden');
    const big = { ...normalizeLook({}), scale: 3 };
    assert.equal(code(charCreate(table(), KATYA, { kind: 'pc', name: 'X', init: { look: big } }, opEnv())), 'forbidden');
  });

  test('maxOwned counts the PCs a name holds', () => {
    const w = table();
    w.setCampaign({ ...w.campaign, policy: { ...w.campaign.policy, maxOwned: 1 } });
    assert.equal(code(charCreate(w, MIO, { kind: 'pc', name: 'Второй' }, opEnv())), 'limit');
    assert.equal(code(charCreate(w, KATYA, { kind: 'pc', name: 'Первый' }, opEnv())), 'ok');
  });

  test('the GM copies a character from another one', () => {
    const w = table();
    const { id } = ok(charCreate(w, GM, { kind: 'npc', name: 'Копия', from: 'curse' }, opEnv()));
    const copy = w.char(id)!;
    assert.equal(copy.name, 'Копия');
    assert.equal(copy.unique, false);
    assert.equal(copy.owner, null);
    assert.deepEqual(copy.vitals, w.char('curse')!.vitals);
    assert.equal(code(charCreate(w, GM, { kind: 'npc', name: 'Копия', from: 'nobody' }, opEnv())), 'not-found');
  });

  test('a reference in init must be a known file of the right kind', () => {
    const r = charCreate(table(), GM, { kind: 'npc', name: 'X', init: { portrait: 'ffffffffffffffffffff.png' } }, opEnv());
    assert.equal(code(r), 'bad-input');
    assert.equal(!r.ok && r.issues?.[0].code, 'ref');
    assert.equal(code(charCreate(table(), GM, { kind: 'npc', name: 'X', init: { portrait: IMAGE.id } }, opEnv())), 'ok');
  });

  test('the folder holds at most LIMITS.characters characters', () => {
    const many = Array.from({ length: LIMITS.characters - 4 }, (_, i) => makeChar(`npc-${i}`));
    const w = table({ extraChars: many });
    assert.equal(code(charCreate(w, GM, { kind: 'npc', name: 'Лишний' }, opEnv())), 'limit');
  });
});

describe('what players may fill', () => {
  test('a name that keeps creating and letting go is stopped after a few ownerless characters of its own', () => {
    const w = table();
    for (let i = 0; i < LIMITS.releasedPerName; i++) {
      const { id } = ok(charCreate(w, KATYA, { kind: 'pc', name: `Хлам ${i}` }, opEnv()));
      ok(charRelease(w, KATYA, id));
    }
    assert.equal(code(charCreate(w, KATYA, { kind: 'pc', name: 'Ещё хлам' }, opEnv())), 'limit');
    // another player and the GM are not held back by it
    assert.equal(code(charCreate(w, player('Юки'), { kind: 'pc', name: 'Своя' }, opEnv())), 'ok');
    assert.equal(code(charCreate(w, GM, { kind: 'npc', name: 'Быстрый NPC' }, opEnv())), 'ok');
  });

  test('once somebody claims a released character it no longer counts against the name that made it', () => {
    const w = table();
    const made: string[] = [];
    for (let i = 0; i < LIMITS.releasedPerName; i++) {
      const { id } = ok(charCreate(w, KATYA, { kind: 'pc', name: `Герой ${i}` }, opEnv()));
      ok(charRelease(w, KATYA, id));
      made.push(id);
    }
    ok(charClaim(w, player('Юки'), made[0]));
    assert.equal(code(charCreate(w, KATYA, { kind: 'pc', name: 'Новый' }, opEnv())), 'ok');
  });

  test('players stop short of the folder cap, so the GM can always create', () => {
    const many = Array.from({ length: LIMITS.playerCharacters - 4 }, (_, i) => makeChar(`npc-${i}`));
    const w = table({ extraChars: many });
    assert.equal(code(charCreate(w, player('Юки'), { kind: 'pc', name: 'Своя' }, opEnv())), 'limit');
    assert.equal(code(charCreate(w, GM, { kind: 'npc', name: 'Быстрый NPC' }, opEnv())), 'ok');
  });

  test('players stop short of the figurine cap, so the GM can always place', () => {
    const extra = Array.from({ length: LIMITS.playerTokens - 3 }, (_, i) => makeToken(`t-x${i}`, 'curse', { label: `Проклятие ${i + 2}` }));
    const w = table({ extraChars: [makeChar('yuki', { kind: 'pc', unique: true, owner: 'Юки', name: 'Юки' })], extraTokens: extra });
    assert.equal(code(tokenAdd(w, player('Юки'), { char: 'yuki', at: [[0, 0, 0]] }, opEnv())), 'limit');
    assert.equal(code(tokenAdd(w, GM, { char: 'guard', at: [[0, 0, 0]] }, opEnv())), 'ok');
  });
});

describe('char:patch', () => {
  test('the owner changes HP and gets the revision of the change', () => {
    const w = table();
    const before = w.rev('char', 'rin', 'gm');
    const r = charPatch(w, MIO, { id: 'rin', set: { vitals: { hp: 7 } } }, opEnv());
    const { rev } = ok(r);
    assert.equal(w.char('rin')!.vitals.hp, 7);
    assert.equal(w.char('rin')!.vitals.hpMax, 12);
    assert.ok(w.rev('char', 'rin', 'gm') > before);
    // the owner's own count of the changes of the sheet he sees: the GM's would tell how many went past him
    assert.equal(rev, w.rev('char', 'rin', 'sheet'));
    assert.ok(touchedOf(r).chars.has('rin'));
    assert.equal(touchedOf(r).access, false);
  });

  test('locked sheets: play goes on, the structure stays', () => {
    const w = table({ settings: { lockSheets: true } });
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { vitals: { hp: 3, hpTemp: 2 } } }, opEnv())), 'ok');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { counters: [{ op: 'set', id: 'ce', cur: 1 }] } }, opEnv())), 'ok');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { vitals: { hpMax: 30 } } }, opEnv())), 'locked');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { name: 'Другая' } }, opEnv())), 'locked');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { counters: [{ op: 'set', id: 'ce', max: 9 }] } }, opEnv())), 'locked');
    assert.equal(code(charPatch(w, GM, { id: 'rin', set: { name: 'Другая' } }, opEnv())), 'ok');
  });

  test('night sight is the GM’s to write, never the owner’s; 0 takes it off the sheet', () => {
    const w = table();
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { nightSight: 1000 } }, opEnv())), 'forbidden');
    assert.equal('nightSight' in w.char('rin')!, false);
    ok(charPatch(w, GM, { id: 'rin', set: { nightSight: 60 } }, opEnv()));
    assert.equal(w.char('rin')!.nightSight, 60);
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { nightSight: 0 } }, opEnv())), 'forbidden');
    ok(charPatch(w, GM, { id: 'rin', set: { nightSight: 0 } }, opEnv()));
    assert.equal('nightSight' in w.char('rin')!, false);
  });

  test('another player: a PC is forbidden, an NPC does not exist for them', () => {
    const w = table();
    assert.equal(code(charPatch(w, KATYA, { id: 'rin', set: { vitals: { hp: 1 } } }, opEnv())), 'forbidden');
    const hidden = charPatch(w, KATYA, { id: 'guard', set: { vitals: { hp: 1 } } }, opEnv());
    const random = charPatch(w, KATYA, { id: 'no-such-id', set: { vitals: { hp: 1 } } }, opEnv());
    assert.deepEqual(hidden, random);
    assert.equal(w.char('guard')!.vitals.hp, 10);
  });

  test('GM fields are the GM\'s', () => {
    const w = table();
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { gmNotes: { base: textTag(''), text: 'x' } } }, opEnv())), 'forbidden');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { owner: 'Катя' } }, opEnv())), 'forbidden');
    const r = charPatch(w, GM, { id: 'rin', set: { owner: 'Катя', gmNotes: { base: textTag(''), text: 'знает' } } }, opEnv());
    assert.equal(code(r), 'ok');
    assert.equal(w.char('rin')!.owner, 'Катя');
    assert.equal(w.char('rin')!.gmNotes, 'знает');
    assert.equal(touchedOf(r).access, true);
  });

  test('a text edit made against another text is a conflict and changes nothing', () => {
    const w = table();
    ok(charPatch(w, GM, { id: 'rin', set: { notes: { base: textTag(''), text: 'T1' } } }, opEnv()));
    const r = charPatch(w, MIO, { id: 'rin', set: { notes: { base: textTag(''), text: 'моё' }, vitals: { hp: 1 } } }, opEnv());
    assert.deepEqual(r, { ok: false, code: 'conflict', current: 'T1' });
    assert.equal(w.char('rin')!.notes, 'T1');
    assert.equal(w.char('rin')!.vitals.hp, 12);
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { notes: { base: textTag('T1'), text: 'моё' } } }, opEnv())), 'ok');
    assert.equal(w.char('rin')!.notes, 'моё');
  });

  test('counters: add with a server id, set, remove, order', () => {
    const w = table();
    ok(charPatch(w, MIO, { id: 'rin', set: { counters: [{ op: 'add', name: 'Удача', cur: 1, max: 3 }] } }, opEnv()));
    const added = w.char('rin')!.vitals.counters[1];
    // a new counter is on the panel and resets only by hand (version 2)
    assert.deepEqual(added, { id: 'gen000000001', name: 'Удача', cur: 1, max: 3, reset: 'none', pinned: true });
    ok(charPatch(w, MIO, { id: 'rin', set: { counters: [{ op: 'set', id: added.id, cur: 2, name: 'Везение' }] } }, opEnv()));
    assert.deepEqual(w.char('rin')!.vitals.counters[1], { id: added.id, name: 'Везение', cur: 2, max: 3, reset: 'none', pinned: true });
    ok(charPatch(w, MIO, { id: 'rin', set: { counters: [{ op: 'order', ids: [added.id, 'ce'] }] } }, opEnv()));
    assert.deepEqual(w.char('rin')!.vitals.counters.map((c) => c.id), [added.id, 'ce']);
    ok(charPatch(w, MIO, { id: 'rin', set: { counters: [{ op: 'remove', id: 'ce' }, { op: 'remove', id: 'ce' }] } }, opEnv()));
    assert.deepEqual(w.char('rin')!.vitals.counters.map((c) => c.id), [added.id]);
  });

  test('counters: wrong orders, missing counters and the cap', () => {
    const w = table();
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { counters: [{ op: 'order', ids: ['ce', 'ce'] }] } }, opEnv())), 'bad-input');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { counters: [{ op: 'order', ids: [] }] } }, opEnv())), 'bad-input');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { counters: [{ op: 'set', id: 'nope', cur: 1 }] } }, opEnv())), 'not-found');
    const adds = Array.from({ length: LIMITS.counters }, (_, i) => ({ op: 'add' as const, name: `c${i}`, cur: 0, max: null }));
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { counters: adds } }, opEnv())), 'limit');
    assert.equal(w.char('rin')!.vitals.counters.length, 1);
  });

  test('the hotbar: the owner reorders, the GM assigns existing abilities', () => {
    const w = table();
    ok(charPatch(w, GM, { id: 'rin', set: { abilities: ['strike', 'bolt'] } }, opEnv()));
    const r = charPatch(w, MIO, { id: 'rin', set: { abilities: ['bolt', 'strike'] } }, opEnv());
    assert.equal(touchedOf(r).access, true);
    assert.deepEqual(w.char('rin')!.abilities, ['bolt', 'strike']);
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { abilities: ['bolt', 'strike', 'wave'] } }, opEnv())), 'forbidden');
    const missing = charPatch(w, GM, { id: 'rin', set: { abilities: ['bolt', 'ghost'] } }, opEnv());
    assert.equal(code(missing), 'bad-input');
    assert.equal(!missing.ok && missing.issues?.[0].code, 'ref');
  });

  test('a technique the GM assigns comes onto the panel\'s first empty cell; one he takes away leaves it; a reorder moves nothing', () => {
    const w = table();
    w.putChar({ ...w.char('rin')!, bar: { rows: 1, cols: 6, cells: [{ kind: 'roll', roll: 'init' }, null, { kind: 'technique', id: 'strike' }] } });
    ok(charPatch(w, GM, { id: 'rin', set: { abilities: ['strike', 'bolt'] } }, opEnv()));
    assert.deepEqual(w.char('rin')!.bar.cells, [{ kind: 'roll', roll: 'init' }, { kind: 'technique', id: 'bolt' }, { kind: 'technique', id: 'strike' }]);
    ok(charPatch(w, MIO, { id: 'rin', set: { abilities: ['bolt', 'strike'] } }, opEnv()));
    assert.deepEqual(w.char('rin')!.bar.cells[1], { kind: 'technique', id: 'bolt' });
    ok(charPatch(w, GM, { id: 'rin', set: { abilities: ['bolt'] } }, opEnv()));
    assert.deepEqual(w.char('rin')!.bar.cells, [{ kind: 'roll', roll: 'init' }, { kind: 'technique', id: 'bolt' }]);
  });

  test('a technique only the GM casts is assigned and kept in the file, but never comes onto the panel', () => {
    const w = table({ abilities: [makeAbility('strike'), makeAbility('bolt', { castBy: 'gm' })] });
    w.putChar({ ...w.char('rin')!, abilities: [], bar: { rows: 1, cols: 6, cells: [] } });
    ok(charPatch(w, GM, { id: 'rin', set: { abilities: ['bolt', 'strike'] } }, opEnv()));
    assert.deepEqual(w.char('rin')!.abilities, ['bolt', 'strike']);
    assert.deepEqual(w.char('rin')!.bar.cells, [{ kind: 'technique', id: 'strike' }]);
  });

  test('an id the file already lists stays when the GM reorders, even without its file', () => {
    const w = table();
    w.putChar({ ...w.char('rin')!, abilities: ['strike', 'gone'] });
    assert.equal(code(charPatch(w, GM, { id: 'rin', set: { abilities: ['gone', 'strike'] } }, opEnv())), 'ok');
  });

  test('look: a GM scale may stay, a new one must be in the player range', () => {
    const w = table();
    ok(charPatch(w, GM, { id: 'rin', set: { look: { ...w.char('rin')!.look, scale: 3 } } }, opEnv()));
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { look: { ...w.char('rin')!.look, color: '#000000' } } }, opEnv())), 'ok');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { look: { ...w.char('rin')!.look, scale: 2.5 } } }, opEnv())), 'forbidden');
  });

  test('references: portrait and look files must be known and of their kind; an unchanged one passes', () => {
    const w = table();
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { portrait: 'ffffffffffffffffffff.png' } }, opEnv())), 'bad-input');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { portrait: IMAGE.id } }, opEnv())), 'ok');
    const look = w.char('rin')!.look;
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { look: { ...look, image: 'ffffffffffffffffffff.png' } } }, opEnv())), 'bad-input');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { look: { ...look, model: MODEL.id } } }, opEnv())), 'ok');
    w.putChar({ ...w.char('rin')!, look: { ...w.char('rin')!.look, image: 'eeeeeeeeeeeeeeeeeeee.png' } });
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { look: { ...w.char('rin')!.look, color: '#123456' } } }, opEnv())), 'ok');
  });

  test('kind pc makes a character unique; a PC cannot stop being unique', () => {
    const w = table();
    ok(charPatch(w, GM, { id: 'curse', set: { kind: 'pc' } }, opEnv()));
    assert.equal(w.char('curse')!.unique, true);
    assert.equal(w.token('t-curse')!.vitals, null);
    assert.equal(code(charPatch(w, GM, { id: 'rin', set: { unique: false } }, opEnv())), 'bad-input');
  });

  test('flipping unique rewrites the vitals of its figurines', () => {
    const w = table({ extraTokens: [makeToken('t-guard-2', 'guard')] });
    const r = charPatch(w, GM, { id: 'guard', set: { unique: false } }, opEnv());
    assert.deepEqual([...touchedOf(r).tokens].sort(), ['t-guard', 't-guard-2']);
    assert.deepEqual(w.token('t-guard')!.vitals, w.char('guard')!.vitals);
    assert.notEqual(w.token('t-guard')!.vitals, w.char('guard')!.vitals);
    ok(charPatch(w, GM, { id: 'guard', set: { unique: true } }, opEnv()));
    assert.equal(w.token('t-guard')!.vitals, null);
    assert.equal(w.token('t-guard-2')!.vitals, null);
  });

  test('a template edited after its figurines exist leaves their vitals alone', () => {
    const w = table();
    ok(charPatch(w, GM, { id: 'curse', set: { vitals: { hp: 40, hpMax: 40 } } }, opEnv()));
    assert.equal(w.token('t-curse')!.vitals!.hp, 22);
  });

  test('unknown keys of the file survive every op', () => {
    const w = table();
    const withExtra = { ...w.char('rin')!, extraNote: 'из файла', vitals: { ...w.char('rin')!.vitals, note: 'вложенный' } } as Character;
    w.putChar(withExtra);
    ok(charPatch(w, MIO, { id: 'rin', set: { vitals: { hp: 5 }, counters: [{ op: 'add', name: 'x', cur: 0, max: null }] } }, opEnv()));
    ok(charClaim(w, MIO, 'rin'));
    ok(charPatch(w, GM, { id: 'rin', set: { unique: true, gmNotes: { base: textTag(''), text: 'g' } } }, opEnv()));
    const c = w.char('rin') as Character & { extraNote?: string; vitals: { note?: string } };
    assert.equal(c.extraNote, 'из файла');
    assert.equal(c.vitals.note, 'вложенный');
  });

  test('an empty patch changes nothing but is acknowledged', () => {
    const w = table();
    const before = w.rev('char', 'rin', 'gm');
    const r = charPatch(w, MIO, { id: 'rin', set: {} }, opEnv());
    assert.equal(code(r), 'ok');
    assert.equal(w.rev('char', 'rin', 'gm'), before);
  });
});

describe('char:claim and char:release', () => {
  test('a free PC goes to the first who claims it', () => {
    const w = table();
    const r = charClaim(w, KATYA, 'aoi');
    assert.equal(code(r), 'ok');
    assert.equal(touchedOf(r).access, true);
    assert.equal(w.char('aoi')!.owner, 'Катя');
    assert.equal(code(charClaim(w, MIO, 'aoi')), 'taken');
    assert.equal(code(charClaim(w, KATYA, 'aoi')), 'ok');
  });

  test('what cannot be claimed', () => {
    assert.equal(code(charClaim(table(), KATYA, 'curse')), 'not-found');
    assert.equal(code(charClaim(table(), KATYA, 'nobody')), 'not-found');
    assert.equal(code(charClaim(table(), GM, 'aoi')), 'forbidden');
    const w = table();
    w.setCampaign({ ...w.campaign, policy: { ...w.campaign.policy, claims: false } });
    assert.equal(code(charClaim(w, KATYA, 'aoi')), 'forbidden');
    const full = table();
    full.setCampaign({ ...full.campaign, policy: { ...full.campaign.policy, maxOwned: 1 } });
    assert.equal(code(charClaim(full, MIO, 'aoi')), 'limit');
  });

  test('the owner or the GM releases', () => {
    const w = table();
    assert.equal(code(charRelease(w, KATYA, 'rin')), 'forbidden');
    const r = charRelease(w, MIO, 'rin');
    assert.equal(code(r), 'ok');
    assert.equal(touchedOf(r).access, true);
    assert.equal(w.char('rin')!.owner, null);
    assert.equal(code(charRelease(w, GM, 'aoi')), 'ok');
  });
});

describe('char:delete', () => {
  test('the GM deletes a character together with its figurines in the scene', () => {
    const w = table({ extraTokens: [makeToken('t-curse-2', 'curse', { vitals: { hp: 1, hpMax: 22, hpTemp: 0, counters: [] } })] });
    const r = charDelete(w, GM, 'curse');
    assert.equal(code(r), 'ok');
    assert.equal(w.char('curse'), undefined);
    assert.equal(w.token('t-curse'), undefined);
    assert.equal(w.token('t-curse-2'), undefined);
    assert.deepEqual([...touchedOf(r).tokens].sort(), ['t-curse', 't-curse-2']);
    assert.ok(touchedOf(r).chars.has('curse'));
  });

  test('only the GM, and only what exists', () => {
    assert.equal(code(charDelete(table(), MIO, 'rin')), 'forbidden');
    assert.equal(code(charDelete(table(), GM, 'nobody')), 'not-found');
  });
});

describe('token:add', () => {
  test('the owner puts down the one figurine of their PC', () => {
    const w = table();
    w.dropToken('t-rin');
    const r = tokenAdd(w, MIO, { char: 'rin', at: [[2, 0, 3]] }, opEnv());
    const { ids } = ok(r);
    assert.equal(ids.length, 1);
    assert.deepEqual(w.token(ids[0]), { id: ids[0], char: 'rin', p: [2, 0, 3], ry: 0, hidden: false, label: null, vitals: null });
    assert.ok(touchedOf(r).tokens.has(ids[0]));
    assert.ok(touchedOf(r).chars.has('rin'));
  });

  test('an owner who already sees a figurine gets its id and nothing changes', () => {
    const w = table();
    const r = tokenAdd(w, MIO, { char: 'rin', at: [[5, 0, 5]] }, opEnv());
    assert.deepEqual(ok(r), { ids: ['t-rin'] });
    assert.deepEqual(w.token('t-rin')!.p, [1, 0, 1]);
    assert.equal([...w.tokens()].length, 3);
    assert.equal(touchedOf(r).tokens.size, 0);
  });

  test('what a player may not add', () => {
    const w = table();
    w.dropToken('t-rin');
    assert.equal(code(tokenAdd(w, KATYA, { char: 'rin', at: [[0, 0, 0]] }, opEnv())), 'forbidden');
    assert.equal(code(tokenAdd(w, KATYA, { char: 'guard', at: [[0, 0, 0]] }, opEnv())), 'not-found');
    assert.equal(code(tokenAdd(w, MIO, { char: 'rin', at: [[0, 0, 0], [1, 0, 0]] }, opEnv())), 'forbidden');
    assert.equal(code(tokenAdd(w, MIO, { char: 'rin', at: [[0, 0, 0]], hidden: true }, opEnv())), 'forbidden');
    assert.equal(code(tokenAdd(w, MIO, { char: 'rin', at: [[0, 0, 0]], label: 'Я' }, opEnv())), 'forbidden');
    assert.equal(code(tokenAdd(w, MIO, { char: 'rin', at: [[0, 0, 0]] }, opEnv())), 'ok');
  });

  test('a template gets numbered labels and its own vitals per figurine', () => {
    const w = table();
    const at = Array.from({ length: 5 }, (_, i): [number, number, number] => [i, 0, 0]);
    const { ids } = ok(tokenAdd(w, GM, { char: 'curse', at, hidden: true }, opEnv()));
    const tokens = ids.map((id) => w.token(id)!);
    assert.deepEqual(tokens.map((t) => t.label), ['Проклятие 2', 'Проклятие 3', 'Проклятие 4', 'Проклятие 5', 'Проклятие 6']);
    assert.ok(tokens.every((t) => t.hidden));
    assert.deepEqual(tokens[0].vitals, w.char('curse')!.vitals);
    assert.notEqual(tokens[0].vitals, tokens[1].vitals);
    const more = ok(tokenAdd(w, GM, { char: 'curse', at: [[9, 0, 9]] }, opEnv()));
    assert.equal(w.token(more.ids[0])!.label, 'Проклятие 7');
    const named = ok(tokenAdd(w, GM, { char: 'curse', at: [[8, 0, 8]], label: 'Вожак' }, opEnv()));
    assert.equal(w.token(named.ids[0])!.label, 'Вожак');
  });

  test('the only figurine of a template goes by its name; those after it are numbered from 2 and the first keeps its name', () => {
    const w = table({ extraChars: [makeChar('goblin', { name: 'Гоблин' })] });
    const add = (n = 1) => ok(tokenAdd(w, GM, { char: 'goblin', at: Array.from({ length: n }, (): [number, number, number] => [0, 0, 0]) }, opEnv())).ids.map((id) => w.token(id)!);
    const [first] = add();
    assert.equal(first.label, null);
    assert.deepEqual(add().map((t) => t.label), ['Гоблин 2']);
    assert.equal(w.token(first.id)!.label, null);
    assert.deepEqual(add(2).map((t) => t.label), ['Гоблин 3', 'Гоблин 4']);
    ok(tokenPatch(w, GM, { id: first.id, label: 'Пост 12' }, opEnv()));
    assert.deepEqual(add().map((t) => t.label), ['Гоблин 5'], 'a number in a name of the GM’s is no number of the row');
    for (const t of [...w.tokensOf('goblin')]) w.dropToken(t.id);
    assert.deepEqual(add(2).map((t) => t.label), ['Гоблин 1', 'Гоблин 2'], 'two at once are told apart from the start');
  });

  test('a long name is cut so that the label keeps its number', () => {
    const name = 'Очень длинное имя проклятия, которое не помещается';
    const w = table({ extraChars: [makeChar('long', { name })] });
    const { ids } = ok(tokenAdd(w, GM, { char: 'long', at: [[0, 0, 0], [1, 0, 0]] }, opEnv()));
    const label = w.token(ids[0])!.label!;
    assert.ok(label.length <= LIMITS.label);
    assert.ok(label.endsWith(' 1'));
  });

  test('the scene holds at most LIMITS.tokens figurines', () => {
    const w = table();
    const at = Array.from({ length: LIMITS.tokensPerAdd }, (): [number, number, number] => [0, 0, 0]);
    for (let n = 0; n < Math.floor((LIMITS.tokens - 3) / LIMITS.tokensPerAdd); n++) ok(tokenAdd(w, GM, { char: 'guard', at }, opEnv()));
    assert.equal(code(tokenAdd(w, GM, { char: 'guard', at }, opEnv())), 'limit');
  });

  test('a character that is not there', () => {
    assert.equal(code(tokenAdd(table(), GM, { char: 'nobody', at: [[0, 0, 0]] }, opEnv())), 'not-found');
  });
});

describe('token:move', () => {
  test('the owner moves their figurine; the revision stays', () => {
    const w = table();
    const rev = w.rev('token', 't-rin', 'public');
    const r = tokenMove(w, MIO, { id: 't-rin', p: [3, 0, 4], ry: 1, final: true });
    assert.deepEqual(ok(r).token.p, [3, 0, 4]);
    assert.equal(w.token('t-rin')!.ry, 1);
    assert.equal(w.rev('token', 't-rin', 'public'), rev);
    assert.equal(touchedOf(r).tokens.size, 0);
  });

  test('a move without a facing keeps the facing', () => {
    const w = table();
    ok(tokenMove(w, MIO, { id: 't-rin', p: [3, 0, 4], ry: 1, final: false }));
    ok(tokenMove(w, MIO, { id: 't-rin', p: [4, 0, 4], final: true }));
    assert.equal(w.token('t-rin')!.ry, 1);
  });

  test('refusals', () => {
    const w = table();
    assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [0, 0, 0], final: true })), 'ok');
    assert.equal(code(tokenMove(w, MIO, { id: 't-guard', p: [0, 0, 0], final: true })), 'not-found');
    assert.equal(code(tokenMove(w, KATYA, { id: 't-rin', p: [0, 0, 0], final: true })), 'forbidden');
    assert.equal(code(tokenMove(w, GM, { id: 't-guard', p: [0, 0, 0], final: true })), 'ok');
    assert.equal(code(tokenMove(w, GM, { id: 'nobody', p: [0, 0, 0], final: true })), 'not-found');
  });
});

describe('token:patch', () => {
  test('the GM shows a hidden figurine; the card visibility changes with it', () => {
    const w = table();
    const r = tokenPatch(w, GM, { id: 't-guard', hidden: false, label: 'Часовой' }, opEnv());
    assert.equal(code(r), 'ok');
    assert.equal(w.token('t-guard')!.hidden, false);
    assert.equal(w.token('t-guard')!.label, 'Часовой');
    assert.ok(touchedOf(r).chars.has('guard'));
    assert.equal(ok(r).rev, w.rev('token', 't-guard', 'gm'));
  });

  test('vitals and counters belong to template figurines', () => {
    const w = table({ extraChars: [makeChar('pet', { kind: 'npc', unique: false, owner: 'Мио' })], extraTokens: [makeToken('t-pet', 'pet', { vitals: { hp: 5, hpMax: 5, hpTemp: 0, counters: [] } })] });
    ok(tokenPatch(w, MIO, { id: 't-pet', vitals: { hp: 2 }, counters: [{ op: 'add', name: 'Ярость', cur: 1, max: null }] }, opEnv()));
    assert.equal(w.token('t-pet')!.vitals!.hp, 2);
    assert.equal(w.token('t-pet')!.vitals!.counters[0].name, 'Ярость');
    assert.equal(code(tokenPatch(w, MIO, { id: 't-rin', vitals: { hp: 2 } }, opEnv())), 'forbidden');
    assert.equal(code(tokenPatch(w, GM, { id: 't-rin', vitals: { hp: 2 } }, opEnv())), 'bad-input');
    assert.equal(code(tokenPatch(w, MIO, { id: 't-pet', hidden: true }, opEnv())), 'forbidden');
    w.setSettings({ ...w.settings, lockSheets: true });
    assert.equal(code(tokenPatch(w, MIO, { id: 't-pet', vitals: { hpMax: 9 } }, opEnv())), 'locked');
    assert.equal(code(tokenPatch(w, MIO, { id: 't-pet', vitals: { hp: 4 } }, opEnv())), 'ok');
  });

  test('a hidden figurine does not exist for a player', () => {
    assert.equal(code(tokenPatch(table(), KATYA, { id: 't-guard', vitals: { hp: 1 } }, opEnv())), 'not-found');
  });
});

describe('token:remove', () => {
  test('the owner removes their figurine; missing ids are skipped', () => {
    const w = table();
    const r = tokenRemove(w, MIO, ['t-rin', 'gone', 't-guard']);
    assert.deepEqual(ok(r), { removed: 1 });
    assert.equal(w.token('t-rin'), undefined);
    assert.ok(touchedOf(r).chars.has('rin'));
  });

  test('one refused figurine refuses the request', () => {
    const w = table();
    assert.equal(code(tokenRemove(w, MIO, ['t-rin', 't-curse'])), 'forbidden');
    assert.ok(w.token('t-rin'));
    assert.deepEqual(ok(tokenRemove(w, GM, ['t-curse', 't-guard'])), { removed: 2 });
    assert.deepEqual(ok(tokenRemove(w, MIO, ['t-rin'])), { removed: 1 });
  });
});

describe('ability:save', () => {
  test('leaves are set and the file changes in those values only', () => {
    const w = table();
    const base = w.rev('ability', 'strike', 'gm');
    const r = abilitySave(w, GM, { id: 'strike', base, ops: [
      { path: '/name', value: 'Удар' },
      { path: '/icon/color', value: '#123456' },
      { path: '/fx/blocks/1/at', value: 0.4 },
      { path: '/range', value: 10 },
    ] }, opEnv());
    const { rev } = ok(r);
    const a = w.ability('strike')!;
    assert.equal(a.name, 'Удар');
    assert.equal(a.icon.color, '#123456');
    assert.equal((a.fx as { blocks: Array<{ at: number }> }).blocks[1].at, 0.4);
    assert.equal(a.range, 10);
    assert.equal(rev, w.rev('ability', 'strike', 'gm'));
    assert.ok(touchedOf(r).abilities.has('strike'));
  });

  test('a missing parent is made as an object; the grandparent must exist', () => {
    const w = table();
    const base = w.rev('ability', 'strike', 'gm');
    ok(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/fx/palette/main', value: '#ff0000' }, { path: '/fx/blocks/0/params/glow', value: 2 }] }, opEnv()));
    const fx = w.ability('strike')!.fx as unknown as { palette: { main: string }; blocks: Array<{ params: { glow: number } }> };
    assert.equal(fx.palette.main, '#ff0000');
    assert.equal(fx.blocks[0].params.glow, 2);
    const again = w.rev('ability', 'strike', 'gm');
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base: again, ops: [{ path: '/fx/nothing/here/x', value: 1 }] }, opEnv())), 'bad-input');
  });

  test('the saving throw of the targets: put on an ability without dice, changed, and gone without a trace', () => {
    const w = table();
    const save = (...ops: SaveOp[]) => ok(abilitySave(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), ops }, opEnv()));
    save({ path: '/roll/save/stat', value: 1 });
    assert.deepEqual(w.ability('strike')!.roll, { save: { stat: 1 } });
    save({ path: '/roll/save/half', value: true }, { path: '/roll/save/stat', value: 2 });
    assert.deepEqual(w.ability('strike')!.roll, { save: { stat: 2, half: true } });
    save({ path: '/roll/damage', value: '8d6' });
    save({ path: '/roll/save', remove: true });
    assert.deepEqual(w.ability('strike')!.roll, { damage: '8d6' });
    save({ path: '/roll/damage', remove: true });
    assert.equal('roll' in w.ability('strike')!, false);
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), ops: [{ path: '/roll/save/stat', value: 9 }] }, opEnv())), 'bad-input');
  });

  test('the counter an ability spends: put on, changed, and gone without a trace', () => {
    const w = table();
    const send = (...ops: SaveOp[]) => abilitySave(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), ops }, opEnv());
    ok(send(
      { path: '/choice/kind', value: 'energy' }, { path: '/choice/counter', value: 'zaryady' }, { path: '/choice/name', value: 'Заряды' },
      { path: '/choice/min', value: 1 }, { path: '/choice/max', value: 1 },
    ));
    assert.deepEqual(w.ability('strike')!.choice, { kind: 'energy', counter: 'zaryady', name: 'Заряды', min: 1, max: 1 });
    ok(send({ path: '/choice/max', value: 3 }));
    assert.equal(w.ability('strike')!.choice?.max, 3);
    assert.equal(code(send({ path: '/choice/kind', remove: true })), 'bad-input', 'half of it is no rule');
    ok(send(...['kind', 'counter', 'name', 'min', 'max'].map((key) => ({ path: `/choice/${key}`, remove: true as const }))));
    assert.equal('choice' in w.ability('strike')!, false);
  });

  test('arrays keep their length; remove takes an existing key of an object', () => {
    const w = table();
    const base = w.rev('ability', 'strike', 'gm');
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/fx/blocks/9/at', value: 1 }] }, opEnv())), 'bad-input');
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/fx/blocks/5', value: 1 }] }, opEnv())), 'bad-input');
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/fx/blocks/0', remove: true }] }, opEnv())), 'bad-input');
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/fx/blocks/0/nope', remove: true }] }, opEnv())), 'bad-input');
    ok(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/fx/blocks/0/motes', remove: true }] }, opEnv()));
    assert.equal('motes' in (w.ability('strike')!.fx as { blocks: object[] }).blocks[0], false);
  });

  test('all or nothing, then the whole ability is validated', () => {
    const w = table();
    const base = w.rev('ability', 'strike', 'gm');
    const r = abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/cost', value: 'два' }, { path: '/range', value: 'far' }] }, opEnv());
    assert.equal(code(r), 'bad-input');
    assert.ok(!r.ok && r.issues?.some((i) => i.path === '/range'));
    assert.equal(w.ability('strike')!.cost, 'действие');
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/name', value: '' }] }, opEnv())), 'bad-input');
  });

  test('a save against an older revision is stale', () => {
    const w = table();
    const base = w.rev('ability', 'strike', 'gm');
    ok(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/cost', value: 'бонус' }] }, opEnv()));
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/cost', value: 'реакция' }] }, opEnv())), 'stale');
  });

  test('proto segments and roots the inspector may not touch never reach the ability', () => {
    const read = createReaders(testHooks())['ability:save'];
    for (const path of ['/fx/__proto__/x', '/status', '/approvedTag', '/remarks/0/text', '/id', '/extra']) {
      assert.equal(read({ id: 'strike', base: 1, ops: [{ path, value: 1 }] }).ok, false, path);
    }
    const w = table();
    const base = w.rev('ability', 'strike', 'gm');
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/fx/constructor/x', value: 1 }] }, opEnv())), 'bad-input');
    assert.equal(code(abilitySave(w, GM, { id: 'strike', base, ops: [{ path: '/status', value: 'approved' }] }, opEnv())), 'bad-input');
    assert.equal(({} as Record<string, unknown>).x, undefined);
  });

  test('an approved ability is approved again after the GM\'s own save; a changed one stays changed', () => {
    const w = table();
    const approved = ok(abilityStatus(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), status: 'approved' }));
    ok(abilitySave(w, GM, { id: 'strike', base: approved.rev, ops: [{ path: '/fx/blocks/0/dur', value: 0.9 }] }, opEnv()));
    const a = w.ability('strike')!;
    assert.equal(effectiveStatus(a), 'approved');
    assert.equal(a.approvedTag, abilityTag(a));
    w.putAbility({ ...a, range: 50 });
    const changed = w.ability('strike')!;
    assert.equal(effectiveStatus(changed), 'changed');
    ok(abilitySave(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), ops: [{ path: '/cost', value: 'x' }] }, opEnv()));
    assert.equal(effectiveStatus(w.ability('strike')!), 'changed');
  });

  test('a hand-approved ability without a tag is stamped by the first save', () => {
    const w = table();
    ok(abilitySave(w, GM, { id: 'wave', base: w.rev('ability', 'wave', 'gm'), ops: [{ path: '/cost', value: 'x' }] }, opEnv()));
    const a = w.ability('wave')!;
    assert.equal(a.approvedTag, abilityTag(a));
  });

  test('unknown top-level keys survive a save; only the GM saves', () => {
    const w = table();
    w.putAbility({ ...w.ability('strike')!, authorNote: 'из файла' } as Ability);
    ok(abilitySave(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), ops: [{ path: '/cost', value: 'x' }] }, opEnv()));
    assert.equal((w.ability('strike') as Ability & { authorNote?: string }).authorNote, 'из файла');
    assert.equal(code(abilitySave(w, MIO, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), ops: [{ path: '/cost', value: 'y' }] }, opEnv())), 'forbidden');
    assert.equal(code(abilitySave(w, GM, { id: 'nothing', base: 1, ops: [{ path: '/cost', value: 'y' }] }, opEnv())), 'not-found');
  });
});

describe('ability:block', () => {
  test('one change of the list of blocks is checked with the whole ability and keeps an approval', () => {
    const w = table();
    const rev = () => w.rev('ability', 'strike', 'gm');
    const types = () => (w.ability('strike')!.fx as { blocks: Array<{ type: string }> }).blocks.map((b) => b.type);
    const was = types();
    ok(abilityStatus(w, GM, { id: 'strike', base: rev(), status: 'approved' }));
    ok(abilityBlock(w, GM, { id: 'strike', base: rev(), op: { kind: 'add', block: { type: 'beat' }, to: 0 } }, opEnv()));
    assert.deepEqual(types(), ['beat', ...was]);
    assert.equal(effectiveStatus(w.ability('strike')!), 'approved');
    assert.equal(code(abilityBlock(w, GM, { id: 'strike', base: rev(), op: { kind: 'remove', at: 30 } }, opEnv())), 'bad-input');
    assert.equal(code(abilityBlock(w, GM, { id: 'strike', base: rev() - 1, op: { kind: 'remove', at: 0 } }, opEnv())), 'stale');
    assert.equal(code(abilityBlock(w, MIO, { id: 'strike', base: rev(), op: { kind: 'remove', at: 0 } }, opEnv())), 'forbidden');
    ok(abilityBlock(w, GM, { id: 'strike', base: rev(), op: { kind: 'remove', at: 0 } }, opEnv()));
    assert.deepEqual(types(), was);
  });
});

describe('ability:new and ability:delete', () => {
  test('a copy keeps the card and the animation, not the remarks and the approval; a blank one is valid; ids stay free', () => {
    const w = table();
    ok(abilityStatus(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), status: 'approved' }));
    ok(abilityRemark(w, GM, 'strike', { kind: 'add', text: 'медленнее' }, opEnv()));
    const from = w.ability('strike')!;
    const { id } = ok(abilityNew(w, GM, { name: 'Удар льдом', from: 'strike' }, opEnv()));
    const made = w.ability(id)!;
    assert.match(id, /^udar-l/);
    assert.deepEqual(made.fx, from.fx);
    assert.deepEqual([made.name, made.status, made.remarks, made.cost], ['Удар льдом', 'draft', [], from.cost]);
    assert.equal('approvedTag' in made, false);
    const again = ok(abilityNew(w, GM, { name: 'Удар льдом', from: null }, opEnv()));
    assert.equal(again.id, `${id}-2`);
    assert.equal(parseAbilityFile(structuredClone(w.ability(again.id)), again.id, SCHEMA_HOOKS).ok, true);
    assert.deepEqual([w.ability(again.id)!.icon.glyph, made.icon], ['Уд', from.icon], 'a blank one has the first letters of its name');
    const bare = ok(abilityNew(w, GM, { name: '«!»', from: null }, opEnv()));
    assert.equal(w.ability(bare.id)!.icon.glyph, '✦');
    assert.equal(code(abilityNew(w, GM, { name: 'Х', from: 'no-such' }, opEnv())), 'not-found');
    assert.equal(code(abilityNew(w, MIO, { name: 'Х', from: null }, opEnv())), 'forbidden');
  });

  test('the file of an ability of another campaign makes a draft of its own; one the table cannot read is refused with the reason', () => {
    const w = table();
    const from = w.ability('strike')!;
    const file = { ...JSON.parse(printAbility({ ...from, name: 'Удар', approvedTag: 'x', remarks: [] } as never, SCHEMA_HOOKS)), status: 'approved', remarks: [{ text: 'медленнее', at: 1, by: 'gm', done: false }] };
    const { id } = ok(abilityNew(w, GM, { name: 'Удар', from: null, file }, opEnv()));
    const made = w.ability(id)!;
    assert.deepEqual([made.id === 'strike', made.name, made.status, made.remarks, 'approvedTag' in made], [false, 'Удар', 'draft', [], false]);
    assert.deepEqual([made.fx, made.target, made.icon], [from.fx, from.target, from.icon]);
    const count = [...w.abilities()].length;
    const bad = abilityNew(w, GM, { name: 'Удар', from: null, file: { ...file, fx: { blocks: [{ type: 'no-such' }] } } }, opEnv({ hooks: SCHEMA_HOOKS }));
    assert.equal(code(bad), 'bad-input');
    const later = abilityNew(w, GM, { name: 'Удар', from: null, file: { ...file, v: 99 } }, opEnv());
    assert.match(JSON.stringify(later), /более новой версией/);
    assert.equal(code(abilityNew(w, GM, { name: 'Удар', from: 'strike', file }, opEnv())), 'bad-input', 'one source, never the first of two in silence');
    assert.equal([...w.abilities()].length, count);
  });

  test('an ability somebody has is not deleted', () => {
    const w = table();
    const { id } = ok(abilityNew(w, GM, { name: 'Лишняя', from: null }, opEnv()));
    assert.equal(code(abilityDelete(w, MIO, id)), 'forbidden');
    const c = [...w.chars()][0];
    w.putChar({ ...c, abilities: [...c.abilities, id] });
    assert.equal(code(abilityDelete(w, GM, id)), 'conflict');
    // an item that gives it keeps it too: the player would lose what he holds without a word
    const item = { id: 'wand', name: 'Жезл', qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability: id, counter: null, by: '' };
    w.putChar({ ...c, records: { ...c.records, inventory: { ...c.records.inventory, items: [item] } } });
    assert.equal(code(abilityDelete(w, GM, id)), 'conflict');
    w.putChar(c);
    ok(abilityDelete(w, GM, id));
    assert.equal(w.ability(id), undefined);
    assert.equal(code(abilityDelete(w, GM, id)), 'not-found');
  });
});

describe('ability:status and ability:remark', () => {
  test('approve stamps the tag, draft removes it; nobody\'s access changes', () => {
    const w = table();
    const r = abilityStatus(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), status: 'approved' });
    assert.equal(touchedOf(r).access, false);
    const a = w.ability('strike')!;
    assert.equal(a.status, 'approved');
    assert.equal(a.approvedTag, abilityTag(a));
    ok(abilityStatus(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), status: 'draft' }));
    assert.equal(w.ability('strike')!.status, 'draft');
    assert.equal('approvedTag' in w.ability('strike')!, false);
    assert.equal(code(abilityStatus(w, GM, { id: 'strike', base: 1, status: 'approved' })), 'stale');
    assert.equal(code(abilityStatus(w, MIO, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), status: 'approved' })), 'forbidden');
  });

  test('a remark is stamped with the time, kept unique by at, marked done and removed', () => {
    const w = table();
    const first = ok(abilityRemark(w, GM, 'strike', { kind: 'add', text: 'медленнее', t: 0.95, block: 'punch' }, opEnv()));
    const second = ok(abilityRemark(w, GM, 'strike', { kind: 'add', text: 'ярче' }, opEnv()));
    assert.equal(first.at, NOW);
    assert.equal(second.at, NOW + 1);
    assert.deepEqual(w.ability('strike')!.remarks, [
      { at: NOW, text: 'медленнее', done: false, t: 0.95, block: 'punch' },
      { at: NOW + 1, text: 'ярче', done: false },
    ]);
    const done = ok(abilityRemark(w, GM, 'strike', { kind: 'done', at: NOW, done: true }, opEnv()));
    assert.equal(done.at, NOW);
    assert.equal(w.ability('strike')!.remarks[0].done, true);
    ok(abilityRemark(w, GM, 'strike', { kind: 'remove', at: NOW }, opEnv()));
    assert.deepEqual(w.ability('strike')!.remarks.map((r) => r.at), [NOW + 1]);
    assert.equal(code(abilityRemark(w, GM, 'strike', { kind: 'remove', at: 42 }, opEnv())), 'not-found');
    assert.equal(code(abilityRemark(w, GM, 'strike', { kind: 'done', at: 42, done: true }, opEnv())), 'not-found');
  });

  test('at most LIMITS.remarks remarks', () => {
    const remarks = Array.from({ length: LIMITS.remarks }, (_, i) => ({ at: i + 1, text: 'x', done: false }));
    const w = table({ abilities: [makeAbility('strike', { remarks })] });
    assert.equal(code(abilityRemark(w, GM, 'strike', { kind: 'add', text: 'ещё' }, opEnv())), 'limit');
  });
});

describe('campaign:patch', () => {
  test('title, labels and a part of the policy; unknown keys of the file stay', () => {
    const w = table();
    w.setCampaign({ ...w.campaign, theme: 'тёмная' } as typeof w.campaign);
    const r = campaignPatch(w, GM, { title: 'Новая', policy: { maxOwned: 2 } });
    assert.equal(code(r), 'ok');
    assert.equal(touchedOf(r).campaign, true);
    assert.equal(w.campaign.title, 'Новая');
    assert.equal(w.campaign.policy.maxOwned, 2);
    assert.equal(w.campaign.policy.claims, true);
    assert.equal((w.campaign as typeof w.campaign & { theme?: string }).theme, 'тёмная');
    assert.equal(code(campaignPatch(w, MIO, { title: 'x' })), 'forbidden');
  });

  test('the names of the stats typed by the GM are marked as his own; the same list sent again marks nothing', () => {
    const w = table();
    assert.equal(code(campaignPatch(w, GM, { statLabels: [...w.campaign.statLabels] })), 'ok');
    assert.equal(w.campaign.statLabelsOwn, undefined, 'a campaign as it began: its names follow the language of a page');
    assert.equal(code(campaignPatch(w, GM, { statLabels: ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'] })), 'ok');
    assert.equal(w.campaign.statLabelsOwn, true);
    assert.equal(code(campaignPatch(w, GM, { title: 'Новая' })), 'ok');
    assert.equal(w.campaign.statLabelsOwn, true);
    // typed back into the set a table of this language begins with, they follow the language of a page again
    const begun = ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'];
    assert.equal(code(campaignPatch(w, GM, { statLabels: begun })), 'ok');
    assert.equal(w.campaign.statLabelsOwn, undefined);
    // and the other way round on an English table: its own set is the English one, the Russian one is typed
    assert.equal(code(campaignPatch(w, GM, { lang: 'en' })), 'ok');
    assert.equal(code(campaignPatch(w, GM, { statLabels: ['Мощь', ...begun.slice(1)] })), 'ok');
    assert.equal(code(campaignPatch(w, GM, { statLabels: begun })), 'ok');
    assert.equal(w.campaign.statLabelsOwn, true, 'Russian names on an English table are the GM\'s own');
    assert.equal(code(campaignPatch(w, GM, { statLabels: ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'] })), 'ok');
    assert.equal(w.campaign.statLabelsOwn, undefined);
  });

  test('a table begun in Russian and switched to English: one name typed leaves the other five English, and typed back the table is untouched', () => {
    const w = table();
    const begun = [...w.campaign.statLabels];
    const english = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
    assert.equal(code(campaignPatch(w, GM, { lang: 'en' })), 'ok');
    assert.deepEqual([w.campaign.statLabels, w.campaign.statLabelsOwn], [begun, undefined], 'the file keeps the Russian set, unmarked');
    // the same list of an untouched table changes nothing in the file
    assert.equal(code(campaignPatch(w, GM, { statLabels: begun })), 'ok');
    assert.deepEqual([w.campaign.statLabels, w.campaign.statLabelsOwn], [begun, undefined]);
    // the page sends the other five as the file has them; unmarked, they were English on every English page
    assert.equal(code(campaignPatch(w, GM, { statLabels: ['MIGHT', ...begun.slice(1)] })), 'ok');
    assert.deepEqual([w.campaign.statLabels, w.campaign.statLabelsOwn], [['MIGHT', ...english.slice(1)], true]);
    assert.equal(code(campaignPatch(w, GM, { statLabels: english })), 'ok');
    assert.deepEqual([w.campaign.statLabels, w.campaign.statLabelsOwn], [english, undefined]);
  });

  test('a campaign written before the mark existed: names of the GM\'s own without it are not written over when one is changed', () => {
    const begun = [...table().campaign.statLabels];
    for (const old of [['МОЩЬ', 'ПРОВ', 'ТЕЛО', 'УМ', 'ВОЛЯ', 'ШАРМ'], ['МОЩЬ', ...begun.slice(1)], ['MIGHT', 'DEX', 'CON', 'INT', 'WIS', 'CHA']]) {
      for (const lang of ['ru', 'en', undefined] as const) {
        const w = table();
        w.campaign.statLabels = [...old];
        if (lang !== undefined) w.campaign.lang = lang;
        // the same list sent again leaves the file as it was written
        assert.equal(code(campaignPatch(w, GM, { statLabels: [...old] })), 'ok');
        assert.deepEqual([w.campaign.statLabels, w.campaign.statLabelsOwn], [old, undefined]);
        const sent = old.map((l, i) => (i === 1 ? 'ЛВК' : l));
        assert.equal(code(campaignPatch(w, GM, { statLabels: sent })), 'ok');
        assert.deepEqual([w.campaign.statLabels, w.campaign.statLabelsOwn], [sent, true], `${old.join(' ')} on a table of ${lang}`);
      }
    }
  });
});

describe('renameOwner', () => {
  test('the characters of the old name follow the new one', () => {
    const w = table();
    const r = renameOwner(w, nameKey('Мио'), 'Мия');
    assert.deepEqual(ok(r), { carried: 1 });
    assert.equal(w.char('rin')!.owner, 'Мия');
    assert.equal(touchedOf(r).access, true);
  });

  test('nothing is carried to a name that owns characters already', () => {
    const w = table();
    ok(charClaim(w, KATYA, 'aoi'));
    assert.deepEqual(ok(renameOwner(w, nameKey('Мио'), 'катя')), { carried: 0 });
    assert.equal(w.char('rin')!.owner, 'Мио');
  });

});

describe('normalize', () => {
  test('a unique flip that came from the file rewrites the vitals of the figurines', () => {
    const w = table();
    w.putChar({ ...w.char('curse')!, unique: true });
    const t = normalize(w, { ...emptyTouched(), chars: new Set(['curse']) }, opEnv());
    assert.ok(t.tokens.has('t-curse'));
    assert.equal(w.token('t-curse')!.vitals, null);
    w.putChar({ ...w.char('guard')!, unique: false });
    normalize(w, { ...emptyTouched(), chars: new Set(['guard']) }, opEnv());
    assert.deepEqual(w.token('t-guard')!.vitals, w.char('guard')!.vitals);
  });

  test('nothing to fix touches nothing', () => {
    const w = table();
    const t = normalize(w, { ...emptyTouched(), chars: new Set(['rin', 'gone']) }, opEnv());
    assert.equal(t.tokens.size, 0);
  });
});
