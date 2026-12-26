// A thing in hand on the server: the GM gives it to a figurine, puts it on the ground and throws it along an arc to a
// point or into a hand; each is journaled and undone. Three screens (GM, Mio, Katya) hold the same flight; a throw out
// of a hidden figurine's hand shows the players the end alone; what a hidden carrier holds stays hidden with it.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ObjectStop, Vec3 } from '../shared/model.ts';
import type { Delta, ObjectOp } from '../shared/protocol.ts';
import { handPoint } from '../shared/objects/carry.ts';
import { poseAt } from '../shared/objects/motion.ts';
import { placeOnPath } from '../shared/path.ts';
import { flightMetres } from '../shared/objects/throw.ts';
import type { SightFrame } from '../shared/sight/file.ts';
import type { FrameSource } from '../shared/sight/occluders.ts';
import { createReaders } from '../shared/validate.ts';
import { PERMISSIVE_HOOKS } from '../shared/hooks.ts';
import type { Actor, ObjectView } from '../shared/view.ts';
import { viewOf } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { objectSet } from './object-ops.ts';
import { applyDelta, crate, GM, heldFrom, objectEnv, objectWorld, piece, player, zone } from './objects-testkit.ts';
import type { HeldEnv } from './objects-testkit.ts';
import { emptyTouched as blankTouched, tokenMove, tokenPatch, tokenRemove } from './ops.ts';
import type { OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { fakeClock } from './testkit.ts';
import { LIMITS } from '../shared/limits.ts';

const MIO = player('Мио');
const KATYA = player('Катя');
const STOPS: ObjectStop[] = [
  { id: 'north', label: 'Север', p: [0, 0, -4.877], ry: 0 },
  { id: 'south', label: 'Юг', p: [0, 0, 0], ry: 0 },
];
const FRAMES: SightFrame[] = [{ key: 'platform', origin: [0, 1, 0], min: [-1.5, -0.2, -1.5], max: [1.5, 0, 1.5] }];
const SRC: FrameSource = { origin: [0, 0, 0], frames: new Map(FRAMES.map((f) => [f.key, f])) };
/** The Core: a ball of radius 0.15 m whose bottom is its `p`. */
const core = (o: Parameters<typeof crate>[1] = {}) => crate('Ядро', {
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'ball', r: 0.15, at: [0, 0.15, 0], color: '#66ccff' }] } },
  p: [2, 0, 2],
  ...o,
});

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);
const near = (a: readonly number[], b: readonly number[], eps = 1e-3) => a.every((x, i) => Math.abs(x - b[i]) <= eps);

