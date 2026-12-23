// Carrying on the server: the passengers of a platform's move, an object put in a figurine's hand or on another
// object, stepping off, undo of a move with its passengers, and what each viewer is told of a carrier.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { ObjectStop, Vec3 } from '../shared/model.ts';
import type { Delta, ObjectOp } from '../shared/protocol.ts';
import { handPoint } from '../shared/objects/carry.ts';
import type { SightFrame } from '../shared/sight/file.ts';
import type { FrameSource } from '../shared/sight/occluders.ts';
import { viewOf } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { objectSet } from './object-ops.ts';
import { crate, GM, objectEnv, objectWorld, piece, player, zone } from './objects-testkit.ts';
import { tokenMove, tokenPatch, tokenRemove } from './ops.ts';
import type { OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { fakeClock } from './testkit.ts';

const MIO = player('Мио');
const KATYA = player('Катя');
const STOPS: ObjectStop[] = [
  { id: 'north', label: 'Север', p: [0, 0, -4.877], ry: 0 },
  { id: 'middle', label: 'Середина', p: [0, 0, -2.438], ry: 0 },
  { id: 'south', label: 'Юг', p: [0, 0, 0], ry: 0 },
];
/** The platform as built: its pivot the middle of its top, a 3 × 3 m slab below it, its top 1 m above the floor. */
const FRAMES: SightFrame[] = [
  { key: 'platform', origin: [0, 1, 0], min: [-1.5, -0.2, -1.5], max: [1.5, 0, 1.5] },
  // a cart, which nobody stands on: its pivot the middle of its bottom
  { key: 'cart', origin: [6, 0, 0], min: [-1, 0, -0.6], max: [1, 1, 0.6] },
];
const SRC: FrameSource = { origin: [0, 0, 0], frames: new Map(FRAMES.map((f) => [f.key, f])) };

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);
const near = (a: readonly number[], b: readonly number[], eps = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) <= eps);

function setup(o: { frames?: boolean } = {}) {
  const clock = fakeClock();
  const e = { ...objectEnv(clock), frames: () => (o.frames === false ? null : SRC) };
  const w = objectWorld();
  const set = (op: ObjectOp, a: Actor = GM) => objectSet(w, a, op, e);
  const add = (...items: Parameters<typeof crate>[1][]) => ok(set({ kind: 'add', items: items as never })).ids;
  const obj = (id: string) => w.env.objects.find((x) => x.id === id)!;
  const tok = (id: string) => w.token(id)!;
  const put = (id: string, p: Vec3) => ok(tokenMove(w, GM, { id, p, ry: 0, final: true }, e));
  return { clock, e, w, set, add, obj, tok, put };
}

