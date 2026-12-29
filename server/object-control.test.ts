// The rights of players over objects: one rule, `mayControlObject`, and a table of
// which operation asks which right. The GM may everything; a player what `traits.control` gives his characters or the
// party; the switch «Игроки не трогают объекты» stops the granted rights; a player's steps on one object join.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mech, ObjectControl, ObjectRight, Traits } from '../shared/model.ts';
import type { ObjectInit, ObjectOp } from '../shared/protocol.ts';
import { mayControlObject } from '../shared/permissions.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Delta } from '../shared/protocol.ts';
import type { Actor, ObjectPublic, SummonView } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { objectSet } from './object-ops.ts';
import { charPatch, tokenPatch } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { crate, GM, objectEnv, objectWorld, piece, player, record, SPECTATOR, zone } from './objects-testkit.ts';
import { fakeClock, makeToken } from './testkit.ts';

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

test('carry: what his own figurine holds he puts down and hands over without the right to move; nobody else does', () => {
  const { w, set, id } = setup(crate('Нож', { traits: { ...control('party', 'carry'), portable: {} } }));
  w.putToken({ ...w.token('t-kei')!, p: [0, 0, 2] });
  const down = (a: Actor) => code(set({ kind: 'place', id, at: [1, 0, 1] }, a));
  assert.equal(down(MIO), 'forbidden', 'it lies on the floor: moving it is a right of its own');
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'ok');
  assert.equal(down(KATYA), 'forbidden', 'it is in the hand of another');
  assert.equal(code(set({ kind: 'handsOff', on: true })), 'ok');
  assert.equal(down(MIO), 'forbidden', '«Игроки не трогают объекты»');
  assert.equal(code(set({ kind: 'handsOff', on: false })), 'ok');
  assert.equal(down(MIO), 'ok');
  assert.equal(w.object(id)?.carrier, undefined);
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'ok');
  assert.equal(code(set({ kind: 'give', id, to: 't-kei' }, MIO)), 'ok');
  assert.equal(down(MIO), 'forbidden', 'handed over');
  assert.equal(down(KATYA), 'ok');
});

test('carry alone reaches as far as an arm: the floor or a table by the figurine and a hand beside it; further it is thrown', () => {
  const { w, clock, set, id } = setup(crate('Нож', { traits: { ...control('party', 'carry'), portable: {} } }));
  const take = () => assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'ok');
  const place = (at: [number, number, number]) => set({ kind: 'place', id, at }, MIO);
  take();
  for (const at of [[300, 0, 0], [3.2, 0, 0], [2, 40, 0], [1, 2.5, 0], [1, -3, 0]] as Array<[number, number, number]>) {
    const r = place(at);
    assert.equal(code(r), 'bad-input', `${at}`);
    assert.match(r.ok ? '' : r.msg ?? '', /подойдите ближе или бросьте/);
  }
  assert.equal(w.object(id)?.carrier?.id, 't-rin', 'it stays in the hand');
  assert.equal(code(place([3, 0, 0])), 'ok');
  take();
  assert.equal(code(place([1, 0.9, 1])), 'ok', 'on a table');
  // into the hand of another: t-kei stands 4 m off
  take();
  const far = set({ kind: 'give', id, to: 't-kei' }, MIO);
  assert.equal(code(far), 'bad-input');
  assert.match(far.ok ? '' : far.msg ?? '', /подойдите ближе или бросьте/);
  assert.equal(code(set({ kind: 'throw', id, to: 't-kei' }, MIO)), 'ok');
  assert.equal(code(set({ kind: 'place', id, at: [1, 0, 1] })), 'ok');
  // a figurine he does not see answers as one that is not there, near or far
  take();
  for (const p of [[4, 0, 0], [1, 0, 0]] as Array<[number, number, number]>) {
    w.putToken({ ...w.token('t-shade')!, p });
    assert.deepEqual(set({ kind: 'give', id, to: 't-shade' }, MIO), set({ kind: 'give', id, to: 't-nobody' }, MIO));
    assert.equal(code(place([1, 0, 0])), 'ok', 'and stands in the way of nothing');
    take();
  }
  // not from one figurine of his own to another across the scene
  w.putToken(makeToken('t-rin-2', 'rin', { p: [50, 0, 0] }));
  assert.equal(code(set({ kind: 'give', id, to: 't-rin-2' }, MIO)), 'bad-input');
  assert.equal(code(set({ kind: 'carry', id, by: { kind: 'token', id: 't-rin-2' } }, MIO)), 'bad-input');
  // nor held far off and let go there
  for (const offset of [[15, 0, 0], [0, 30, 0]] as Array<[number, number, number]>) {
    assert.equal(code(set({ kind: 'carry', id, by: { kind: 'token', id: 't-rin' }, offset }, MIO)), 'bad-input', `${offset}`);
  }
  assert.equal(code(set({ kind: 'carry', id, by: null }, MIO)), 'ok', 'out of the hand where it is');
  assert.equal(code(set({ kind: 'place', id, at: [30, 0, 0] })), 'ok');
  clock.advance(1000);
  assert.equal(code(set({ kind: 'carry', id, by: { kind: 'token', id: 't-rin' } }, MIO)), 'bad-input', 'it would hang where it lies');
  assert.equal(code(set({ kind: 'place', id, at: [1, 0, 0] })), 'ok');
  clock.advance(1000);
  take();
  // nor from where it lies into the hand of another far away
  assert.equal(code(place([0, 0, 0])), 'ok');
  assert.equal(code(set({ kind: 'give', id, to: 't-kei' }, MIO)), 'bad-input');
});