/** A socket that records what it is sent, as the wire would carry it. */
function probe(actor: Actor) {
  const got: Array<{ event: string; args: unknown[] }> = [];
  const record = (event: string, ...args: unknown[]) => {
    got.push({ event, args: JSON.parse(JSON.stringify(args)) as unknown[] });
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { actor, got, socket: { data, emit: record, volatile: { emit: record } } as unknown as TableSocket };
}

/** The world, three screens attached to the fanout, and requests whose touches reach them. */
function table(o: { frames?: boolean } = {}) {
  const clock = fakeClock();
  const e = { ...objectEnv(clock), frames: () => (o.frames === false ? null : SRC) };
  const w = objectWorld({ clock: clock.now });
  const screens = [probe(GM), probe(MIO), probe(KATYA)];
  const fan = createFanout(w, () => screens.map((s) => s.socket));
  const held: HeldEnv[] = screens.map((s) => heldFrom({ table: fan.attach(s.socket, s.actor) }));
  const read = new Array<number>(screens.length).fill(0);
  /** Every delta a screen got since the last look, applied to what it holds. */
  const catchUp = () => {
    screens.forEach((s, k) => {
      const deltas = s.got.slice(read[k]).filter((x) => x.event === 'delta').map((x) => x.args[0] as Delta);
      read[k] = s.got.length;
      for (const d of deltas) held[k] = applyDelta(held[k], d);
    });
  };
  const send = <T>(r: OpResult<T>) => {
    if (r.ok) fan.sync(r.touched);
    catchUp();
    return r;
  };
  const set = (op: ObjectOp, a: Actor = GM) => send(objectSet(w, a, op, e));
  const obj = (id: string) => w.env.objects.find((x) => x.id === id)!;
  const tok = (id: string) => w.token(id)!;
  const seen = (k: number, id: string): ObjectView | undefined => held[k].objects.find((x) => x.id === id);
  return { clock, e, w, screens, fan, held, set, send, obj, tok, seen };
}

describe('give, place and throw', () => {
  test('the GM gives the Core to Rin: its middle at her hand; a player may not; undo takes it back out of the hand', () => {
    const { w, set, obj } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, MIO)), 'forbidden');
    ok(set({ kind: 'give', id, to: 't-rin' }));
    assert.deepEqual(obj(id).carrier, { kind: 'token', id: 't-rin', offset: [0, -0.15, 0], ry: 0 });
    const hand = handPoint({ p: [0, 0, 0], ry: 0 }).o;
    assert.ok(near(obj(id).p, [hand[0], hand[1] - 0.15, hand[2]]));
    assert.equal(w.env.undo.at(-1)?.label, '«Ядро» в руке: Рин');
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(obj(id).carrier, undefined);
    assert.deepEqual(obj(id).p, [2, 0, 2]);
  });

  test('the GM puts it on the ground at a point: it leaves the hand in a short move; undo plays it back into the hand', () => {
    const { clock, w, set, obj } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-rin' }));
    const inHand = obj(id).p;
    clock.advance(1_000);
    ok(set({ kind: 'place', id, at: [1, 0, -1] }));
    assert.equal(obj(id).carrier, undefined);
    assert.deepEqual(obj(id).p, [1, 0, -1]);
    assert.equal(obj(id).motion?.t0, clock.now() + LIMITS.castLeadMs, 'stamped by the server with the lead of every move');
    assert.equal(w.env.undo.at(-1)?.label, '«Ядро» на земле');
    clock.advance(5_000);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(obj(id).carrier?.id, 't-rin');
    assert.deepEqual(obj(id).p, inHand);
    assert.deepEqual(obj(id).motion?.from.p, [1, 0, -1], 'plays the way back from the ground');
  });

  test('a throw to a point: an arc with the distance in the journal; undo plays the arc back into the hand; redo throws again', () => {
    const { clock, w, set, obj } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-rin' }));
    clock.advance(1_000);
    ok(set({ kind: 'throw', id, at: [0, 0, 6] }));
    const m = obj(id).motion;
    assert.ok(m && m.curve === 'arc' && (m.apex ?? 0) > 0);
    assert.deepEqual(obj(id).p, [0, 0, 6]);
    assert.equal(obj(id).carrier, undefined);
    const metres = flightMetres(m);
    assert.match(w.env.undo.at(-1)?.label ?? '', /^бросок «Ядро»: \d+(,\d)? м \(\d+ фт\)$/);
    assert.ok((w.env.undo.at(-1)?.label ?? '').includes(metres.toFixed(1).replace('.', ',')));
    clock.advance(5_000);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(obj(id).carrier?.id, 't-rin');
    assert.equal(obj(id).motion?.curve, 'arc', 'the way back is the arc');
    clock.advance(5_000);
    ok(set({ kind: 'redo', seq: w.env.seq }));
    assert.deepEqual(obj(id).p, [0, 0, 6]);
    assert.equal(obj(id).carrier, undefined);
  });

  test('a throw into Kei\'s hand: it flies, then rides with her; undo returns it to Rin\'s hand', () => {
    const { clock, w, set, obj, tok, e } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-rin' }));
    clock.advance(1_000);
    ok(set({ kind: 'throw', id, to: 't-kei', ms: 900, apex: 1.5 }));
    const m = obj(id).motion!;
    assert.deepEqual([m.dur, m.apex], [900, 1.5]);
    assert.equal(obj(id).carrier?.id, 't-kei');
    assert.match(w.env.undo.at(-1)?.label ?? '', /^бросок «Ядро» к Кэй: /);
    clock.advance(2_000);
    ok(tokenMove(w, GM, { id: 't-kei', p: [3, 0, 4], ry: 0, final: true }, e));
    const hand = handPoint({ p: tok('t-kei').p, ry: 0 }).o;
    assert.ok(near(obj(id).p, [hand[0], hand[1] - 0.15, hand[2]]), 'rides her hand after the flight');
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(obj(id).carrier?.id, 't-rin');
  });

  test('refusals: a zone, a destroyed thing, a missing figurine, a piece without the sight geometry, a figurine riding it', () => {
    const { set } = table();
    const [id, box] = ok(set({ kind: 'add', items: [core(), crate('Ящик', { p: [5, 0, 5] })] })).ids;
    const [z] = ok(set({ kind: 'add', items: [zone('Огонь')] })).ids;
    assert.equal(code(set({ kind: 'throw', id: z, at: [0, 0, 0] })), 'bad-input');
    assert.equal(code(set({ kind: 'give', id: z, to: 't-rin' })), 'bad-input');
    assert.equal(code(set({ kind: 'give', id, to: 'nobody' })), 'bad-input');
    assert.equal(code(set({ kind: 'throw', id, to: 'nobody' })), 'bad-input');
    assert.equal(code(set({ kind: 'place', id: 'nothing', at: [0, 0, 0] })), 'not-found');
    ok(set({ kind: 'break', id: box, wreck: { colors: [], pieces: [] } }));
    assert.equal(code(set({ kind: 'throw', id: box, at: [0, 0, 0] })), 'bad-input');
    const bare = table({ frames: false });
    ok(bare.set({ kind: 'add', items: [piece('platform', { walk: true })] }));
    assert.equal(code(bare.set({ kind: 'throw', id: 'platform', at: [3, 0, 3] })), 'bad-input');
    // a figurine riding the platform cannot be its carrier
    const { clock, set: set2, e, w } = table();
    ok(set2({ kind: 'add', items: [piece('platform', { walk: true, stops: STOPS })] }));
    ok(tokenMove(w, GM, { id: 't-rin', p: [0.5, 1, 0.5], ry: 0, final: true }, e));
    clock.advance(1_000);
    ok(set2({ kind: 'move', id: 'platform', stop: 'north' }));
    assert.equal(code(set2({ kind: 'give', id: 'platform', to: 't-rin' })), 'bad-input');
  });

  test('the request: exactly one of at and to for a throw', () => {
    const read = createReaders(PERMISSIVE_HOOKS)['object:set'];
    assert.equal(read({ op: { kind: 'throw', id: 'a' } }).ok, false);
    assert.equal(read({ op: { kind: 'throw', id: 'a', at: [0, 0, 0], to: 't' } }).ok, false);
    assert.equal(read({ op: { kind: 'throw', id: 'a', to: 't', apex: 2 } }).ok, true);
    assert.equal(read({ op: { kind: 'place', id: 'a', at: [0, 0, 0] } }).ok, true);
    assert.equal(read({ op: { kind: 'give', id: 'a', to: 't' } }).ok, true);
  });
});

