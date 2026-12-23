import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { AssetMeta, Id, Mech, ObjectsFile, TurnState, Vec3 } from '../shared/model.ts';
import { occludersOf } from '../shared/sight/occluders.ts';
import type { CastRequest, Delta, ObjectInit, ObjectOp } from '../shared/protocol.ts';
import { printObjects } from '../shared/stable-json.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Actor } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { dropPendingZones, objectSet } from './object-ops.ts';
import { emptyObjects, noticeDue, objectsText, printedBytes } from './objects.ts';
import {
  crate, fight, flame, GM, hpSet, objectEnv, objectWorld, piece, player, record, roundsSet, SPECTATOR, wreck, zone,
} from './objects-testkit.ts';
import { castResolve, turnSet } from './ops.ts';
import type { OpResult, Touched } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { fakeClock, removeScratch, scratch, testHooks } from './testkit.ts';
import { memoryWorld, openWorld } from './world.ts';
import type { World } from './world.ts';
import { legacyOf } from '../shared/objects/v1-kit.ts';

after(removeScratch);

const MIO = player('Мио');
const KATYA = player('Катя');

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);
const touchedOf = <T>(r: OpResult<T>): Touched => {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.touched;
};

function setup(o: { env?: ObjectsFile; turn?: TurnState | null; kept?: string[] } = {}) {
  const clock = fakeClock();
  const env = objectEnv(clock);
  const w = objectWorld(o);
  const set = (op: ObjectOp, a: Actor = GM) => objectSet(w, a, op, env);
  const add = (...items: ObjectInit[]) => ok(set({ kind: 'add', items })).ids;
  const top = () => w.env.undo.at(-1)?.label ?? null;
  return { clock, env, w, set, add, top };
}

const flameAt = (caster: Id, point: Vec3 = [3, 0, 0]): CastRequest => ({ ability: 'flame', caster, aim: { token: null, point, targets: [], dest: null } } as CastRequest);

describe('rights and adds', () => {
  test('a player and a spectator are refused every operation; nothing changes', () => {
    const { w, set } = setup();
    for (const a of [MIO, SPECTATOR]) {
      assert.equal(code(set({ kind: 'add', items: [crate('Ящик')] }, a)), 'forbidden');
      assert.equal(code(set({ kind: 'block', on: false }, a)), 'forbidden');
      assert.equal(code(set({ kind: 'undo', seq: 0 }, a)), 'forbidden');
    }
    assert.equal(w.env.objects.length, 0);
  });

  test('add answers the ids in item order and journals «объект «…»», «{n} объекта», «{n} объектов»', () => {
    const { w, add, top } = setup();
    const [a] = add(crate('Ящик'));
    assert.equal(top(), 'объект «Ящик»');
    assert.equal(w.env.seq, 1);
    const three = add(crate('A'), zone('B'), crate('C'));
    assert.equal(three.length, 3);
    assert.deepEqual(w.env.objects.map((o) => o.id), [a, ...three]);
    assert.equal(top(), '3 объекта');
    add(crate('1'), crate('2'), crate('3'), crate('4'), crate('5'));
    assert.equal(top(), '5 объектов');
    assert.equal(w.env.seq, 3);
  });

  test('ids are drawn again while taken', () => {
    const clock = fakeClock();
    const w = objectWorld({ env: { ...emptyObjects('example'), objects: [record('obj00000001')] } });
    const ids = ok(objectSet(w, GM, { kind: 'add', items: [crate('Ящик')] }, objectEnv(clock))).ids;
    assert.deepEqual(ids, ['obj00000002']);
  });

  test('an adoption is no step; a second adoption answers the same id and changes nothing', () => {
    const { w, set, top } = setup();
    const first = set({ kind: 'add', items: [piece('bar', { gmNotes: 'тайна' })] });
    assert.deepEqual(ok(first).ids, ['bar']);
    assert.equal(top(), null);
    assert.equal(w.env.seq, 0);
    assert.deepEqual(w.env.objects[0].base, { name: 'Часть bar', note: '', solid: true, walk: false });
    const before = w.env;
    const again = set({ kind: 'add', items: [piece('bar', { name: 'Другое' })] });
    assert.deepEqual(ok(again).ids, ['bar']);
    assert.equal(w.env, before);
    assert.equal(touchedOf(again).objects, undefined);
  });

  test('a model shape needs a model of the index; the caps of add are limit', () => {
    const model: AssetMeta = { id: 'barrel', kind: 'model', bytes: 10, name: 'barrel.glb', by: '', at: 0 };
    const clock = fakeClock();
    const w = memoryWorld({ assets: [model] });
    const env = objectEnv(clock);
    const shape = (asset: string): ObjectInit => ({ body: { kind: 'shape', shape: { kind: 'model', asset, yaw: 0, height: 1, color: '#777777' } }, name: 'Бочка', p: [0, 0, 0] });
    const wrong = objectSet(w, GM, { kind: 'add', items: [shape('nothing')] }, env);
    assert.equal(code(wrong), 'bad-input');
    assert.equal(!wrong.ok && wrong.issues?.[0].path, '/op/items/0/body/shape/asset');
    for (let i = 0; i < LIMITS.objectModels; i++) ok(objectSet(w, GM, { kind: 'add', items: [shape('barrel')] }, env));
    assert.equal(code(objectSet(w, GM, { kind: 'add', items: [shape('barrel')] }, env)), 'limit');

    const full = objectWorld({ env: { ...emptyObjects('example'), objects: Array.from({ length: LIMITS.objects }, (_, i) => record(`full${i}`)) } });
    assert.equal(code(objectSet(full, GM, { kind: 'add', items: [crate('Ещё')] }, env)), 'limit');
    const zones = objectWorld({
      env: { ...emptyObjects('example'), objects: Array.from({ length: LIMITS.zones }, (_, i) => record(`z${i}`, { body: zone('z').body, solid: false })) },
    });
    assert.equal(code(objectSet(zones, GM, { kind: 'add', items: [zone('Ещё')] }, env)), 'limit');
    assert.equal(zones.env.objects.length, LIMITS.zones);
  });
});