describe('passengers of a platform', () => {
  test('two figurines and a crate ride the platform to each stop with no correction needed; the one beside it stays', () => {
    const { clock, w, set, obj, tok, put } = setup();
    ok(set({ kind: 'add', items: [piece('platform', { name: 'Платформа', stops: STOPS, walk: true })] }));
    const [box] = ok(set({ kind: 'add', items: [crate('Ящик', { p: [1, 1, -1] })] })).ids;
    put('t-rin', [0.5, 1, 0.5]);
    put('t-kei', [-0.5, 1, -0.5]);
    put('t-shade', [3, 0, 0]);
    const rinOn = [0.5, 1, 0.5];
    const keiOn = [-0.5, 1, -0.5];
    for (const stop of ['north', 'middle', 'south', 'north']) {
      clock.advance(20_000);
      ok(set({ kind: 'move', id: 'platform', stop }));
      const end = STOPS.find((s) => s.id === stop)!.p;
      const shift = (p: number[]) => [p[0] + end[0], p[1] + end[1], p[2] + end[2]];
      assert.deepEqual(tok('t-rin').carrier, { kind: 'object', id: 'platform', offset: [0.5, 0, 0.5], ry: 0, ride: true }, `${stop}: Rin rides`);
      assert.ok(near(tok('t-rin').p, shift(rinOn)), `${stop}: Rin stands where the platform ends`);
      assert.ok(near(tok('t-kei').p, shift(keiOn)));
      assert.ok(near(obj(box).p, shift([1, 1, -1])));
      assert.equal(obj(box).carrier?.id, 'platform');
      assert.equal(tok('t-shade').carrier, undefined);
      assert.deepEqual(tok('t-shade').p, [3, 0, 0]);
    }
    assert.equal(w.env.undo.at(-1)?.label, '«Платформа»: Север');
  });

  test('undo of a move puts the passengers back on the platform where they stood; redo carries them again', () => {
    const { clock, w, set, obj, tok, put } = setup();
    ok(set({ kind: 'add', items: [piece('platform', { name: 'Платформа', stops: STOPS, walk: true })] }));
    const [box] = ok(set({ kind: 'add', items: [crate('Ящик', { p: [1, 1, -1] })] })).ids;
    put('t-rin', [0.5, 1, 0.5]);
    clock.advance(20_000);
    ok(set({ kind: 'move', id: 'platform', stop: 'north' }));
    clock.advance(20_000);
    // Rin stepped off on the far side: an ordinary move, which leaves the carrier
    const rev = w.rev('token', 't-rin', 'gm');
    put('t-rin', [5, 0, -5]);
    assert.equal(tok('t-rin').carrier, undefined);
    assert.ok(w.rev('token', 't-rin', 'gm') > rev, 'stepping off is a change of the token the pages are sent');
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.deepEqual(obj('platform').p, [0, 0, 0]);
    assert.deepEqual(tok('t-rin').p, [0.5, 1, 0.5], 'undo restores the passenger');
    assert.equal(tok('t-rin').carrier?.id, 'platform', 'on the platform, which plays the way back with it');
    assert.deepEqual(obj(box).p, [1, 1, -1]);
    ok(set({ kind: 'redo', seq: w.env.seq }));
    assert.deepEqual(obj(box).p, [1, 1, -5.877], 'the crate rides again');
    assert.deepEqual([tok('t-rin').p, tok('t-rin').carrier], [[5, 0, -5], undefined], 'Rin back where she stood before the undo');
  });

  test('without the sight geometry nothing boards: the platform moves alone', () => {
    const { clock, set, obj, tok, put } = setup({ frames: false });
    ok(set({ kind: 'add', items: [piece('platform', { name: 'Платформа', stops: STOPS, walk: true })] }));
    put('t-rin', [0.5, 1, 0.5]);
    clock.advance(20_000);
    ok(set({ kind: 'move', id: 'platform', stop: 'north' }));
    assert.deepEqual(obj('platform').p, STOPS[0].p);
    assert.equal(tok('t-rin').carrier, undefined);
  });
});

