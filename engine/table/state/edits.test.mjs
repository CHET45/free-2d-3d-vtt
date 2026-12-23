import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropCounter, setCounter, setHp, setHpBoth, setHpMax, setHpTemp, setLookColor, setStat } from './edits.ts';
import { splitCharPatch } from './patch.ts';

const LOOK = { kind: 'standee', color: '#c8644a', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };

test('HP edits are absolute values, each in the lane its rule puts it', () => {
  assert.deepEqual(setHp(24), { vitals: { hp: 24 } });
  assert.deepEqual(setHpTemp(5), { vitals: { hpTemp: 5 } });
  assert.deepEqual(setHpMax(40), { vitals: { hpMax: 40 } });
  assert.deepEqual(Object.keys(splitCharPatch(setHp(24))), ['play']);
  assert.deepEqual(Object.keys(splitCharPatch(setHpMax(40))), ['sheet'], 'a sheet lock closes the maximum');
});

test('damage sends hit points and temporary hit points as one edit in the lane a sheet lock leaves open', () => {
  assert.deepEqual(setHpBoth(5, 0), { vitals: { hp: 5, hpTemp: 0 } });
  assert.deepEqual(Object.keys(splitCharPatch(setHpBoth(5, 0))), ['play']);
});

test('a counter is set or removed by its id', () => {
  assert.deepEqual(setCounter('ce', { cur: 3 }), { counters: [{ op: 'set', id: 'ce', cur: 3 }] });
  assert.deepEqual(setCounter('ce', { max: null, name: 'ПЭ' }), { counters: [{ op: 'set', id: 'ce', max: null, name: 'ПЭ' }] });
  assert.deepEqual(dropCounter('ce'), { counters: [{ op: 'remove', id: 'ce' }] });
});

test('one score changes, the other five travel with it, and the list given stays as it was', () => {
  const stats = [10, 11, 12, 13, 14, 15];
  assert.deepEqual(setStat(stats, 2, 18), { stats: [10, 11, 18, 13, 14, 15] });
  assert.deepEqual(stats, [10, 11, 12, 13, 14, 15]);
});

test('a colour change sends the whole look and leaves the one given alone', () => {
  const edit = setLookColor(LOOK, '#3355ff');
  assert.deepEqual(edit, { look: { ...LOOK, color: '#3355ff' } });
  assert.equal(LOOK.color, '#c8644a');
});
