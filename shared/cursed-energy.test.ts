import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChar } from '../server/testkit.ts';
import { CE_RESOURCE, ceStat, energyCounter, withCursedEnergy, withEnergyResource } from './cursed-energy.ts';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import { printCharacter } from './stable-json.ts';
import { parseCharacterFile } from './validate.ts';
import { viewChar } from './view.ts';
import { finalOnRead, memoryWorld } from '../server/world.ts';

const ce = { id: 'proklyataya-energiya', name: 'Проклятая энергия', cur: 2, max: 7, reset: 'long' as const, pinned: true };

test('a strategist energy pool follows level and the chosen stat without restoring spent points', () => {
  const c = makeChar('rin', { class: 'Стратег', level: 5, ceAbility: 4, stats: [10, 10, 10, 10, 18, 20], vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [ce] } });
  const next = withCursedEnergy(c);
  assert.equal(next.vitals.counters[0].max, 14);
  assert.equal(next.vitals.counters[0].cur, 2);
  assert.equal(next.records, c.records);
});

test('support includes proficiency, scout and warrior use level plus modifier', () => {
  for (const [kind, max] of [['Специалист поддержки', 12], ['Разведчик', 9], ['Воин', 9], ['Джаггернаут', 9]] as const) {
    const c = makeChar('rin', { class: kind, level: 5, ceAbility: 4, stats: [10, 10, 10, 10, 18, 20], vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [ce] } });
    assert.equal(withCursedEnergy(c).vitals.counters[0].max, max);
  }
});

test('unset CE stat chooses the stronger Wisdom or Charisma and a smaller pool caps current energy', () => {
  const c = makeChar('rin', { class: 'Воин', level: 1, ceAbility: null, stats: [20, 20, 20, 20, 12, 14], vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [{ ...ce, cur: 7 }] } });
  const next = withCursedEnergy(c);
  assert.equal(next.ceAbility, 5);
  assert.equal(next.vitals.counters[0].max, 3);
  assert.equal(next.vitals.counters[0].cur, 3);
});

test('an old «Лимит Созидания» counter is no pool any more: the pool leaves it as it is', () => {
  const limit = { id: 'limit-sozidaniya', name: 'Лимит Созидания', cur: 2, max: 7, reset: 'none' as const, pinned: true };
  const c = makeChar('rin', { class: 'Стратег', level: 3, ceAbility: 4, stats: [10, 10, 10, 10, 16, 10], vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [ce, limit] } });
  assert.deepEqual(withCursedEnergy(c).vitals.counters.map(x => [x.cur, x.max]), [[2, 9], [2, 7]]);
  const plain = makeChar('spirit');
  assert.equal(withCursedEnergy(plain), plain);
});

test('the world derives CE for outside reads and subsequent level/stat edits', () => {
  const c = makeChar('rin', { class: 'Стратег', level: 2, ceAbility: 4, stats: [10, 10, 10, 10, 16, 10], vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [ce] } });
  const read = finalOnRead({ ok: true, value: { ...c, vitals: { ...c.vitals, counters: [{ ...ce, max: 30 }] } }, warnings: [] });
  assert.ok(read.ok);
  assert.equal(read.value.vitals.counters[0].max, 7);
  const w = memoryWorld();
  w.putChar(c);
  w.putChar({ ...w.char('rin')!, level: 3, stats: [10, 10, 10, 10, 18, 10] });
  assert.equal(w.char('rin')!.vitals.counters[0].max, 10);
  assert.equal(w.char('rin')!.vitals.counters[0].cur, 2);
});

test('a character without a known class keeps its custom energy and construction pools', () => {
  for (const kind of ['', 'Мстительный дух']) {
    const c = makeChar('custom', { class: kind, vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [{ ...ce, cur: 18, max: 20 }, { ...ce, id: 'limit', name: 'Лимит Созидания', cur: 3, max: 7 }] } });
    assert.equal(withCursedEnergy(c), c);
    const w = memoryWorld();
    w.putChar(c);
    assert.deepEqual(w.char('custom')!.vitals.counters.map(x => [x.cur, x.max]), [[18, 20], [3, 7]]);
  }
});