describe('patch and its labels', () => {
  test('codes: not-found; bad-input for a body of a piece, gone of a shape, rounds of a crate', () => {
    const { set, add } = setup();
    const [box] = add(crate('Ящик'));
    ok(set({ kind: 'add', items: [piece('bar')] }));
    assert.equal(code(set({ kind: 'patch', id: 'nothing', set: hpSet(1, 1) })), 'not-found');
    assert.equal(code(set({ kind: 'patch', id: 'bar', set: { body: crate('x').body as never } })), 'bad-input');
    assert.equal(code(set({ kind: 'patch', id: box, set: { gone: true } })), 'bad-input');
    assert.equal(code(set({ kind: 'patch', id: box, set: roundsSet({ left: 1, of: 2 }) })), 'bad-input');
    assert.equal(code(set({ kind: 'patch', id: box, set: { body: zone('z').body as never } })), 'bad-input');
  });

  test('labels by what changes; a patch joins the step of the same label within ten seconds', () => {
    const { clock, w, set, add, top } = setup();
    const [box] = add(crate('Ящик', { hpMax: 10 }));
    ok(set({ kind: 'patch', id: box, set: { p: [2, 0, 2] } }));
    assert.equal(top(), 'перемещение «Ящик»');
    const steps = w.env.undo.length;
    clock.advance(2000);
    ok(set({ kind: 'patch', id: box, set: { p: [3, 0, 3], ry: 1 } }));
    assert.equal(w.env.undo.length, steps);
    clock.advance(11_000);
    ok(set({ kind: 'patch', id: box, set: { p: [4, 0, 4] } }));
    assert.equal(w.env.undo.length, steps + 1);
    ok(set({ kind: 'patch', id: box, set: hpSet(7, 10) }));
    assert.equal(top(), 'хиты «Ящик»');
    ok(set({ kind: 'patch', id: box, set: { hidden: true } }));
    assert.equal(top(), 'скрытие «Ящик»');
    ok(set({ kind: 'patch', id: box, set: { name: 'Сундук', note: 'старый' } }));
    assert.equal(top(), 'правка «Ящик»');
    const seq = w.env.seq;
    const same = set({ kind: 'patch', id: box, set: { name: 'Сундук' } });
    assert.equal(w.env.seq, seq);
    assert.equal(touchedOf(same).objects, undefined);
  });

  test('a player revision does not move with gmNotes or with hit points that keep the wear; the GM revision does', () => {
    const { w, set, add } = setup();
    const [box] = add(crate('Ящик', { hpMax: 10 }));
    const rev = () => [w.objectRev(box, 'gm'), w.objectRev(box, 'public')];
    assert.deepEqual(rev(), [1, 1]);
    ok(set({ kind: 'patch', id: box, set: { gmNotes: 'ловушка' } }));
    assert.deepEqual(rev(), [2, 1]);
    ok(set({ kind: 'patch', id: box, set: hpSet(9, 10) }));
    assert.deepEqual(rev(), [3, 2]);
    ok(set({ kind: 'patch', id: box, set: hpSet(8, 10) }));
    assert.deepEqual(rev(), [4, 2]);
    ok(set({ kind: 'patch', id: box, set: hpSet(4, 10) }));
    assert.deepEqual(rev(), [5, 3]);
    ok(set({ kind: 'patch', id: box, set: { hidden: true } }));
    ok(set({ kind: 'patch', id: box, set: { name: 'Сундук' } }));
    assert.equal(rev()[1], 3);
    ok(set({ kind: 'patch', id: box, set: { hidden: false } }));
    assert.equal(rev()[1], 4);
  });
});

