import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dealsOf } from './cast-deals.ts';

const ab = (name: string, description = '', roll?: object) => dealsOf({ name, description, ...(roll ? { roll } : {}) } as Parameters<typeof dealsOf>[0]);

test('the dice of a card speak first, then its words; both or neither is no answer', () => {
  assert.equal(ab('Огненный шар', '', { damage: '8d6' }), 'dmg');
  assert.equal(ab('Удар', 'Ранит цель и лечит заклинателя.', { damage: '3d6' }), 'dmg', 'its targets are hurt');
  assert.equal(ab('Исцеляющее слово', '', { damage: '1d4+3' }), null, 'dice under a name that heals');
  assert.equal(ab('Огненный шар', 'Урон 2d8.', { damage: '2d8', heals: true }), 'heal', 'the card itself says so');
  assert.equal(ab('Healing Word'), 'heal');
  assert.equal(ab('Второй шанс', 'The target regains 2d8 hit points.'), 'heal');
  assert.equal(ab('Удар', 'Урон 1d8.'), 'dmg');
  assert.equal(ab('Туман', 'Забирает хиты: урон одному, лечение другому.'), null);
  assert.equal(ab('Щит', 'Стена силы.'), null);
  // the word stands by itself, not inside another
  assert.equal(ab('Щит', 'Цель может уронить оружие.'), null);
  assert.equal(ab('Уронить', ''), null);
  assert.equal(ab('Restore', 'An undamaged object is not changed.'), null);
  assert.equal(ab('Огонь', 'Цель получает 2d6 урона, а половину урона при успехе.'), 'dmg');
  assert.equal(ab('Fireball', 'Fire Damage: 2d6.'), 'dmg');
  assert.equal(ab('Fireball', 'A damaging burst of flame.'), 'dmg');
  assert.equal(ab('Fireball', 'Each creature in the area is damaged.'), 'dmg');
});

test('the starter fireball says what it does: its label waits for the GM with the number in it', () => {
  const ball = JSON.parse(readFileSync(new URL('../fixtures/campaign/abilities/fireball.json', import.meta.url), 'utf8'));
  assert.equal(dealsOf(ball), 'dmg');
  assert.deepEqual(ball.roll, { damage: '8d6', save: { stat: 1, half: true } });
});

test('the healing of the kit is told from the rest of it', () => {
  const kit = new URL('../kits/5e/abilities/', import.meta.url);
  const healing = readdirSync(kit).filter((f) => dealsOf(JSON.parse(readFileSync(new URL(f, kit), 'utf8'))) === 'heal');
  assert.deepEqual(healing.sort(), ['cure-wounds.json', 'healing-word.json', 'lay-on-hands.json', 'second-wind.json']);
  // the pool of the paladin has no dice; the others roll what the SRD says
  const dice = (id: string) => { const { damage, plus } = JSON.parse(readFileSync(new URL(`${id}.json`, kit), 'utf8')).roll ?? {}; return [damage, plus]; };
  assert.deepEqual(['cure-wounds', 'healing-word', 'second-wind', 'lay-on-hands'].map(dice), [['1d8', 'ce'], ['1d4', 'ce'], ['1d10', 'level'], [undefined, undefined]]);
});
