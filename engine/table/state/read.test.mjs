import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasSheet, hpPercent, isDraft, publicHp } from './read.ts';

const LOOK = { kind: 'standee', color: '#c8644a', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const BODY = { rev: 1, id: 'yuli', kind: 'pc', owner: 'Аня', name: 'Юлий', subtitle: '', portrait: null, look: LOOK };
const VITALS = { hp: 12, hpMax: 31, hpTemp: 4, counters: [{ id: 'ce', name: 'ПЭ', cur: 1, max: null }] };
const card = (hp) => ({ view: 'card', ...BODY, hp });
const sheet = { view: 'sheet', ...BODY, unique: true, stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30, vitals: VITALS, notes: '', abilities: [] };
const whole = { ...sheet, view: 'gm', gmNotes: '' };
const ability = { rev: 1, id: 'punch', name: 'Удар', icon: { glyph: '✊', color: '#e04040' }, description: '', cost: '', range: null, target: { kind: 'self' } };

test('a sheet and the GM view carry the numbers, a card does not', () => {
  assert.equal(hasSheet(card(null)), false);
  assert.equal(hasSheet(sheet), true);
  assert.equal(hasSheet(whole), true);
});

test('only the GM sees a draft mark: on every ability that is not effectively approved', () => {
  assert.equal(isDraft({ ...ability, view: 'public' }), false);
  assert.equal(isDraft({ ...ability, view: 'gm', effective: 'approved' }), false);
  assert.equal(isDraft({ ...ability, view: 'gm', effective: 'draft' }), true);
  assert.equal(isDraft({ ...ability, view: 'gm', effective: 'changed' }), true);
});

test('HP as a view carries it', () => {
  assert.deepEqual(publicHp(card({ hp: 20, hpMax: 28, hpTemp: 0 })), { hp: 20, hpMax: 28, hpTemp: 0 });
  assert.equal(publicHp(card(null)), null, 'an NPC card has none');
  assert.deepEqual(publicHp(sheet), { hp: 12, hpMax: 31, hpTemp: 4 });
  assert.deepEqual(publicHp(whole), { hp: 12, hpMax: 31, hpTemp: 4 });
});

test('the bar is a share of the maximum, kept between empty and full', () => {
  assert.equal(hpPercent({ hp: 10, hpMax: 40, hpTemp: 0 }), 0.25);
  assert.equal(hpPercent({ hp: 50, hpMax: 40, hpTemp: 0 }), 1);
  assert.equal(hpPercent({ hp: -5, hpMax: 40, hpTemp: 0 }), 0);
  assert.equal(hpPercent({ hp: 5, hpMax: 0, hpTemp: 0 }), 0, 'no maximum, no bar');
});
