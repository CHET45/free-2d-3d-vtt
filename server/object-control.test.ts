// The rights of players over objects: one rule, `mayControlObject`, and a table of
// which operation asks which right. The GM may everything; a player what `traits.control` gives his characters or the
// party; the switch «Игроки не трогают объекты» stops the granted rights; a player's steps on one object join.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mech, ObjectControl, ObjectRight, Traits } from '../shared/model.ts';
import type { ObjectInit, ObjectOp } from '../shared/protocol.ts';
import { mayControlObject } from '../shared/permissions.ts';
import { objectSet } from './object-ops.ts';
import { crate, GM, objectEnv, objectWorld, piece, player, record, SPECTATOR, zone } from './objects-testkit.ts';
import { fakeClock } from './testkit.ts';

const MIO = player('Мио'); // owns Рин, figurine t-rin
const KATYA = player('Катя'); // owns Кэй, figurine t-kei
const NOBODY = player('Никто'); // no character
const DOOR: Mech = { kind: 'door', hinge: [-0.5, 0], angle: 1.571 };
const STOPS = [{ id: 'a', label: 'Внизу', p: [1, 0, 1] as [number, number, number], ry: 0 }, { id: 'b', label: 'Наверху', p: [1, 2, 1] as [number, number, number], ry: 0 }];

const control = (who: ObjectControl['who'], ...may: ObjectRight[]): Traits => ({ control: { who, may } });

function setup(init: ObjectInit) {
  const clock = fakeClock();
  const w = objectWorld();
  const env = objectEnv(clock);
  const set = (op: ObjectOp, a = GM) => objectSet(w, a, op, env);
  const r = set({ kind: 'add', items: [init] });
  if (!r.ok) assert.fail(JSON.stringify(r));
  return { w, clock, set, id: r.data.ids[0] };
}
const code = (r: ReturnType<typeof objectSet>) => (r.ok ? 'ok' : r.code);