describe('the operation carry', () => {
  test('a figurine carries the Core and two other objects at their offsets; they follow its hand; a set down stays', () => {
    const { set, obj, tok, put, w } = setup();
    const [core, lamp, bag] = ok(set({ kind: 'add', items: [crate('Ядро'), crate('Фонарь', { p: [3, 0, 3] }), crate('Сумка', { p: [-3, 0, 2] })] })).ids;
    ok(set({ kind: 'carry', id: core, by: { kind: 'token', id: 't-rin' }, offset: [0, 0, 0] }));
    ok(set({ kind: 'carry', id: lamp, by: { kind: 'token', id: 't-rin' }, offset: [0.3, 0.2, 0] }));
    ok(set({ kind: 'carry', id: bag, by: { kind: 'token', id: 't-rin' }, offset: [-0.5, -0.4, 0], ry: 1.571 }));
    assert.equal(w.env.undo.at(-1)?.label, '«Сумка» в руке: Рин');
    const hand = (p: Vec3, ry: number) => handPoint({ p, ry }).o;
    assert.deepEqual(obj(core).p, hand(tok('t-rin').p, 0));
    // Rin walks and turns: each thing keeps its offset in the hand's frame
    ok(tokenMove(w, MIO, { id: 't-rin', p: [2, 0, 2], ry: Math.PI / 2, final: false }, objectEnvOf(w)));
    put('t-rin', [2, 0, 2]);
    const h = hand([2, 0, 2], 0);
    assert.ok(near(obj(core).p, h, 1e-3));
    assert.ok(near(obj(lamp).p, [h[0] + 0.3, h[1] + 0.2, h[2]], 1e-3));
    assert.ok(near(obj(bag).p, [h[0] - 0.5, h[1] - 0.4, h[2]], 1e-3));
    assert.equal(obj(bag).ry, 1.571);
    ok(set({ kind: 'carry', id: lamp, by: null }));
    assert.equal(obj(lamp).carrier, undefined);
    assert.equal(w.env.undo.at(-1)?.label, 'снятие «Фонарь»');
    put('t-rin', [6, 0, 6]);
    assert.ok(near(obj(lamp).p, [h[0] + 0.3, h[1] + 0.2, h[2]], 1e-3), 'what was set down stays');
    // undo of the hand-over puts the bag back where it stood
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(obj(lamp).carrier?.id, 't-rin');
  });

  test('a removed figurine sets down what it held where it stood; a hand-set pose takes a thing off its carrier', () => {
    const { set, obj, w, e } = setup();
    const [core, box] = ok(set({ kind: 'add', items: [crate('Ядро'), crate('Ящик', { p: [4, 0, 4] })] })).ids;
    ok(set({ kind: 'carry', id: core, by: { kind: 'token', id: 't-kei' } }));
    ok(set({ kind: 'carry', id: box, by: { kind: 'object', id: core }, offset: [0, 1, 0] }));
    assert.deepEqual(obj(box).p, [obj(core).p[0], obj(core).p[1] + 1, obj(core).p[2]]);
    const where = obj(core).p;
    ok(tokenRemove(w, GM, ['t-kei'], e));
    assert.equal(obj(core).carrier, undefined);
    assert.deepEqual(obj(core).p, where);
    assert.equal(obj(box).carrier?.id, core, 'the chain below stays');
    ok(set({ kind: 'patch', id: box, set: { p: [9, 0, 9] } }));
    assert.equal(obj(box).carrier, undefined);
  });

  test('refusals: players, a loop, a zone, a missing carrier, a destroyed one, a piece without the sight geometry', () => {
    const { set, add } = setup();
    void add;
    const s2 = setup({ frames: false });
    const [a, b] = ok(set({ kind: 'add', items: [crate('А'), crate('Б')] })).ids;
    const [z] = ok(set({ kind: 'add', items: [zone('Огонь')] })).ids;
    assert.equal(code(set({ kind: 'carry', id: a, by: { kind: 'token', id: 't-rin' } }, MIO)), 'forbidden');
    ok(set({ kind: 'carry', id: a, by: { kind: 'object', id: b } }));
    assert.equal(code(set({ kind: 'carry', id: b, by: { kind: 'object', id: a } })), 'bad-input', 'a loop');
    assert.equal(code(set({ kind: 'carry', id: a, by: { kind: 'object', id: a } })), 'bad-input', 'itself');
    assert.equal(code(set({ kind: 'carry', id: z, by: { kind: 'object', id: b } })), 'bad-input', 'a zone');
    assert.equal(code(set({ kind: 'carry', id: b, by: { kind: 'object', id: z } })), 'bad-input', 'on a zone');
    assert.equal(code(set({ kind: 'carry', id: b, by: { kind: 'token', id: 'nobody' } })), 'bad-input');
    assert.equal(code(set({ kind: 'carry', id: 'nothing', by: null })), 'not-found');
    ok(set({ kind: 'break', id: b, wreck: { colors: [], pieces: [] } }));
    assert.equal(a && set({ kind: 'carry', id: a, by: { kind: 'object', id: b } }).ok, false, 'a destroyed carrier carries nothing');
    ok(s2.set({ kind: 'add', items: [piece('platform', { walk: true })] }));
    const [c] = ok(s2.set({ kind: 'add', items: [crate('В')] })).ids;
    assert.equal(code(s2.set({ kind: 'carry', id: c, by: { kind: 'object', id: 'platform' } })), 'bad-input');
  });
});

describe('what each viewer is told of a carrier', () => {
  test('a player sees the carrier of a thing in a figurine\'s hand they see; not the hidden figurine that carries one', () => {
    const { set, w } = setup();
    const [core, coin] = ok(set({ kind: 'add', items: [crate('Ядро'), crate('Монета', { p: [4, 0, 1] })] })).ids;
    ok(set({ kind: 'carry', id: core, by: { kind: 'token', id: 't-rin' } }));
    ok(set({ kind: 'carry', id: coin, by: { kind: 'token', id: 't-shade' } }));
    const objects = viewOf(w, MIO).env?.objects ?? [];
    const of = (id: string) => objects.find((o) => o.id === id);
    const seen = of(core);
    assert.ok(seen && seen.view === 'public' && seen.carrier?.id === 't-rin');
    assert.equal(of(coin), undefined, 'the shade is hidden: what it holds is hidden with it');
    const gm = viewOf(w, GM).env?.objects.find((o) => o.id === coin);
    assert.ok(gm && gm.view === 'gm' && gm.carrier?.id === 't-shade');
    assert.equal(LIMITS.castLeadMs > 0, true);
  });
});