describe('three screens (fake sockets: GM, Mio, Katya)', () => {
  test('hand-over, placing and a throw: every screen holds the same pose at the same server moment; undo returns each step', () => {
    const { clock, w, set, seen } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    const same = (what: string) => {
      const views = [0, 1, 2].map((k) => seen(k, id));
      for (const v of views) assert.ok(v && v.view !== 'absent', `${what}: every screen holds it`);
      const pub = views as Array<Exclude<ObjectView, { view: 'absent' }>>;
      for (const v of pub) assert.deepEqual(v.carrier, pub[0].carrier, `${what}: the same carrier`);
      const m = pub[0].motion;
      const times = m ? [m.t0 - 10, m.t0, m.t0 + m.dur / 3, m.t0 + m.dur / 2, m.t0 + m.dur, m.t0 + m.dur + 10] : [clock.now()];
      for (const t of times) {
        const poses = pub.map((v) => poseAt(v, t));
        for (const p of poses) assert.ok(near(p.p, poses[0].p, 1e-9) && Math.abs(p.ry - poses[0].ry) < 1e-9, `${what}: the same pose at ${t}`);
      }
    };
    ok(set({ kind: 'give', id, to: 't-rin' }));
    same('in Rin\'s hand');
    clock.advance(1_000);
    ok(set({ kind: 'place', id, at: [1, 0, -1] }));
    same('put on the ground');
    clock.advance(1_000);
    ok(set({ kind: 'throw', id, at: [-2, 0, 5] }));
    same('thrown to a point');
    clock.advance(3_000);
    ok(set({ kind: 'throw', id, to: 't-kei' }));
    same('thrown to Kei');
    for (const step of ['the throw to Kei', 'the throw to a point', 'the placing']) {
      clock.advance(5_000);
      ok(set({ kind: 'undo', seq: w.env.seq }));
      same(`undo of ${step}`);
    }
    for (let k = 0; k < 3; k++) {
      const v = seen(k, id);
      assert.ok(v && v.view !== 'absent' && v.carrier?.id === 't-rin', 'back in Rin\'s hand on every screen');
    }
  });

  test('a throw out of the hidden shade\'s hand: the players get nothing until it lands, then the Core where it lies, without the way', () => {
    const { clock, set, seen, send, w } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-shade' }));
    for (const k of [1, 2]) assert.equal(seen(k, id), undefined, 'hidden with the shade');
    clock.advance(1_000);
    ok(set({ kind: 'throw', id, at: [0, 0, 6], ms: 5_000 }));
    const gm = seen(0, id);
    assert.ok(gm && gm.view === 'gm' && gm.motion?.left?.id === 't-shade', 'the GM sees the whole flight and whose hand it left');
    for (const k of [1, 2]) assert.equal(seen(k, id), undefined, 'not at the landing point before it lands');
    assert.equal(viewOf(w, MIO).env?.objects.some((o) => o.id === id) ?? false, false, 'nor in a snapshot taken mid-flight');
    clock.advance(LIMITS.castLeadMs + 5_000);
    // the session's delivery timer of the flight resyncs the thing at its landing
    send({ ok: true, data: {}, touched: { ...blankTouched(), objects: new Set([id]) } });
    for (const k of [1, 2]) {
      const v = seen(k, id);
      assert.ok(v && v.view === 'public', 'landed: the players get the Core');
      assert.deepEqual(v.p, [0, 0, 6]);
      assert.equal(v.motion, undefined, 'without the arc, whose start would tell where the shade stood');
      assert.equal(v.carrier, undefined);
    }
  });

  test('after the hidden thrower is removed or revealed, a new snapshot gives players the Core at rest, never the start of its flight', () => {
    for (const how of ['remove', 'reveal'] as const) {
      const { clock, set, send, w, e } = table();
      const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
      ok(set({ kind: 'give', id, to: 't-shade' }));
      clock.advance(1_000);
      ok(set({ kind: 'throw', id, at: [0, 0, 6] }));
      clock.advance(10_000);
      if (how === 'remove') send(tokenRemove(w, GM, ['t-shade'], e));
      else send(tokenPatch(w, GM, { id: 't-shade', hidden: false }, e));
      for (const a of [MIO, KATYA]) {
        const v = viewOf(w, a).env?.objects.find((o) => o.id === id);
        assert.ok(v && v.view === 'public', `${how}: the Core is there`);
        assert.equal(v.motion, undefined, `${how}: no way out of the hand it left`);
      }
    }
  });

  test('a placing out of the hidden shade\'s hand is held back the same way, and comes without its way', () => {
    const { clock, set, seen, send } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-shade' }));
    clock.advance(1_000);
    ok(set({ kind: 'place', id, at: [6, 0, 1], ms: 2_000 }));
    for (const k of [1, 2]) assert.equal(seen(k, id), undefined);
    clock.advance(LIMITS.castLeadMs + 2_000);
    send({ ok: true, data: {}, touched: { ...blankTouched(), objects: new Set([id]) } });
    for (const k of [1, 2]) {
      const v = seen(k, id);
      assert.ok(v && v.view === 'public' && v.motion === undefined);
      assert.deepEqual(v.p, [6, 0, 1]);
    }
  });

  test('undo with a hidden carrier: the way back out of the shade\'s hand into Rin\'s reaches players only when it arrives', () => {
    const { clock, set, seen, send, w } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-rin' }));
    clock.advance(1_000);
    ok(set({ kind: 'throw', id, to: 't-shade', ms: 1_000 }));
    for (const k of [1, 2]) assert.equal(seen(k, id), undefined, 'gone with the hidden hand it flies to');
    clock.advance(5_000);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    const back = w.env.objects.find((o) => o.id === id)!;
    assert.equal(back.motion?.left?.id, 't-shade');
    for (const k of [1, 2]) assert.equal(seen(k, id), undefined, 'not before it is back in Rin\'s hand');
    clock.advance(LIMITS.castLeadMs + back.motion!.dur);
    send({ ok: true, data: {}, touched: { ...blankTouched(), objects: new Set([id]) } });
    for (const k of [1, 2]) {
      const v = seen(k, id);
      assert.ok(v && v.view === 'public' && v.carrier?.id === 't-rin' && v.motion === undefined, 'in Rin\'s hand, without the way');
    }
    // and a redo hides it again with the shade
    ok(set({ kind: 'redo', seq: w.env.seq }));
    for (const k of [1, 2]) assert.equal(seen(k, id), undefined);
  });

  test('a throw from Rin\'s hand: the players get the arc, without the hand it left; a throw into the hidden shade\'s hand hides it at once', () => {
    const { clock, set, seen } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-rin' }));
    clock.advance(1_000);
    ok(set({ kind: 'throw', id, at: [0, 0, 6] }));
    for (const k of [1, 2]) {
      const v = seen(k, id);
      assert.ok(v && v.view === 'public' && v.motion?.curve === 'arc');
      assert.equal(v.motion.left, undefined, 'whose hand it left is the GM\'s');
    }
    clock.advance(3_000);
    ok(set({ kind: 'throw', id, to: 't-shade' }));
    for (const k of [1, 2]) assert.equal(seen(k, id), undefined, 'gone with the hidden hand it flies to');
    assert.ok(seen(0, id));
  });

  test('a hidden figurine holding the Core is shown: the Core appears in its hand; a placing out of it shows the way', () => {
    const { clock, set, send, w, e, seen } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-shade' }));
    send(tokenPatch(w, GM, { id: 't-shade', hidden: false }, e));
    for (const k of [1, 2]) assert.equal(seen(k, id)?.view === 'public' && (seen(k, id) as { carrier?: { id: string } }).carrier?.id, 't-shade');
    clock.advance(1_000);
    ok(set({ kind: 'place', id, at: [5, 0, 1] }));
    for (const k of [1, 2]) {
      const v = seen(k, id);
      assert.ok(v && v.view === 'public' && v.motion !== undefined, 'the shade is seen now: so is the way out of its hand');
    }
  });
});