// [what, the object, the operation, who asks, the answer]
type Row = [string, ObjectInit, (id: string) => ObjectOp, typeof GM, string];
const ROWS: Row[] = [
  ['no control: nothing', crate('Ящик'), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }), MIO, 'forbidden'],
  ['no control: the GM may', crate('Ящик'), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }), GM, 'ok'],
  ['move: to a point', crate('Ящик', { traits: control('party', 'move') }), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }), MIO, 'ok'],
  ['move: put down at a point', crate('Ящик', { traits: control('party', 'move') }), (id) => ({ kind: 'place', id, at: [3, 0, 3] }), KATYA, 'ok'],
  ['move: a spectator never', crate('Ящик', { traits: control('party', 'move') }), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }), SPECTATOR, 'forbidden'],
  ['party: a player without a figurine', crate('Ящик', { traits: control('party', 'move') }), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }), NOBODY, 'forbidden'],
  ['move: no turning', crate('Ящик', { traits: control('party', 'move') }), (id) => ({ kind: 'move', id, to: { p: [1, 0, 1], ry: 1 } }), MIO, 'forbidden'],
  ['turn: in place', crate('Ящик', { traits: control('party', 'turn') }), (id) => ({ kind: 'move', id, to: { p: [1, 0, 1], ry: 1 } }), MIO, 'ok'],
  ['turn: no moving', crate('Ящик', { traits: control('party', 'turn') }), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 1 } }), MIO, 'forbidden'],
  ['move: not a zone', zone('Туман', { traits: control('party', 'move') }), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }), MIO, 'forbidden'],
  ['characters: the owner', crate('Тележка', { traits: control(['rin'], 'move') }), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }), MIO, 'ok'],
  ['characters: not the others', crate('Тележка', { traits: control(['rin'], 'move') }), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }), KATYA, 'forbidden'],
  ['operate: a door opens', crate('Дверь', { mech: DOOR, traits: control('party', 'operate') }), (id) => ({ kind: 'state', id, to: 'open' }), MIO, 'ok'],
  ['operate: a door is locked by the GM alone', crate('Дверь', { mech: DOOR, traits: control('party', 'operate') }), (id) => ({ kind: 'state', id, to: 'locked' }), MIO, 'forbidden'],
  ['operate: no right, no door', crate('Дверь', { mech: DOOR, traits: control('party', 'move') }), (id) => ({ kind: 'state', id, to: 'open' }), MIO, 'forbidden'],
  ['operate: to a stop', crate('Лифт', { stops: STOPS, traits: control('party', 'operate') }), (id) => ({ kind: 'move', id, stop: 'b' }), KATYA, 'ok'],
  ['operate: a stop is no move', crate('Лифт', { stops: STOPS, traits: control('party', 'move') }), (id) => ({ kind: 'move', id, stop: 'b' }), KATYA, 'forbidden'],
  ['carry: into the hand', crate('Нож', { traits: { ...control('party', 'carry'), portable: {} } }), (id) => ({ kind: 'give', id, to: 't-rin' }), MIO, 'ok'],
  ['carry: by his own figurine', crate('Нож', { traits: { ...control('party', 'carry'), portable: {} } }), (id) => ({ kind: 'carry', id, by: { kind: 'token', id: 't-rin' } }), MIO, 'ok'],
  ['carry: not by another\'s figurine', crate('Нож', { traits: { ...control('party', 'carry'), portable: {} } }), (id) => ({ kind: 'carry', id, by: { kind: 'token', id: 't-kei' } }), MIO, 'forbidden'],
  ['carry: thrown', crate('Нож', { traits: { ...control('party', 'carry'), portable: {} } }), (id) => ({ kind: 'throw', id, at: [3, 0, 3] }), MIO, 'ok'],
  ['carry: only a portable thing', crate('Шкаф', { traits: control('party', 'carry') }), (id) => ({ kind: 'give', id, to: 't-rin' }), MIO, 'forbidden'],
  ['carry: not into a hidden hand', crate('Нож', { traits: { ...control('party', 'carry'), portable: {} } }), (id) => ({ kind: 'give', id, to: 't-shade' }), MIO, 'not-found'],
  ['dismiss: the owner of the named character', crate('Щит', { traits: control(['kei'], 'dismiss') }), (id) => ({ kind: 'remove', ids: [id] }), KATYA, 'ok'],
  ['dismiss: nobody else', crate('Щит', { traits: control(['kei'], 'dismiss') }), (id) => ({ kind: 'remove', ids: [id] }), MIO, 'forbidden'],
  ['dismiss: no right, no removal', crate('Щит', { traits: control(['kei'], 'move', 'turn', 'operate', 'carry') }), (id) => ({ kind: 'remove', ids: [id] }), KATYA, 'forbidden'],
  ['hidden: it is not there', crate('Ящик', { hidden: true, traits: control('party', 'move') }), (id) => ({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }), MIO, 'not-found'],
  ['the GM\'s edits stay the GM\'s', crate('Ящик', { traits: control('party', 'move', 'turn', 'operate', 'carry', 'dismiss') }), (id) => ({ kind: 'patch', id, set: { name: 'Мой' } }), MIO, 'forbidden'],
  ['a player gives no rights', crate('Ящик', { traits: control('party', 'move') }), (id) => ({ kind: 'patch', id, set: { traits: { control: null } } }), MIO, 'forbidden'],
  ['the GM fills a stash', crate('Сундук'), (id) => ({ kind: 'patch', id, set: { traits: { container: { inside: 'монеты', shown: true } } } }), GM, 'ok'],
  ['the GM arms a trap on a zone', zone('Плита'), (id) => ({ kind: 'patch', id, set: { traits: { trap: { armed: true, note: 'Сл 13' } } } }), GM, 'ok'],
  ['no trap on a wall', piece('hall-wall-0', { body: { kind: 'piece', frame: [0, 0, 0] } }), (id) => ({ kind: 'patch', id, set: { traits: { trap: { armed: true, note: '' } } } }), GM, 'bad-input'],
  ['a player opens no stash', crate('Сундук', { traits: { ...control('party', 'move', 'turn', 'operate', 'carry', 'dismiss'), container: { inside: 'монеты' } } }), (id) => ({ kind: 'patch', id, set: { traits: { container: { inside: 'монеты', shown: true } } } }), MIO, 'forbidden'],
  ['a player disarms no trap', crate('Сундук', { traits: { ...control('party', 'move', 'turn', 'operate', 'carry', 'dismiss'), trap: { armed: true, note: '' } } }), (id) => ({ kind: 'patch', id, set: { traits: { trap: null } } }), MIO, 'forbidden'],
];

for (const [what, init, op, who, want] of ROWS) {
  test(`rights: ${what}`, () => {
    const { set, id } = setup(init);
    assert.equal(code(set(op(id), who)), want);
  });
}

test('a locked door does not open for a player, and he learns only that it does not give', () => {
  const { set, id } = setup(crate('Дверь', { mech: DOOR, traits: control('party', 'operate') }));
  assert.equal(code(set({ kind: 'state', id, to: 'locked' })), 'ok');
  const r = set({ kind: 'state', id, to: 'open' }, MIO);
  assert.equal(code(r), 'bad-input');
  assert.match(r.ok ? '' : r.msg ?? '', /заперт/);
});