describe('remove, break, rest, mend, sweep, restore, reset', () => {
  test('remove: ids that are gone change nothing; one step names the object; several are counted', () => {
    const { w, set, add, top } = setup();
    const [a, b, c] = add(crate('A'), crate('B'), crate('C'));
    const seq = w.env.seq;
    ok(set({ kind: 'remove', ids: ['nothing'] }));
    assert.equal(w.env.seq, seq);
    ok(set({ kind: 'remove', ids: [a] }));
    assert.equal(top(), 'удаление «A»');
    ok(set({ kind: 'remove', ids: [b, c, b] }));
    assert.equal(top(), 'удаление 2 объектов');
    assert.equal(w.env.objects.length, 0);
  });

  test('break: not-found, limit at the pieces of the scene, a second break changes nothing; the wreck keeps hpBefore', () => {
    const { clock, w, set, add, top } = setup();
    const [box] = add(crate('Ящик', { hpMax: 10, hp: 4 }));
    assert.equal(code(set({ kind: 'break', id: 'nothing', wreck: wreck(1) })), 'not-found');
    const t = touchedOf(set({ kind: 'break', id: box, hp: -2, wreck: wreck(3) }));
    assert.ok(t.objects?.has(box) && t.env);
    const o = w.object(box)!;
    assert.equal(top(), 'разрушение «Ящик»');
    assert.equal(legacyOf(o).hp, -2);
    assert.equal(o.wreck?.hpBefore, 4);
    assert.equal(o.wreck?.pieces.length, 3);
    assert.equal(o.wreck?.at, clock.now() + LIMITS.castLeadMs);
    const seq = w.env.seq;
    assert.equal(code(set({ kind: 'break', id: box, wreck: wreck(2) })), 'ok');
    assert.equal(w.env.seq, seq);

    const many = objectWorld({
      env: { ...emptyObjects('example'), objects: [record('heap', { wreck: { at: 0, hpBefore: null, colors: ['#777777'], pieces: wreck(LIMITS.pieces - 1).pieces } }), record('x')] },
    });
    assert.equal(code(objectSet(many, GM, { kind: 'break', id: 'x', wreck: wreck(2) }, objectEnv(clock))), 'limit');
    assert.equal(many.object('x')!.wreck, null);
  });

  test('a break without pieces destroys the thing: it hides nothing and carries nobody until «Починить» brings it back', () => {
    const { w, set, add, top } = setup();
    const door: Mech = { kind: 'door', hinge: [-0.5, 0], angle: 1.571 };
    const [box] = add(crate('Ящик', { hpMax: 10, hp: 3, mech: door }));
    const src = { origin: [0, 0, 0] as Vec3, frames: new Map() };
    assert.deepEqual(occludersOf(w.env.objects, src).map((b) => b.id), [box], 'a closed door hides what is behind it');
    ok(set({ kind: 'break', id: box, hp: 0, wreck: { colors: [], pieces: [] } }));
    assert.equal(top(), 'разрушение «Ящик»');
    const o = w.object(box)!;
    assert.deepEqual(o.wreck?.pieces, []);
    assert.equal(o.wreck?.hpBefore, 3);
    assert.deepEqual(occludersOf(w.env.objects, src), [], 'a destroyed door hides nothing');
    ok(set({ kind: 'mend', id: box }));
    assert.equal(top(), 'починка «Ящик»');
    assert.equal(w.object(box)!.wreck, null);
    assert.equal(legacyOf(w.object(box)!).hp, 3);
    assert.deepEqual(occludersOf(w.env.objects, src).map((b) => b.id), [box]);
  });

  test('rest joins the step that caused it within ten seconds, makes its own after; nothing to rest changes nothing', () => {
    const { clock, w, set, add, top } = setup();
    const [box, other] = add(crate('Ящик'), crate('Бочка'));
    ok(set({ kind: 'break', id: box, wreck: wreck(2) }));
    ok(set({ kind: 'break', id: other, wreck: wreck(2) }));
    const steps = w.env.undo.length;
    clock.advance(3000);
    ok(set({ kind: 'rest', items: [{ id: box, pieces: [{ i: 0, p: [5, 0, 5], q: [0, 0, 0, 1] }] }] }));
    assert.equal(w.env.undo.length, steps);
    assert.equal(top(), 'разрушение «Бочка»');
    assert.deepEqual(w.object(box)!.wreck!.pieces[0].p, [5, 0, 5]);
    clock.advance(11_000);
    ok(set({ kind: 'rest', items: [{ id: box, pieces: [{ i: 1, p: [6, 0, 6], q: [0, 0, 0, 1] }] }] }));
    assert.equal(top(), 'обломки осели');
    const seq = w.env.seq;
    ok(set({ kind: 'rest', items: [{ id: 'nothing', pieces: [{ i: 0, p: [1, 0, 1], q: [0, 0, 0, 1] }] }, { id: box, pieces: [{ i: 9, p: [1, 0, 1], q: [0, 0, 0, 1] }] }] }));
    assert.equal(w.env.seq, seq);
    ok(set({ kind: 'undo', seq }));
    assert.deepEqual(w.object(box)!.wreck!.pieces[1].p, wreck(2).pieces[1].p);
  });

  test('mend and sweep with their codes and labels', () => {
    const { w, set, add, top } = setup();
    const [box] = add(crate('Ящик', { hpMax: 10, hp: 6 }));
    assert.equal(code(set({ kind: 'mend', id: 'nothing' })), 'not-found');
    const seq = w.env.seq;
    ok(set({ kind: 'mend', id: box }));
    assert.equal(w.env.seq, seq);
    ok(set({ kind: 'break', id: box, wreck: wreck(2) }));
    ok(set({ kind: 'sweep', ids: null }));
    assert.equal(top(), 'уборка обломков');
    ok(set({ kind: 'mend', id: box }));
    assert.equal(top(), 'починка «Ящик»');
    assert.equal(legacyOf(w.object(box)!).hp, 6);
    assert.equal(w.object(box)!.wreck, null);
  });

  test('restore and reset: labels, a copy of the file, and nothing to do is ok', () => {
    const kept: string[] = [];
    const { w, set, add, top } = setup({ kept });
    const [box] = add(crate('Ящик', { hpMax: 10, hp: 3 }));
    ok(set({ kind: 'add', items: [piece('bar'), piece('door')] }));
    ok(set({ kind: 'patch', id: 'bar', set: { p: [1, 0, 0] } }));
    ok(set({ kind: 'restore', ids: [box] }));
    assert.equal(top(), 'восстановление «Ящик»');
    assert.equal(legacyOf(w.object(box)!).hp, 10);
    ok(set({ kind: 'restore', ids: ['bar', 'door'] }));
    assert.equal(top(), 'восстановление 2 объектов');
    assert.equal(w.object('bar'), undefined);
    const seq = w.env.seq;
    ok(set({ kind: 'reset', scope: 'scene' }));
    assert.equal(w.env.seq, seq);
    assert.equal(kept.length, 0);
    const printed = printObjects(w.env);
    ok(set({ kind: 'reset', scope: 'all' }));
    assert.equal(top(), 'сброс сцены');
    assert.deepEqual(kept, [printed]);
    assert.equal(w.env.objects.length, 0);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(w.object(box)?.name, 'Ящик');
  });

});