test('the counter of cursed energy is the one with its resource id, else the one named «Проклятая энергия» or «ПЭ»', () => {
  const named = { ...ce, id: 'pe', name: 'ПЭ' };
  const marked = { ...ce, id: 'mana', name: 'Мана', resource: CE_RESOURCE };
  assert.equal(energyCounter([ce])?.id, 'proklyataya-energiya');
  assert.equal(energyCounter([{ ...ce, name: 'ПЭ (запас)' }])?.id, 'proklyataya-energiya');
  for (const name of ['Cursed energy', 'CE']) assert.equal(energyCounter([{ ...ce, name }])?.id, 'proklyataya-energiya', name);
  assert.equal(energyCounter([{ ...ce, name: 'Ceremony' }]), null);
  assert.equal(energyCounter([named, marked])?.id, 'mana', 'the id wins over a name');
  assert.equal(energyCounter([{ ...named, resource: 'other' }]), null, 'a counter for another resource is never read by its name');
  assert.equal(energyCounter([{ ...ce, name: 'Патроны' }]), null);
});

test('the counter found by its name gets the resource id, once, so that a rename keeps it; a sheet without one is the same object', () => {
  const c = makeChar('rin', { vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [{ ...ce, id: 'ammo', name: 'Патроны' }, ce] } });
  const stamped = withEnergyResource(c);
  assert.deepEqual(stamped.vitals.counters.map((x) => x.resource), [undefined, CE_RESOURCE]);
  assert.equal(withEnergyResource(stamped), stamped);
  const renamed = { ...stamped, vitals: { ...stamped.vitals, counters: stamped.vitals.counters.map((x) => (x.id === ce.id ? { ...x, name: 'Запас' } : x)) } };
  assert.equal(energyCounter(renamed.vitals.counters)?.id, ce.id);
  const none = makeChar('spirit');
  assert.equal(withEnergyResource(none), none);
  // the world stamps what it reads and what it writes; the file gets the id the next time the sheet is written
  const read = finalOnRead({ ok: true, value: c, warnings: [] });
  assert.ok(read.ok);
  assert.equal(read.value.vitals.counters[1].resource, CE_RESOURCE);
  const w = memoryWorld();
  w.putChar(c);
  assert.equal(w.char('rin')!.vitals.counters[1].resource, CE_RESOURCE);
});

test('a counter keeps its resource id through the file and every view of the sheet; one without stays without', () => {
  const c = makeChar('rin', { vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [{ ...ce, name: 'Запас', resource: CE_RESOURCE }, { ...ce, id: 'ammo', name: 'Патроны' }] } });
  const text = printCharacter(c);
  assert.ok(text.indexOf('"pinned"') < text.indexOf('"resource"'), 'the id comes last in a counter');
  const back = parseCharacterFile(JSON.parse(text), 'rin', PERMISSIVE_HOOKS);
  assert.ok(back.ok, JSON.stringify(!back.ok && back.issues));
  assert.deepEqual(back.warnings, []);
  assert.deepEqual(back.value.vitals.counters.map((x) => x.resource), [CE_RESOURCE, undefined]);
  assert.equal(Object.hasOwn(back.value.vitals.counters[1], 'resource'), false);
  const view = viewChar(back.value, 1, 'sheet') as { vitals: { counters: Array<{ resource?: string }> } };
  assert.deepEqual(view.vitals.counters.map((x) => x.resource), [CE_RESOURCE, undefined]);
  const bad = parseCharacterFile({ ...JSON.parse(text), vitals: { ...c.vitals, counters: [{ ...ce, resource: 'Не id' }] } }, 'rin', PERMISSIVE_HOOKS);
  assert.equal(bad.ok, false, 'a resource id is an id, as the id of the counter is');
});

test('the stat of cursed energy: the chosen one, else the stronger of Wisdom and Charisma, Wisdom on a tie', () => {
  assert.equal(ceStat({ ceAbility: 2, stats: [10, 10, 10, 10, 18, 20] }), 2);
  assert.equal(ceStat({ ceAbility: null, stats: [10, 10, 10, 10, 18, 20] }), 5);
  assert.equal(ceStat({ ceAbility: null, stats: [10, 10, 10, 10, 14, 14] }), 4);
  assert.equal(ceStat({ ceAbility: null, stats: [] }), 4);
});