describe('carrying and a hidden platform (closing two notes of I3)', () => {
  test('a figurine riding a hidden platform: its owner keeps it, without the carrier; the other player loses it; stepping off brings it back', () => {
    const { clock, set, send, w, e, screens, held } = table();
    ok(set({ kind: 'add', items: [piece('platform', { name: 'Платформа', walk: true, stops: STOPS, hidden: true })] }));
    send(tokenMove(w, GM, { id: 't-rin', p: [0.5, 1, 0.5], ry: 0, final: true }, e));
    clock.advance(1_000);
    ok(set({ kind: 'move', id: 'platform', stop: 'north' }));
    assert.equal(w.token('t-rin')?.carrier?.id, 'platform');
    const rin = (a: Actor) => viewOf(w, a).tokens.find((t) => t.id === 't-rin');
    const own = rin(MIO);
    assert.ok(own, 'Mio keeps her own figurine');
    assert.equal(own.carrier, undefined, 'without the hidden platform');
    assert.equal(rin(KATYA), undefined, 'Katya does not see it ride the hidden platform');
    clock.advance(10_000);
    send(tokenMove(w, GM, { id: 't-rin', p: [3, 0, -4], ry: 0, final: true }, e));
    assert.ok(rin(KATYA), 'stepped off, it is seen again');
    void screens;
    void held;
  });

  test('a thing held by the owner\'s own figurine on a hidden platform: the owner sees it in the hand', () => {
    const { clock, set, w, e, send } = table();
    ok(set({ kind: 'add', items: [piece('platform', { name: 'Платформа', walk: true, stops: STOPS, hidden: true })] }));
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    send(tokenMove(w, GM, { id: 't-rin', p: [0.5, 1, 0.5], ry: 0, final: true }, e));
    ok(set({ kind: 'give', id, to: 't-rin' }));
    clock.advance(1_000);
    ok(set({ kind: 'move', id: 'platform', stop: 'north' }));
    const mine = viewOf(w, MIO).env?.objects.find((o) => o.id === id);
    assert.ok(mine && mine.view === 'public' && mine.carrier?.id === 't-rin', 'Mio sees the Core in her own figurine\'s hand');
    assert.equal(viewOf(w, KATYA).env?.objects.find((o) => o.id === id), undefined, 'Katya does not');
  });
});

