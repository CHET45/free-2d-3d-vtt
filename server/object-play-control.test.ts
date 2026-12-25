import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ObjectOp } from '../shared/protocol.ts';
import { objectSet } from './object-ops.ts';
import { crate, GM, objectEnv, objectWorld, piece, player, SPECTATOR } from './objects-testkit.ts';
import { fakeClock } from './testkit.ts';

const ok = (r: ReturnType<typeof objectSet>) => { if (!r.ok) assert.fail(JSON.stringify(r)); return r.data; };
const code = (r: ReturnType<typeof objectSet>) => r.ok ? 'ok' : r.code;

test('every player with a figurine can take, place and throw a public remembering object, but cannot edit or remove it', () => {
  const w = objectWorld();
  const env = objectEnv(fakeClock());
  const set = (op: ObjectOp, a = GM) => objectSet(w, a, op, env);
  const id = ok(set({ kind: 'add', items: [crate('Core', { memo: { marks: 2, past: [] }, solid: false })] })).ids[0];
  for (const [who, token] of [[player('Мио'), 't-rin'], [player('Катя'), 't-kei']] as const) {
    ok(set({ kind: 'give', id, to: token }, who));
    assert.equal(w.object(id)?.carrier?.id, token);
    ok(set({ kind: 'place', id, at: [2, 0, 2] }, who));
    assert.equal(w.object(id)?.carrier, undefined);
    ok(set({ kind: 'throw', id, at: [3, 0, 3] }, who));
    assert.equal(w.object(id)?.motion?.curve, 'arc');
    assert.equal(code(set({ kind: 'remove', ids: [id] }, who)), 'forbidden');
    assert.equal(code(set({ kind: 'patch', id, set: { hidden: true } }, who)), 'forbidden');
  }
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, SPECTATOR)), 'forbidden');
  assert.equal(code(set({ kind: 'give', id, to: 't-rin' }, player('Nobody'))), 'forbidden');
  ok(set({ kind: 'patch', id, set: { hidden: true } }));
  assert.equal(code(set({ kind: 'throw', id, at: [3, 0, 3] }, player('Мио'))), 'not-found');
});

test('a thing in the hand of a hidden figurine, or flying out of it, does not exist for a player who knows its id', () => {
  const clock = fakeClock();
  const w = objectWorld({ clock: () => clock.now() });
  const env = objectEnv(clock);
  const set = (op: ObjectOp, a = GM) => objectSet(w, a, op, env);
  const id = ok(set({ kind: 'add', items: [crate('Core', { memo: { marks: 2, past: [] }, solid: false })] })).ids[0];
  ok(set({ kind: 'give', id, to: 't-shade' }));
  const his = w.object(id);
  const asks: ObjectOp[] = [
    { kind: 'place', id, at: [2, 0, 2] }, { kind: 'throw', id, at: [3, 0, 3] }, { kind: 'give', id, to: 't-rin' },
    { kind: 'move', id, to: { p: [2, 0, 2], ry: 0 } }, { kind: 'remove', ids: [id] },
  ];
  for (const op of asks) assert.deepEqual(set(op, player('Мио')), { ok: false, code: 'not-found' }, op.kind);
  assert.equal(w.object(id), his);
  ok(set({ kind: 'throw', id, at: [6, 0, 3] }));
  for (const op of asks) assert.equal(code(set(op, player('Мио'))), 'not-found', `${op.kind} in flight`);
  clock.advance(10_000);
  ok(set({ kind: 'give', id, to: 't-rin' }, player('Мио')));
});

test('recall revives a hidden, gone, held object at the chosen ground point in one undoable step', () => {
  const w = objectWorld();
  const env = objectEnv(fakeClock());
  const set = (op: ObjectOp, a = GM) => objectSet(w, a, op, env);
  const id = ok(set({ kind: 'add', items: [crate('Core', { memo: { marks: 2, past: [] }, solid: false })] })).ids[0];
  ok(set({ kind: 'give', id, to: 't-rin' }));
  ok(set({ kind: 'patch', id, set: { hidden: true } }));
  const before = w.object(id);
  const steps = w.env.undo.length;
  ok(set({ kind: 'recall', id, at: [4, 0, 7] } as ObjectOp));
  const o = w.object(id)!;
  assert.deepEqual(o.p, [4, 0, 7]);
  assert.equal(o.carrier, undefined);
  assert.equal(o.motion, undefined);
  assert.equal(o.hidden, false);
  assert.equal(o.gone, false);
  assert.equal(w.env.undo.length, steps + 1);
  ok(set({ kind: 'undo', seq: w.env.seq }));
  assert.equal(w.object(id)?.hidden, before?.hidden);
  assert.deepEqual(w.object(id)?.carrier, before?.carrier);
  assert.equal(code(set({ kind: 'recall', id, at: [4, 0, 7] } as ObjectOp, player('Мио'))), 'forbidden');
});

test('recall creates a missing object from its authored declaration once and ignores the fallback for an existing object', () => {
  const w = objectWorld();
  const env = { ...objectEnv(fakeClock()), frames: () => ({ origin: [0, 0, 0] as [number, number, number], frames: new Map([['core', { key: 'core', origin: [0, 0, 0] as [number, number, number], min: [-0.2, 0, -0.2] as [number, number, number], max: [0.2, 0.4, 0.2] as [number, number, number] }]]) }) };
  const op: ObjectOp = { kind: 'recall', id: 'core', at: [4, 0, 7], item: piece('core', { name: 'Core', memo: { marks: 0, past: [] } }) };
  ok(objectSet(w, GM, op, env));
  assert.equal(w.env.objects.length, 1);
  assert.equal(w.object('core')?.name, 'Core');
  ok(objectSet(w, GM, op, env));
  assert.equal(w.env.objects.length, 1);
  ok(objectSet(w, GM, { kind: 'undo', seq: w.env.seq }, env));
  assert.equal(w.env.objects.length, 1);
  ok(objectSet(w, GM, { kind: 'undo', seq: w.env.seq }, env));
  assert.equal(w.env.objects.length, 0);
});