test('a big figurine reaches further; who may move the thing puts it anywhere, and the GM', () => {
  const { w, set, id } = setup(crate('Нож', { traits: { ...control('party', 'carry'), portable: {} } }));
  const c = w.char('rin')!;
  w.putChar({ ...c, look: { ...c.look, scale: 3 } });
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'ok');
  assert.equal(code(set({ kind: 'place', id, at: [6, 0, 0] }, MIO)), 'bad-input');
  assert.equal(code(set({ kind: 'place', id, at: [4.5, 0, 0] }, MIO)), 'ok');
  assert.equal(code(set({ kind: 'place', id, at: [30, 0, 0] })), 'ok');
  assert.equal(code(set({ kind: 'patch', id, set: { traits: { ...control('party', 'carry', 'move'), portable: {} } } })), 'ok');
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'ok');
  assert.equal(code(set({ kind: 'place', id, at: [30, 0, 0] }, MIO)), 'ok');
  assert.equal(code(set({ kind: 'give', id, to: 't-kei' }, MIO)), 'ok');
});

const KNIFE = { traits: { ...control('party', 'carry'), portable: {} } } as const;
const FAR = /^До этой вещи не дотянуться: подойдите ближе$/;
type P3 = [number, number, number];

test('taking with carry alone: what an arm gets to, from the floor, a shelf or another hand; one answer for all the rest', () => {
  const { w, clock, set, id } = setup(crate('Нож', KNIFE));
  const asks: ObjectOp[] = [
    { kind: 'give', id, to: 't-rin' }, { kind: 'carry', id, by: { kind: 'token', id: 't-rin' } },
    // the page's word of where it sits changes nothing, nor does a throw into his own hand or past it
    { kind: 'carry', id, by: { kind: 'token', id: 't-rin' }, offset: [0.2, 1, 0.2] }, { kind: 'throw', id, to: 't-rin' }, { kind: 'throw', id, at: [1, 0, 0] },
  ];
  const lie = (p: P3) => {
    assert.equal(code(set({ kind: 'place', id, at: p })), 'ok');
    clock.advance(1000);
  };
  const want = set(asks[0], MIO);
  assert.ok(want.ok);
  const said: unknown[] = [];
  for (const p of [[3.2, 0, 0], [300, 0, 0], [0, 3, 0], [1, 2.6, 0], [1, -2.6, 0], [0, 40, 0]] as P3[]) {
    lie(p);
    for (const op of asks) said.push(set(op, MIO));
    assert.equal(w.object(id)?.carrier, undefined, `${p}`);
  }
  // in the hand of another
  assert.equal(code(set({ kind: 'give', id, to: 't-kei' })), 'ok');
  for (const p of [[0, 0, 4], [0, 0, 60], [1, 3, 0]] as P3[]) {
    w.putToken({ ...w.token('t-kei')!, p });
    for (const op of asks) said.push(set(op, MIO));
    assert.equal(w.object(id)?.carrier?.id, 't-kei', `${p}`);
  }
  for (const r of said) assert.deepEqual(r, said[0]);
  const first = said[0] as ReturnType<typeof set>;
  assert.ok(!first.ok && first.code === 'bad-input' && FAR.test(first.msg ?? ''), JSON.stringify(first));

  // near: beside, on a table, on a shelf a raised hand just gets to, at the foot of a step, on the other side of the cell
  for (const p of [[3, 0, 0], [1, 0.9, 0], [0.5, 2.3, 0.5], [1, -1.8, 0]] as P3[]) {
    for (const op of asks) {
      lie(p);
      assert.equal(code(set(op, MIO)), 'ok', `${p} ${op.kind}`);
    }
  }
  for (const p of [[0, 0, 3], [2, 0.9, 0], [1, -1.5, 1]] as P3[]) {
    w.putToken({ ...w.token('t-kei')!, p });
    for (const op of asks) {
      assert.equal(code(set({ kind: 'give', id, to: 't-kei' })), 'ok');
      assert.equal(code(set(op, MIO)), 'ok', `out of the hand at ${p} ${op.kind}`);
    }
  }
});

