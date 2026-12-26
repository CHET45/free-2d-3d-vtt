// What the table knows about a figurine, turned into what the scene draws.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toDisplay } from './display.ts';

const IMAGE = '0123456789abcdef0123.png';
const PORTRAIT = 'fedcba98765432100123.webp';

const LOOK = {
  kind: 'standee', color: '#3366cc', scale: 1.2, figure: null, image: IMAGE, model: null,
  standee: { frame: 'card', focus: [0.5, 0.3] }, modelYaw: 0,
};

function input(over = {}) {
  return {
    token: { id: 'tok-1', char: 'rin', p: [1, 2, 3], ry: 0.5, label: null, hidden: false },
    card: { kind: 'pc', name: 'Белая Ведьма', subtitle: 'ученик', portrait: PORTRAIT, look: LOOK },
    hp: { cur: 23, max: 31, temp: 5 },
    mine: true,
    canMove: true,
    blocked: null,
    ...over,
  };
}

test('a height is told only of one that stands high', () => {
  const at = (high) => toDisplay(input({ token: { ...input().token, high } }));
  assert.equal(at(30).high, 30);
  for (const none of [undefined, 0]) assert.equal('high' in at(none), false);
});

test('it is down at no hit points, by the numbers or by the server\'s word alone; not one without hit points at all', () => {
  const down = (over) => toDisplay(input(over)).down;
  assert.equal(down({ hp: { cur: 0, max: 31, temp: 5 } }), true);
  assert.equal(down({ hp: null, wounds: 'low', down: true }), true);
  for (const hp of [{ cur: 1, max: 31, temp: 0 }, { cur: 0, max: 0, temp: 0 }, null]) assert.equal(down({ hp }), undefined);
});

test('a figurine with its card: everything the scene needs, nothing else', () => {
  assert.deepEqual(toDisplay(input()), {
    id: 'tok-1',
    char: 'rin',
    name: 'Белая Ведьма',
    monogram: 'Белая Ведьма',
    subtitle: 'ученик',
    look: LOOK,
    portrait: PORTRAIT,
    p: [1, 2, 3],
    ry: 0.5,
    hidden: false,
    pc: true,
    hp: { cur: 23, max: 31, temp: 5 },
    own: true,
    canMove: true,
    blocked: null,
  });
});

test('the label of a figurine goes over the name of its character; the monogram stays the character\'s', () => {
  const d = toDisplay(input({ token: { id: 't', char: 'curse', p: [0, 0, 0], ry: 0, label: 'Проклятие 3', hidden: false } }));
  assert.equal(d.name, 'Проклятие 3');
  assert.equal(d.monogram, 'Белая Ведьма');
  // an empty label is no label
  const bare = toDisplay(input({ token: { id: 't', char: 'curse', p: [0, 0, 0], ry: 0, label: '', hidden: false } }));
  assert.equal(bare.name, 'Белая Ведьма');
});

test('what a player is told of an enemy goes to the plate: the step, or that the numbers were opened; else nothing of it', () => {
  assert.equal(toDisplay(input({ hp: null, wounds: 'hurt' })).wounds, 'hurt');
  assert.equal(toDisplay(input({ openHp: true })).openHp, true);
  const plain = toDisplay(input({ wounds: undefined, openHp: false }));
  assert.equal('wounds' in plain || 'openHp' in plain, false);
});

test('a figurine whose card has not arrived: a grey pawn named «…»', () => {
  const d = toDisplay(input({ card: undefined, hp: null, mine: false, canMove: false }));
  assert.equal(d.look, null);
  assert.equal(d.name, '…');
  assert.equal(d.monogram, '');
  assert.equal(d.subtitle, '');
  assert.equal(d.portrait, null);
  assert.equal(d.pc, false);
  assert.equal(d.hp, null);
  // its label still shows
  const labelled = toDisplay(input({ card: undefined, token: { id: 't', char: 'c', p: [0, 0, 0], ry: 0, label: 'Гоблин 2', hidden: false } }));
  assert.equal(labelled.name, 'Гоблин 2');
  assert.equal(labelled.look, null);
});

test('pc, own, canMove, blocked, hidden and hit points pass through', () => {
  const npc = toDisplay(input({
    card: { kind: 'npc', name: 'Страж', subtitle: '', portrait: null, look: LOOK },
    token: { id: 't', char: 'guard', p: [4, 0, -1], ry: -1, label: null, hidden: true },
    hp: null, mine: false, canMove: true, blocked: null,
  }));
  assert.equal(npc.pc, false);
  assert.equal(npc.own, false);
  assert.equal(npc.canMove, true);
  assert.equal(npc.hidden, true);
  assert.equal(npc.hp, null);
  assert.equal(npc.portrait, null);

  const stopped = toDisplay(input({ canMove: false, blocked: 'Ведущий остановил игроков' }));
  assert.equal(stopped.own, true);
  assert.equal(stopped.canMove, false);
  assert.equal(stopped.blocked, 'Ведущий остановил игроков');
  assert.deepEqual(stopped.hp, { cur: 23, max: 31, temp: 5 });
});

test('a broken look is normalised, never thrown on', () => {
  const broken = { kind: 'dragon', color: 'red', scale: 99, figure: 7, image: 'nope', model: IMAGE, standee: { frame: 'round', focus: [3, 'x'] }, modelYaw: 45, extra: true };
  const d = toDisplay(input({ card: { kind: 'pc', name: 'Ведьма', subtitle: '', portrait: null, look: broken } }));
  assert.deepEqual(d.look, {
    kind: 'standee', color: '#c8644a', scale: 6, figure: null, image: null, model: null,
    standee: { frame: 'auto', focus: [0.5, 0.25] }, modelYaw: 0,
  });
  for (const look of [null, undefined, 5, 'figure', [], {}]) {
    const out = toDisplay(input({ card: { kind: 'npc', name: 'Х', subtitle: '', portrait: null, look } })).look;
    assert.equal(out.kind, 'standee');
    assert.equal(out.scale, 1);
  }
});

test('the result shares nothing with the store: a later change of the store does not reach the scene', () => {
  const i = input();
  const d = toDisplay(i);
  i.token.p[0] = 99;
  i.hp.cur = 0;
  i.card.look.color = '#000000';
  assert.deepEqual(d.p, [1, 2, 3]);
  assert.deepEqual(d.hp, { cur: 23, max: 31, temp: 5 });
  assert.equal(d.look.color, '#3366cc');
  assert.notEqual(d.look, i.card.look);
});

test('a position that is not three numbers stands at the origin', () => {
  const d = toDisplay(input({ token: { id: 't', char: 'c', p: [1, NaN], ry: Infinity, label: null, hidden: false } }));
  assert.deepEqual(d.p, [1, 0, 0]);
  assert.equal(d.ry, 0);
});

test('the mark of a summoned figurine passes through as a copy; one put by hand has none', () => {
  const summon = { by: 'tok-0', since: 1234 };
  const base = input();
  const d = toDisplay({ ...base, token: { ...base.token, summon } });
  assert.deepEqual(d.summon, summon);
  assert.notEqual(d.summon, summon);
  assert.equal('summon' in toDisplay(input()), false);
});