function objectEnvOf(_w: unknown) {
  return { ...objectEnv(fakeClock()), frames: () => SRC };
}

describe('children put on a carrier with carry stay with it', () => {
  const TO = { p: [5, 0, 0] as Vec3, ry: 0 };
  for (const frames of [true, false]) {
    test(`a coin at the side of a crate rides two moves of the crate, walkable or not; undo puts it back on the crate (${frames ? 'with' : 'without'} the sight geometry)`, () => {
      for (const walk of [false, true]) {
        const { clock, w, set, obj } = setup({ frames });
        const [box, coin] = ok(set({ kind: 'add', items: [crate('Ящик', { p: [0, 0, 0], walk }), crate('Монета', { p: [3, 0, 3] })] })).ids;
        ok(set({ kind: 'carry', id: coin, by: { kind: 'object', id: box }, offset: [0.8, 0.5, 0] }));
        assert.equal(obj(coin).carrier?.ride, undefined, 'a hand-made link is no ride');
        clock.advance(10_000);
        ok(set({ kind: 'move', id: box, to: TO }));
        assert.equal(obj(coin).carrier?.id, box, `walk ${walk}: still on the crate`);
        assert.deepEqual(obj(coin).p, [5.8, 0.5, 0]);
        clock.advance(10_000);
        ok(set({ kind: 'move', id: box, to: { p: [5, 0, 4], ry: 1.571 } }));
        assert.equal(obj(coin).carrier?.id, box);
        assert.ok(near(obj(coin).p, [5, 0.5, 3.2], 1e-3), 'turned with the crate about its origin');
        ok(set({ kind: 'undo', seq: w.env.seq }));
        assert.equal(obj(coin).carrier?.id, box);
        assert.deepEqual(obj(coin).p, [5.8, 0.5, 0], 'undo puts it back where the crate rests then');
      }
    });
  }

  test('a thing hung on a piece nobody stands on, and a lamp under a walkable platform, ride their moves', () => {
    const { clock, set, obj } = setup();
    ok(set({ kind: 'add', items: [piece('cart', { name: 'Тележка' }), piece('platform', { name: 'Платформа', walk: true, stops: STOPS })] }));
    const [bell, lamp] = ok(set({ kind: 'add', items: [crate('Колокол', { p: [9, 0, 9] }), crate('Фонарь', { p: [9, 0, 7] })] })).ids;
    ok(set({ kind: 'carry', id: bell, by: { kind: 'object', id: 'cart' }, offset: [0, 1.2, 0] }));
    ok(set({ kind: 'carry', id: lamp, by: { kind: 'object', id: 'platform' }, offset: [0, -1.5, 0] }));
    assert.deepEqual(obj(bell).p, [6, 1.2, 0]);
    assert.deepEqual(obj(lamp).p, [0, -0.5, 0]);
    clock.advance(10_000);
    ok(set({ kind: 'move', id: 'cart', to: { p: [0, 0, 3], ry: 0 } }));
    assert.equal(obj(bell).carrier?.id, 'cart');
    assert.deepEqual(obj(bell).p, [6, 1.2, 3]);
    ok(set({ kind: 'move', id: 'platform', stop: 'north' }));
    assert.equal(obj(lamp).carrier?.id, 'platform', 'the lamp does not stand on the top, and stays');
    assert.deepEqual(obj(lamp).p, [0, -0.5, -4.877]);
  });

  test('a rider that no longer stands on the top is set down at the next move', () => {
    const { clock, set, tok, put } = setup();
    ok(set({ kind: 'add', items: [piece('platform', { name: 'Платформа', walk: true, stops: STOPS })] }));
    put('t-rin', [0.5, 1, 0.5]);
    clock.advance(10_000);
    ok(set({ kind: 'move', id: 'platform', stop: 'north' }));
    assert.equal(tok('t-rin').carrier?.ride, true);
    clock.advance(10_000);
    ok(set({ kind: 'patch', id: 'platform', set: { walk: false } }));
    ok(set({ kind: 'move', id: 'platform', stop: 'south' }));
    assert.equal(tok('t-rin').carrier, undefined, 'the top does not walk: the rider is set down where it stood');
    assert.deepEqual(tok('t-rin').p, [0.5, 1, -4.377]);
  });

  test('the depth check counts the chain below the child too', () => {
    const { set, obj } = setup();
    const ids = ok(set({ kind: 'add', items: ['а', 'б', 'в', 'г', 'д'].map((n, i) => crate(n, { p: [i, 0, 0] })) })).ids;
    const [a, b, c, d, f] = ids;
    ok(set({ kind: 'carry', id: a, by: { kind: 'token', id: 't-rin' } }));
    ok(set({ kind: 'carry', id: b, by: { kind: 'object', id: a } }));
    ok(set({ kind: 'carry', id: c, by: { kind: 'object', id: b } }));
    ok(set({ kind: 'carry', id: f, by: { kind: 'object', id: d } }));
    // c hangs at depth 3; d with f below would put f at depth 5
    assert.equal(code(set({ kind: 'carry', id: d, by: { kind: 'object', id: c } })), 'bad-input');
    assert.equal(obj(d).carrier, undefined);
  });
});