test('«Игроки не трогают объекты» stops the granted rights until the GM turns it off', () => {
  const { w, set, id } = setup(crate('Ящик', { traits: control('party', 'move') }));
  assert.equal(code(set({ kind: 'handsOff', on: true }, MIO)), 'forbidden');
  assert.equal(code(set({ kind: 'handsOff', on: true })), 'ok');
  assert.equal(w.env.handsOff, true);
  assert.equal(code(set({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }, MIO)), 'forbidden');
  assert.equal(code(set({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } })), 'ok');
  assert.equal(code(set({ kind: 'handsOff', on: false })), 'ok');
  assert.equal(w.env.handsOff, undefined);
  assert.equal(code(set({ kind: 'move', id, to: { p: [4, 0, 4], ry: 0 } }, MIO)), 'ok');
});

test('a player\'s steps on one object within ten seconds join into one, named by the player; the GM undoes it at once', () => {
  const { w, clock, set, id } = setup(crate('Ящик', { traits: control('party', 'move') }));
  const steps = () => w.env.undo.length;
  const before = steps();
  assert.equal(code(set({ kind: 'move', id, to: { p: [2, 0, 2], ry: 0 } }, MIO)), 'ok');
  clock.advance(3000);
  assert.equal(code(set({ kind: 'move', id, to: { p: [3, 0, 3], ry: 0 } }, MIO)), 'ok');
  clock.advance(3000);
  assert.equal(code(set({ kind: 'move', id, to: { p: [4, 0, 4], ry: 0 } }, MIO)), 'ok');
  assert.equal(steps(), before + 1);
  assert.equal(w.env.undo.at(-1)?.label, 'Мио: перемещение «Ящик»');
  // another player's step is his own
  assert.equal(code(set({ kind: 'move', id, to: { p: [5, 0, 5], ry: 0 } }, KATYA)), 'ok');
  assert.equal(steps(), before + 2);
  clock.advance(11_000);
  assert.equal(code(set({ kind: 'move', id, to: { p: [6, 0, 6], ry: 0 } }, KATYA)), 'ok');
  assert.equal(steps(), before + 3);
  // two undos put the crate back where the GM left it
  for (let i = 0; i < 3; i++) assert.equal(code(set({ kind: 'undo', seq: w.env.seq })), 'ok');
  assert.deepEqual(w.object(id)?.p, [1, 0, 1]);
});

test('mayControlObject: the same rule for the server and a page', () => {
  const o = { hidden: false, gone: false, body: crate('x').body, traits: control(['rin'], 'move') };
  const world = (mine: string[], present: boolean, handsOff = false) => ({ mine: (c: string) => mine.includes(c), present: () => present, handsOff });
  assert.deepEqual(mayControlObject(GM, { ...o, hidden: true }, 'dismiss', world([], false, true)), { ok: true });
  assert.deepEqual(mayControlObject(MIO, o, 'move', world(['rin'], false)), { ok: true });
  assert.deepEqual(mayControlObject(MIO, o, 'turn', world(['rin'], false)), { ok: false, code: 'forbidden' });
  assert.deepEqual(mayControlObject(MIO, o, 'move', world(['kei'], true)), { ok: false, code: 'forbidden' });
  assert.deepEqual(mayControlObject(MIO, { ...o, hidden: true }, 'move', world(['rin'], true)), { ok: false, code: 'not-found' });
  assert.deepEqual(mayControlObject(MIO, o, 'move', world(['rin'], true, true)), { ok: false, code: 'forbidden' });
  const party = { ...o, traits: control('party', 'move') };
  assert.deepEqual(mayControlObject(MIO, party, 'move', world([], true)), { ok: true });
  assert.deepEqual(mayControlObject(MIO, party, 'move', world(['rin'], false)), { ok: false, code: 'forbidden' });
  // the old cases, migrated, are the same rule: a thing «Созидание» made is its maker's, the Core the party's
  const made = record('m', { body: o.body, made: { char: 'rin', cost: 1 } });
  assert.deepEqual(mayControlObject(MIO, made, 'dismiss', world(['rin'], true, true)), { ok: true });
  assert.deepEqual(mayControlObject(KATYA, made, 'carry', world(['kei'], true)), { ok: false, code: 'forbidden' });
  const core = record('core', { body: o.body, memo: { marks: 0, past: [] } });
  assert.deepEqual(mayControlObject(KATYA, core, 'carry', world(['kei'], true)), { ok: true });
  assert.deepEqual(mayControlObject(KATYA, core, 'dismiss', world(['kei'], true)), { ok: false, code: 'forbidden' });
});