describe('the journal', () => {
  test('undo and redo carry the shown seq; another seq or an empty list changes nothing; redo brings a break back with its pieces', () => {
    const { w, set, add, top } = setup();
    assert.equal(code(set({ kind: 'undo', seq: 0 })), 'ok');
    const [box] = add(crate('Ящик', { hpMax: 10 }));
    ok(set({ kind: 'break', id: box, wreck: wreck(4) }));
    const seq = w.env.seq;
    ok(set({ kind: 'undo', seq: seq - 1 }));
    assert.equal(w.env.seq, seq);
    const t = touchedOf(set({ kind: 'undo', seq }));
    assert.ok(t.env && t.objects?.has(box));
    assert.equal(w.object(box)!.wreck, null);
    assert.equal(w.envHead().redo, 'разрушение «Ящик»');
    ok(set({ kind: 'redo', seq: w.env.seq }));
    assert.equal(w.object(box)!.wreck?.pieces.length, 4);
    assert.equal(top(), 'разрушение «Ящик»');
    ok(set({ kind: 'undo', seq: w.env.seq }));
    ok(set({ kind: 'patch', id: box, set: { name: 'Сундук' } }));
    assert.equal(w.envHead().redo, null);
    const s = w.env.seq;
    ok(set({ kind: 'redo', seq: s }));
    assert.equal(w.env.seq, s);
  });

  test('an undo or a redo that would take the scene past a cap is limit and changes nothing', () => {
    const objects = Array.from({ length: LIMITS.objects }, (_, i) => record(`full${i}`));
    const step = { label: 'удаление «A»', at: 0, objects: [{ id: 'a', was: record('a') }] };
    const env: ObjectsFile = { ...emptyObjects('example'), seq: 7, objects, undo: [step], redo: [step] };
    const { w, set } = setup({ env });
    assert.equal(code(set({ kind: 'undo', seq: 7 })), 'limit');
    assert.equal(code(set({ kind: 'redo', seq: 7 })), 'limit');
    assert.equal(w.env, env);
    ok(set({ kind: 'remove', ids: ['full0'] }));
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(w.env.objects.length, LIMITS.objects);
  });

  test('«преграды»: the switch is journaled and touches the head', () => {
    const { w, set, top } = setup();
    const t = touchedOf(set({ kind: 'block', on: false }));
    assert.equal(t.env, true);
    assert.equal(w.env.block, false);
    assert.equal(top(), 'преграды');
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(w.env.block, true);
    const seq = w.env.seq;
    ok(set({ kind: 'block', on: true }));
    assert.equal(w.env.seq, seq);
  });

  test('an operation that would pass the size of the file is limit and changes nothing', () => {
    const notes = 'н'.repeat(15_000);
    const objects = Array.from({ length: 250 }, (_, i) => record(`big${i}`, { gmNotes: notes }));
    const env: ObjectsFile = { ...emptyObjects('example'), objects };
    assert.ok(printedBytes(env) < LIMITS.fileBytes.objects);
    const { w, set } = setup({ env });
    const r = set({ kind: 'add', items: [crate('Ящик', { gmNotes: 'x'.repeat(LIMITS.fileBytes.objects) })] });
    assert.equal(code(r), 'limit');
    assert.equal(w.env, env);
  });

  test('the size check and the write print exactly what printObjects prints, after every kind of change', () => {
    const UTF8 = new TextEncoder();
    const same = (f: ObjectsFile, what: string) => {
      const text = printObjects(f);
      assert.equal(objectsText(f), text, what);
      assert.equal(printedBytes(f), UTF8.encode(text).length, what);
    };
    same(emptyObjects('example'), 'an empty scene');
    same({ ...emptyObjects('сцена'), block: false, seq: 7, objects: [record('a', { name: 'Ящик «ё»', gmNotes: 'н'.repeat(300) }), record('b', { p: [1.5, 0, -2] })] }, 'a file never changed');
    const { w, set, add } = setup();
    const [a, b] = add(crate('Ящик'), zone('Туман «ночь»'));
    same(w.env, 'after an add');
    ok(set({ kind: 'patch', id: a, set: { name: 'Сундук', note: 'Тяжёлый.' } }));
    same(w.env, 'after a patch');
    ok(set({ kind: 'remove', ids: [b] }));
    same(w.env, 'after a remove');
    ok(set({ kind: 'undo', seq: w.env.seq }));
    same(w.env, 'after an undo');
    ok(set({ kind: 'redo', seq: w.env.seq }));
    same(w.env, 'after a redo');
    ok(set({ kind: 'block', on: false }));
    same(w.env, 'after the switch');
    for (let n = 0; n < 40; n++) add(crate(`Ящик ${n}`));
    same(w.env, 'with a long journal');
  });

  test('setEnv is tracked by durable(): the state file is on disk when it resolves', async () => {
    const dir = path.join(scratch('objects-durable'), 'campaign');
    const clock = fakeClock();
    const opened = await openWorld({ campaignDir: dir, scene: 'example', hooks: testHooks(), settings: { ...DEFAULT_SWITCHES }, assets: () => undefined, clock: clock.now, pollMs: 0, log: () => {} });
    const file = path.join(dir, 'objects', 'example.json');
    assert.equal(fs.existsSync(file), false);
    ok(objectSet(opened.world, GM, { kind: 'add', items: [crate('Ящик')] }, objectEnv(clock)));
    await opened.world.durable();
    assert.equal(fs.readFileSync(file, 'utf8'), printObjects(opened.world.env));
    assert.match(opened.report().join('\n'), /Объекты сцены: 1, разрушено 0, зон 0/);
    await opened.close();
  });
});