test('taking: a hidden thing and one in the hand of a hidden figurine answer as one that is not there, near and far', () => {
  const { w, set, id } = setup(crate('Нож', KNIFE));
  const none = (who: string): ObjectOp[] => [{ kind: 'give', id: who, to: 't-rin' }, { kind: 'carry', id: who, by: { kind: 'token', id: 't-rin' }, offset: [0, 1, 0] }, { kind: 'throw', id: who, to: 't-rin' }];
  const same = (what: string) => none(id).forEach((op, i) => assert.deepEqual(set(op, MIO), set(none('no-such-thing')[i], MIO), what));
  assert.equal(code(set({ kind: 'patch', id, set: { hidden: true } })), 'ok');
  same('hidden beside him');
  assert.equal(code(set({ kind: 'patch', id, set: { hidden: false } })), 'ok');
  for (const p of [[1, 0, 0], [40, 0, 0]] as P3[]) {
    w.putToken({ ...w.token('t-shade')!, p });
    assert.equal(code(set({ kind: 'give', id, to: 't-shade' })), 'ok');
    same(`in the hidden hand at ${p}`);
  }
});

test('taking: the figurine that takes is the one that counts; a big one reaches further; who may move the thing and the GM take it from anywhere', () => {
  const { w, clock, set, id } = setup(crate('Нож', { ...KNIFE, p: [20, 0, 0] }));
  w.putToken(makeToken('t-rin-2', 'rin', { p: [19, 0, 0] }));
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'bad-input', 'his other one is by it, this one is not');
  assert.equal(code(set({ kind: 'give', id, to: 't-rin-2' }, MIO)), 'ok');
  assert.equal(code(set({ kind: 'place', id, at: [4.5, 0, 0] })), 'ok');
  clock.advance(1000);
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'bad-input');
  const c = w.char('rin')!;
  w.putChar({ ...c, look: { ...c.look, scale: 3 } });
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'ok');
  w.putChar(c);
  // a big one holds it, and stands wider itself
  const kei = w.char('kei')!;
  w.putChar({ ...kei, look: { ...kei.look, scale: 3 } });
  assert.equal(code(set({ kind: 'give', id, to: 't-kei' })), 'ok');
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'ok');
  assert.equal(code(set({ kind: 'patch', id, set: { traits: { ...control('party', 'carry', 'move'), portable: {} } } })), 'ok');
  assert.equal(code(set({ kind: 'place', id, at: [300, 0, 0] })), 'ok');
  clock.advance(1000);
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'ok', 'the right to move it');
  assert.equal(code(set({ kind: 'patch', id, set: { traits: { ...control('party', 'carry'), portable: {} } } })), 'ok');
  assert.equal(code(set({ kind: 'place', id, at: [300, 0, 0] })), 'ok');
  clock.advance(1000);
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' })), 'ok', 'the GM');
});