void (null as unknown as Vec3);

describe('a catcher on the move, a catcher gone, limits of a throw', () => {
  const restInHand = (feet: readonly number[], ry = 0) => {
    const h = handPoint({ p: feet as Vec3, ry }).o;
    return [h[0], h[1] - 0.15, h[2]];
  };

  test('a catcher who moves mid-flight: the flight is re-aimed from where it is to the new hand, landing at the same moment', () => {
    const { clock, set, obj, w, e } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-rin' }));
    clock.advance(1_000);
    ok(set({ kind: 'throw', id, to: 't-kei', ms: 2_000 }));
    const first = obj(id).motion!;
    const end = first.t0 + first.dur;
    clock.advance(LIMITS.castLeadMs + 800);
    const now = clock.now();
    const here = poseAt(obj(id), now).p;
    ok(tokenMove(w, GM, { id: 't-kei', p: [3, 0, 4], ry: 0, final: true }, e));
    const m = obj(id).motion;
    assert.ok(m && m.curve === 'arc', 'still flying');
    assert.equal(obj(id).carrier?.id, 't-kei');
    assert.equal(m.t0 + m.dur, end, 'lands when it would have');
    assert.ok(near(m.from.p, here), 'from where it is: no snap');
    assert.ok(near(m.to.p, restInHand([3, 0, 4])), 'into the new hand');
    assert.deepEqual(m.to, { p: obj(id).p, ry: obj(id).ry });
    // the way goes on smoothly: just after the re-aim it is next to where it was
    assert.ok(Math.hypot(...[0, 1, 2].map((i) => poseAt(obj(id), now + 20).p[i] - here[i])) < 0.3);
  });

  test('a catcher walking a path: the flight lands at the catcher\'s place at landing time', () => {
    const { clock, set, obj, w, e } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-rin' }));
    clock.advance(1_000);
    ok(tokenMove(w, GM, { id: 't-kei', p: [12, 0, 4], ry: 0, final: true, path: { segs: [{ kind: 'run', points: [[0, 0, 4], [12, 0, 4]], up: [0, 1, 0] }], speed: 2 } }, e));
    const path = w.token('t-kei')!.path!;
    assert.ok(path.dur > 3_000, 'a walk of some seconds');
    ok(set({ kind: 'throw', id, to: 't-kei', ms: 1_000 }));
    const m = obj(id).motion!;
    const at = placeOnPath(path, m.t0 + m.dur, 0);
    assert.ok(near(m.to.p, restInHand(at.p, at.ry)), `lands in the hand where Kei is then: ${JSON.stringify([m.to.p, at.p])}`);
    assert.ok(m.to.p[0] < 10, 'not at the end of the walk');
  });

  test('a catcher removed mid-flight: the thing lands on the ground below the end of its arc, at the same moment', () => {
    const { clock, set, obj, w, e } = table();
    const [id] = ok(set({ kind: 'add', items: [core()] })).ids;
    ok(set({ kind: 'give', id, to: 't-rin' }));
    clock.advance(1_000);
    ok(set({ kind: 'throw', id, to: 't-kei', ms: 2_000 }));
    const first = obj(id).motion!;
    clock.advance(LIMITS.castLeadMs + 500);
    ok(tokenRemove(w, GM, ['t-kei'], e));
    const m = obj(id).motion;
    assert.equal(obj(id).carrier, undefined);
    assert.ok(m && m.curve === 'arc');
    assert.equal(m.t0 + m.dur, first.t0 + first.dur);
    const hand = handPoint({ p: [0, 0, 4], ry: 0 }).o;
    assert.ok(near(obj(id).p, [hand[0], 0, hand[2]]), `on the floor under Kei's hand: ${JSON.stringify(obj(id).p)}`);
  });

  test('limits: a throw farther than LIMITS.throwMetres, or landing higher or lower than LIMITS.throwRise, is refused', () => {
    const { set } = table();
    const [id] = ok(set({ kind: 'add', items: [core({ p: [0, 0, 0] })] })).ids;
    assert.equal(code(set({ kind: 'throw', id, at: [LIMITS.throwMetres + 1, 0, 0] })), 'bad-input');
    assert.equal(code(set({ kind: 'throw', id, at: [0, LIMITS.throwRise + 1, 2] })), 'bad-input');
    assert.equal(code(set({ kind: 'throw', id, at: [0, -LIMITS.throwRise - 1, 2] })), 'bad-input');
    ok(set({ kind: 'throw', id, at: [LIMITS.throwMetres - 1, 0, 0] }));
  });
});