describe('zones left by casts', () => {
  test('a cast with leaves makes the zone with the cast\'s area; a dry cast and a cast without leaves make none', () => {
    const { w, env } = setup();
    const r = castResolve(w, MIO, flameAt('t-rin'), env, 0);
    const t = touchedOf(r);
    const [z] = w.env.objects;
    assert.ok(t.objects?.has(z.id));
    assert.equal(t.env, undefined);
    assert.equal(z.body.kind === 'zone' && z.body.area.shape, 'cone');
    assert.equal(legacyOf(z).by, 'Мио');
    assert.deepEqual(legacyOf(z).rounds, { left: 3, of: 3 });
    assert.equal(legacyOf(z).ability, 'flame');
    assert.deepEqual(legacyOf(z).cast, { id: ok(r).cast.gm.id, token: 't-rin', char: 'rin' });
    assert.equal(z.hidden, false);
    assert.equal(z.since, ok(r).cast.gm.at + 500);
    assert.equal(w.env.seq, 0);

    const dry = touchedOf(castResolve(w, GM, { ...flameAt('t-rin'), dry: true }, env, 0));
    assert.equal(dry.objects, undefined);
    const spark = touchedOf(castResolve(w, MIO, { ...flameAt('t-rin'), ability: 'spark' }, env, 0));
    assert.deepEqual(Object.keys(spark).sort(), ['abilities', 'access', 'campaign', 'chars', 'settings', 'tokens']);
    assert.equal(w.env.objects.length, 1);
  });

  test('a cast only the GM sees leaves a hidden zone', () => {
    const { w, env } = setup();
    ok(castResolve(w, GM, flameAt('t-shade'), env, 0));
    assert.equal(w.env.objects[0].hidden, true);
    assert.equal(legacyOf(w.env.objects[0]).by, '');
  });

  test('the seventh zone of one character is not left; one notice a minute; another display name is still that character', () => {
    const { clock, w, env } = setup();
    for (let i = 0; i < LIMITS.zonesPerCaster; i++) ok(castResolve(w, MIO, flameAt('t-rin', [3, 0, i]), env, 0));
    const six = w.env.objects.map((o) => o.id);
    assert.equal(six.length, LIMITS.zonesPerCaster);
    const seventh = touchedOf(castResolve(w, MIO, flameAt('t-rin'), env, 0));
    assert.equal(seventh.objects, undefined);
    assert.deepEqual(seventh.notices, [{ level: 'warn', code: 'object', text: 'Зона от «Пламя» не оставлена: у персонажа уже 6 зон от способностей' }]);
    assert.deepEqual(w.env.objects.map((o) => o.id), six);
    clock.advance(30_000);
    assert.equal(touchedOf(castResolve(w, MIO, flameAt('t-rin'), env, 0)).notices, undefined);
    w.putChar({ ...w.char('rin')!, owner: 'Мира' });
    clock.advance(31_000);
    const renamed = touchedOf(castResolve(w, player('Мира'), flameAt('t-rin'), env, 0));
    assert.equal(renamed.objects, undefined);
    assert.equal(renamed.notices?.length, 1);
    // Katya's character has room of its own
    assert.ok(touchedOf(castResolve(w, KATYA, flameAt('t-kei'), env, 0)).objects);
  });

  test('a zone whose counter ran out no longer counts against the cap', () => {
    const { w, env } = setup({ turn: fight() });
    w.putAbility(flame('flame', { rounds: 1 }));
    for (let i = 0; i < LIMITS.zonesPerCaster; i++) ok(castResolve(w, MIO, flameAt('t-rin', [3, 0, i]), env, 0));
    assert.equal(touchedOf(castResolve(w, MIO, flameAt('t-rin'), env, 0)).objects, undefined);
    ok(turnSet(w, GM, { kind: 'next' }, env));
    assert.equal(w.env.objects.length, 0);
    assert.ok(touchedOf(castResolve(w, MIO, flameAt('t-rin'), env, 0)).objects);
  });

  test('thirty zones of casts leave room for the GM; his own casts are not counted per character', () => {
    const casts = Array.from({ length: LIMITS.zonesCast }, (_, i) => record(`c${i}`, {
      body: zone('z').body, solid: false, by: 'Кто-то', ability: 'flame', cast: { id: `cast${i}`, token: `t${i}`, char: `ch${i}` },
    }));
    const { w, env, set } = setup({ env: { ...emptyObjects('example'), objects: casts } });
    const refused = touchedOf(castResolve(w, MIO, flameAt('t-rin'), env, 0));
    assert.equal(refused.notices?.[0].text, 'Зона от «Пламя» не оставлена: на сцене уже 30 зон от способностей');
    ok(set({ kind: 'add', items: [zone('Своя')] }));

    const gm = setup();
    for (let i = 0; i < LIMITS.zonesPerCaster + 1; i++) ok(castResolve(gm.w, GM, flameAt('t-rin', [3, 0, i]), gm.env, 0));
    assert.equal(gm.w.env.objects.length, LIMITS.zonesPerCaster + 1);
  });

  test('the memory of notices answers once a minute per character and ability', () => {
    const w = {};
    assert.equal(noticeDue(w, 'rin', 'flame', 1000), true);
    assert.equal(noticeDue(w, 'rin', 'flame', 50_000), false);
    assert.equal(noticeDue(w, 'rin', 'spark', 50_000), true);
    assert.equal(noticeDue(w, 'kei', 'flame', 50_000), true);
    assert.equal(noticeDue(w, 'rin', 'flame', 61_001), true);
  });

  test('cast:stop takes back a zone that has not appeared and leaves one that has', () => {
    const { clock, w, env } = setup();
    const early = ok(castResolve(w, MIO, flameAt('t-rin'), env, 0)).cast.gm.id;
    const late = ok(castResolve(w, MIO, flameAt('t-rin', [5, 0, 5]), env, 0)).cast.gm.id;
    const t = dropPendingZones(w, [early], env);
    assert.equal(t.objects?.size, 1);
    assert.equal(w.env.objects.length, 1);
    clock.advance(5000);
    assert.equal(dropPendingZones(w, [late], env).objects, undefined);
    assert.equal(w.env.objects.length, 1);
    assert.equal(w.env.seq, 0);
  });
});