test('taking counts where the thing is now: in its flight, and with what it stands on; so with the figurine that takes', () => {
  const { w, clock, set, id } = setup(crate('Нож', KNIFE));
  const take = () => set({ kind: 'give', id, to: 't-rin' }, MIO);
  assert.equal(code(set({ kind: 'throw', id, at: [40, 0, 1], ms: 2000 })), 'ok');
  clock.advance(1000 + LIMITS.castLeadMs);
  assert.equal(code(take()), 'bad-input', 'half way there');
  assert.equal(code(set({ kind: 'throw', id, at: [1, 0, 1], ms: 2000 })), 'ok');
  assert.equal(code(take()), 'bad-input', 'it is on its way to him, and is far');
  clock.advance(2000 + LIMITS.castLeadMs);
  assert.equal(code(take()), 'ok');

  // on a cart that rolls from him to the end of the hall, and back
  const cart = set({ kind: 'add', items: [crate('Тележка', { p: [1, 0, 1], walk: true })] });
  assert.ok(cart.ok);
  const by = cart.data.ids[0];
  assert.equal(code(set({ kind: 'place', id, at: [1, 1, 1] })), 'ok');
  assert.equal(code(set({ kind: 'carry', id, by: { kind: 'object', id: by } })), 'ok');
  assert.equal(code(set({ kind: 'move', id: by, to: { p: [31, 0, 1], ry: 0 }, ms: 10_000 })), 'ok');
  clock.advance(LIMITS.castLeadMs + 100);
  assert.equal(code(take()), 'ok', 'it has only started');
  assert.equal(code(set({ kind: 'undo', seq: w.env.seq })), 'ok');
  clock.advance(5000);
  assert.equal(code(take()), 'bad-input', 'half way');
  w.putToken({ ...w.token('t-rin')!, p: [30, 0, 0] });
  clock.advance(10_000);
  assert.equal(code(take()), 'ok', 'at the end, where he waits for it');
});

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

test('a thing names to a player only characters of his own, and a summoned figurine a caller he sees; what he may do comes and goes with them', () => {
  const clock = fakeClock();
  const w = objectWorld();
  const env = objectEnv(clock);
  /** A page: the traits of the thing and the summons it holds, played from its view and its deltas. */
  const page = (actor: Actor) => {
    const held = { traits: undefined as ObjectPublic['traits'], summon: undefined as SummonView | undefined, deltas: 0 };
    const take = (d: Pick<Delta, 'objects' | 'tokens'>) => {
      for (const o of d.objects ?? []) if (o.view === 'public') held.traits = o.traits;
      for (const t of d.tokens ?? []) if (t.id === 't-imp') held.summon = t.summon;
    };
    const emit = (event: string, d: Delta) => {
      if (event === 'delta') {
        held.deltas++;
        take(d);
      }
      return true;
    };
    const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
    const socket = { data, emit, volatile: { emit } } as unknown as TableSocket;
    return { held, socket, attach: () => { const v = fan.attach(socket, actor); take({ tokens: v.tokens, objects: v.env?.objects }); } };
  };
  const [mio, katya] = [page(MIO), page(KATYA)];
  const fan = createFanout(w, () => [mio.socket, katya.socket]);
  const run = (r: ReturnType<typeof objectSet> | ReturnType<typeof charPatch> | ReturnType<typeof tokenPatch>) => {
    assert.ok(r.ok, JSON.stringify(r));
    fan.sync(r.touched);
  };
  // the shade is hidden from both; it called the imp, and the thing is Рин's and its
  w.putToken(makeToken('t-imp', 'kei', { p: [1, 0, 4], summon: { by: 't-shade', since: 5 } }));
  const made = objectSet(w, GM, { kind: 'add', items: [crate('Ларец', { traits: { ...control(['shade', 'rin'], 'move'), 'jjk.made': { char: 'shade', cost: 1 } } })] }, env);
  assert.ok(made.ok);
  const [id] = made.data.ids;
  mio.attach();
  katya.attach();
  assert.deepEqual([mio.held.traits, katya.held.traits], [{ control: { who: ['rin'], may: ['move'] }, 'jjk.made': { cost: 1 } }, { 'jjk.made': { cost: 1 } }]);
  assert.deepEqual(katya.held.summon, { since: 5 });

  // the grant goes to another hidden character: nothing a player gets has changed
  run(objectSet(w, GM, { kind: 'patch', id, set: { traits: control(['imp', 'rin'], 'move') } }, env));
  assert.deepEqual([mio.held.deltas, katya.held.deltas], [0, 0]);
  // to Катя's as well; Рин becomes Катя's
  run(objectSet(w, GM, { kind: 'patch', id, set: { traits: control(['shade', 'rin', 'kei'], 'move') } }, env));
  assert.deepEqual(katya.held.traits?.control, { who: ['kei'], may: ['move'] });
  run(charPatch(w, GM, { id: 'rin', set: { owner: 'Катя' } }, env));
  assert.deepEqual([mio.held.traits?.control, katya.held.traits?.control?.who], [undefined, ['rin', 'kei']]);
  // the caller comes into sight and leaves it
  run(tokenPatch(w, GM, { id: 't-shade', hidden: false }, env));
  assert.deepEqual([mio.held.summon, katya.held.summon], [{ by: 't-shade', since: 5 }, { by: 't-shade', since: 5 }]);
  run(tokenPatch(w, GM, { id: 't-shade', hidden: true }, env));
  assert.deepEqual(mio.held.summon, { since: 5 });
  // the file has it all
  assert.deepEqual([w.object(id)!.traits.control!.who, w.object(id)!.traits['jjk.made']!.char, w.token('t-imp')!.summon!.by], [['shade', 'rin', 'kei'], 'shade', 't-shade']);
});