describe('undo of a break or a removal puts the children back', () => {
  test('break and remove a carrier: its children are set down; undo puts them back on it', () => {
    const { set, obj, w } = setup();
    const [box, coin] = ok(set({ kind: 'add', items: [crate('Ящик', { p: [0, 0, 0] }), crate('Монета')] })).ids;
    ok(set({ kind: 'carry', id: coin, by: { kind: 'object', id: box }, offset: [0, 1, 0] }));
    ok(set({ kind: 'break', id: box, wreck: { colors: [], pieces: [] } }));
    assert.equal(obj(coin).carrier, undefined);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(obj(coin).carrier?.id, box, 'undo of the break');
    ok(set({ kind: 'remove', ids: [box] }));
    assert.equal(obj(coin).carrier, undefined);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(obj(coin).carrier?.id, box, 'undo of the removal');
  });

  test('a figurine riding a platform that breaks is set down; undo puts it back on the platform', () => {
    const { clock, set, tok, put, w } = setup();
    ok(set({ kind: 'add', items: [piece('platform', { name: 'Платформа', walk: true, stops: STOPS })] }));
    put('t-rin', [0.5, 1, 0.5]);
    clock.advance(10_000);
    ok(set({ kind: 'move', id: 'platform', stop: 'north' }));
    ok(set({ kind: 'break', id: 'platform', wreck: { colors: [], pieces: [] } }));
    assert.equal(tok('t-rin').carrier, undefined);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(tok('t-rin').carrier?.id, 'platform');
  });
});