describe('round counters', () => {
  /** GM, Mio and a spectator watching a memory world through the fanout. */
  function watch(w: World) {
    const make = (actor: Actor) => {
      const got: Delta[] = [];
      const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
      const emit = (event: string, ...args: unknown[]) => (event === 'delta' && got.push(JSON.parse(JSON.stringify(args[0])) as Delta), true);
      return { got, socket: { data, emit, volatile: { emit } } as unknown as TableSocket };
    };
    const all = [make(GM), make(MIO), make(SPECTATOR)];
    const fan = createFanout(w, () => all.map((s) => s.socket));
    for (const s of all) fan.attach(s.socket, s.socket.data.actor);
    return { fan, gm: all[0], mio: all[1], watcher: all[2] };
  }

  test('every zone with a counter counts one round per «Следующий раунд»; «Назад» gives the round back', () => {
    const { w, env, add } = setup({ turn: fight() });
    ok(castResolve(w, MIO, flameAt('t-rin'), env, 0));
    const cast = w.env.objects[0].id;
    const [own] = add(zone('Туман', { rounds: 2 }));
    const left = () => [legacyOf(w.object(cast)!).rounds!.left, legacyOf(w.object(own)!).rounds!.left];
    assert.deepEqual(left(), [3, 2]);
    ok(turnSet(w, GM, { kind: 'next' }, env));
    assert.deepEqual(w.turn, { round: 2 });
    assert.deepEqual(left(), [2, 1]);
    ok(turnSet(w, GM, { kind: 'back' }, env));
    assert.deepEqual(left(), [3, 2]);
    const seq = w.env.seq;
    ok(turnSet(w, GM, { kind: 'back' }, env));
    assert.deepEqual(left(), [3, 2], 'nothing to take back in the first round');
    assert.equal(w.env.seq, seq);
  });

  test('a zone made in a later round: two rounds back and forward again leave its counter as it was', () => {
    const { w, env, add } = setup({ turn: { round: 5 } });
    const [z] = add(zone('Туман', { rounds: 2 }));
    const left = () => { const o = w.object(z); return o ? legacyOf(o).rounds!.left : null; };
    for (const kind of ['back', 'back', 'next', 'next'] as const) ok(turnSet(w, GM, { kind }, env));
    assert.equal(left(), 2);
    ok(turnSet(w, GM, { kind: 'next' }, env));
    assert.equal(left(), 1);
    ok(turnSet(w, GM, { kind: 'next' }, env));
    assert.equal(left(), null);
  });

  test('a counter that runs out: the whole zone is gone for every viewer in the same delta, one step; undo brings it back, «Назад» does not', () => {
    const { w, env, add, top } = setup({ turn: fight() });
    const [z] = add(zone('Туман', { rounds: 1 }));
    const s = watch(w);
    const r = turnSet(w, GM, { kind: 'next' }, env);
    s.fan.sync(touchedOf(r));
    assert.equal(w.object(z), undefined);
    assert.equal(top(), 'конец зоны «Туман»');
    for (const v of [s.gm, s.mio, s.watcher]) {
      const last = v.got.at(-1)!;
      assert.deepEqual(last.gone?.objects, [z]);
      assert.deepEqual(last.turn, { round: 2 });
    }
    assert.deepEqual(s.gm.got.at(-1)!.env?.undo, { seq: w.env.seq, label: 'конец зоны «Туман»' });
    assert.equal(s.mio.got.at(-1)!.env, undefined);

    ok(turnSet(w, GM, { kind: 'back' }, env));
    assert.equal(w.object(z), undefined);
    const back = objectSet(w, GM, { kind: 'undo', seq: w.env.seq }, env);
    s.fan.sync(touchedOf(back));
    assert.deepEqual(legacyOf(w.object(z)!).rounds, { left: 1, of: 1 });
    for (const v of [s.gm, s.mio, s.watcher]) assert.equal(v.got.at(-1)!.objects?.[0].id, z);
  });

  test('two counters that run out in one round are one step «конец 2 зон», stamped with the moment', () => {
    const { w, env, add, top } = setup({ turn: fight() });
    add(zone('A', { rounds: 1 }), zone('B', { rounds: 1 }));
    const steps = w.env.undo.length;
    ok(turnSet(w, GM, { kind: 'next' }, env));
    assert.equal(top(), 'конец 2 зон');
    assert.equal(w.env.undo.length, steps + 1);
    assert.equal(w.env.undo.at(-1)!.at, env.now());
    assert.equal(w.env.objects.length, 0);
  });

  test('a round on a world without zones touches no object', () => {
    const w = objectWorld({ turn: fight() });
    const t = touchedOf(turnSet(w, GM, { kind: 'next' }, objectEnv(fakeClock())));
    assert.equal(t.turn, true);
    assert.equal(t.objects, undefined);
  });
});