test('what the owner may do with a thing reaches his page when the GM changes the rights alone, and nobody else hears', () => {
  const clock = fakeClock();
  const w = objectWorld();
  const env = objectEnv(clock);
  const page = (actor: Actor) => {
    const p = { traits: undefined as ObjectPublic['traits'], deltas: 0, socket: undefined as unknown as TableSocket };
    const emit = (event: string, d: Delta) => {
      if (event === 'delta') p.deltas++;
      for (const o of d.objects ?? []) if (o.view === 'public') p.traits = o.traits;
      return true;
    };
    const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
    p.socket = { data, emit, volatile: { emit } } as unknown as TableSocket;
    return p;
  };
  const [mio, katya] = [page(MIO), page(KATYA)];
  const fan = createFanout(w, () => [mio.socket, katya.socket]);
  const made = objectSet(w, GM, { kind: 'add', items: [crate('Ларец', { traits: control(['rin'], 'move') })] }, env);
  assert.ok(made.ok);
  for (const p of [mio, katya]) fan.attach(p.socket, p.socket.data.actor);
  const r = objectSet(w, GM, { kind: 'patch', id: made.data.ids[0], set: { traits: control(['rin'], 'move', 'dismiss') } }, env);
  assert.ok(r.ok, JSON.stringify(r));
  fan.sync(r.touched);
  assert.deepEqual([mio.traits, mio.deltas], [{ control: { who: ['rin'], may: ['move', 'dismiss'] } }, 1]);
  assert.equal(katya.deltas, 0);
});

test('a piece of the scene whose place the server does not know yet is not in reach; once it knows, one beside is', () => {
  const w = objectWorld();
  const op: ObjectOp = { kind: 'give', id: 'lamp', to: 't-rin' };
  const env = objectEnv(fakeClock());
  const item = piece('lamp', { body: { kind: 'piece' }, traits: { portable: {}, ...control('party', 'carry') } });
  assert.ok(objectSet(w, GM, { kind: 'add', items: [item] }, env).ok);
  const blind = objectSet(w, MIO, op, env);
  assert.ok(!blind.ok && blind.msg === 'До этой вещи не дотянуться: подойдите ближе', JSON.stringify(blind));
  const framesAt = (x: number) => ({
    ...env, frames: () => ({ origin: [0, 0, 0] as [number, number, number], frames: new Map([['lamp', {
      key: 'lamp', origin: [x, 0, 0] as [number, number, number], min: [-0.2, 0, -0.2] as [number, number, number], max: [0.2, 0.4, 0.2] as [number, number, number],
    }]]) }),
  });
  assert.deepEqual(objectSet(w, MIO, op, framesAt(9)), blind, 'far');
  assert.equal(code(objectSet(w, MIO, op, framesAt(1))), 'ok');
});