describe('what a hidden carrier holds is hidden with it (fake sockets: GM, Mio, Katya)', () => {
  test('a coin in the hidden shade\'s hand: its moves reach no player; shown with the shade, hidden again with it', () => {
    const { set, w, e } = setup();
    const fan = createFanout(w, () => screens.map((s) => s.socket));
    const screens = [probe(GM), probe(MIO), probe(KATYA)];
    const views = screens.map((s) => fan.attach(s.socket, s.socket.data.actor));
    const [coin] = ok(set({ kind: 'add', items: [crate('Монета', { p: [4, 0, 1] })] })).ids;
    const r = set({ kind: 'carry', id: coin, by: { kind: 'token', id: 't-shade' } });
    ok(r);
    if (r.ok) fan.sync(r.touched);
    for (const v of views.slice(1)) assert.equal(v.env?.objects.some((o) => o.id === coin) ?? false, false);
    const objectsSent = (s: (typeof screens)[number]) => s.got.filter((x) => x.event === 'delta').flatMap((x) => ((x.args[0] as Delta).objects ?? []).filter((o) => o.id === coin));
    for (const s of screens.slice(1)) assert.deepEqual(objectsSent(s), [], 'nothing of the coin while the shade holds it hidden');
    const moved = tokenMove(w, GM, { id: 't-shade', p: [10, 0, -7], ry: 0, final: true }, e);
    ok(moved);
    if (moved.ok) fan.sync(moved.touched);
    assert.ok(objectsSent(screens[0]).length > 0, 'the GM sees the coin go');
    for (const s of screens.slice(1)) assert.deepEqual(objectsSent(s), [], 'the players do not');
    // the shade is shown: the coin appears with it, its carrier said
    const shown = tokenPatch(w, GM, { id: 't-shade', hidden: false }, e);
    ok(shown);
    if (shown.ok) fan.sync(shown.touched);
    for (const s of screens.slice(1)) {
      const got = objectsSent(s).at(-1);
      assert.ok(got && got.view === 'public' && got.carrier?.id === 't-shade', 'appears with its carrier');
    }
    const hid = tokenPatch(w, GM, { id: 't-shade', hidden: true }, e);
    ok(hid);
    if (hid.ok) fan.sync(hid.touched);
    for (const s of screens.slice(1)) {
      const gone = s.got.filter((x) => x.event === 'delta').some((x) => ((x.args[0] as Delta).gone?.objects ?? []).includes(coin));
      assert.ok(gone, 'goes with it');
    }
  });

  test('a crate riding a hidden platform: the move of the platform does not show the crate going', () => {
    const { clock, set, w } = setup();
    const fan = createFanout(w, () => screens.map((s) => s.socket));
    const screens = [probe(GM), probe(MIO)];
    ok(set({ kind: 'add', items: [piece('platform', { name: 'Платформа', walk: true, stops: STOPS, hidden: true })] }));
    const [box] = ok(set({ kind: 'add', items: [crate('Ящик', { p: [1, 1, -1] })] })).ids;
    for (const s of screens) fan.attach(s.socket, s.socket.data.actor);
    clock.advance(10_000);
    const r = set({ kind: 'move', id: 'platform', stop: 'north' });
    ok(r);
    if (r.ok) fan.sync(r.touched);
    const mio = screens[1].got.filter((x) => x.event === 'delta').map((x) => x.args[0] as Delta);
    assert.ok(mio.every((d) => !(d.objects ?? []).some((o) => o.id === box && o.view !== 'absent')), 'no new pose of the crate');
    assert.ok(mio.some((d) => (d.gone?.objects ?? []).includes(box)), 'it is hidden with its carrier');
  });
});

describe('a place the server changes reaches the screens as a move', () => {
  test('riders of a platform: every ride, not only the first, sends each player the riders\' new place', () => {
    const { clock, set, w, put } = setup();
    const fan = createFanout(w, () => screens.map((s) => s.socket));
    const screens = [probe(GM), probe(MIO)];
    ok(set({ kind: 'add', items: [piece('platform', { name: 'Платформа', walk: true, stops: STOPS })] }));
    put('t-kei', [0.5, 1, 0.5]);
    for (const s of screens) fan.attach(s.socket, s.socket.data.actor);
    const placeOf = (s: (typeof screens)[number]) => {
      let p: number[] | undefined;
      for (const x of s.got) {
        if (x.event === 'token:move' && (x.args[0] as { id: string }).id === 't-kei') p = (x.args[0] as { p: number[] }).p;
        if (x.event === 'delta') for (const t of (x.args[0] as Delta).tokens ?? []) if (t.id === 't-kei') p = t.p;
      }
      return p;
    };
    for (const stop of ['north', 'middle', 'south']) {
      clock.advance(10_000);
      const r = set({ kind: 'move', id: 'platform', stop });
      ok(r);
      if (r.ok) fan.sync(r.touched);
      const end = STOPS.find((x) => x.id === stop)!.p;
      for (const s of screens) assert.ok(near(placeOf(s) ?? [], [0.5, 1, 0.5 + end[2]]), `${stop}: ${s.socket.data.actor.role} holds the end`);
    }
  });
});

/** A socket that records what it is sent, as the wire would carry it. */
function probe(actor: Actor) {
  const got: Array<{ event: string; args: unknown[] }> = [];
  const record = (event: string, ...args: unknown[]) => {
    got.push({ event, args: JSON.parse(JSON.stringify(args)) as unknown[] });
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { got, socket: { data, emit: record, volatile: { emit: record } } as unknown as TableSocket };
}
