import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropCounter, hurtHp, setCounter, setHp, setHpMax, setHpTemp, setLookColor, setStat } from './edits.ts';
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
  const hurt = hurtHp({ hp: 5, hpTemp: 0 }, { hp: 8, hpTemp: 2 });
  assert.deepEqual(hurt, { vitals: { hp: 5, hpTemp: 0, was: { hp: 8, hpTemp: 2 } } });
  assert.deepEqual(splitCharPatch(hurt), { play: hurt });
  assert.deepEqual(splitCharPatch(setCounter('ce', { cur: 4, was: 5, max: 9 })), { play: { counters: [{ op: 'set', id: 'ce', cur: 4, was: 5 }] }, sheet: { counters: [{ op: 'set', id: 'ce', max: 9 }] } });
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
