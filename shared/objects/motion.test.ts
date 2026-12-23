import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ObjectsFile, ObjectStop, SceneObject } from '../model.ts';
import { PERMISSIVE_HOOKS } from '../hooks.ts';
import { printObjects } from '../stable-json.ts';
import { createReaders, parseObjectsFile } from '../validate.ts';
import { viewObject } from '../view.ts';
import { defaultApex, motionRuns, motionTo, moveObject, MOTION, poseAt, stopAt, stopPose, travelMs } from './motion.ts';
import { addObjects, isPristine, patchObject, record, redo, undo } from './rules.ts';
import { legacyOf } from './v1-kit.ts';

const FT = 0.3048;
/** The platform of the Core chase: built at its south stop, the others 8 and 16 feet north. */
const STOPS: ObjectStop[] = [
  { id: 'north', label: 'Север', p: [0, 0, -16 * FT], ry: 0 },
  { id: 'middle', label: 'Середина', p: [0, 0, -8 * FT], ry: 0 },
  { id: 'south', label: 'Юг', p: [0, 0, 0], ry: 0 },
].map((s) => ({ ...s, p: s.p.map((n) => Math.round(n * 1000) / 1000 + 0) as [number, number, number] }));
const BOX = { kind: 'shape' as const, shape: { kind: 'parts' as const, parts: [{ kind: 'box' as const, size: [1, 1, 1] as [number, number, number], at: [0, 0, 0] as [number, number, number], color: '#777777' }] } };

const empty = (): ObjectsFile => ({ scene: 'example', block: true, seq: 0, objects: [], undo: [], redo: [] });
function scene(): ObjectsFile {
  return addObjects(empty(), [
    { id: 'platform', body: { kind: 'piece' }, name: 'Платформа', p: [0, 0, 0], traits: { route: { stops: STOPS } } },
    { body: BOX, name: 'Ящик', p: [3, 0, 3] },
  ], ['box'], 100) as ObjectsFile;
}
const get = (f: ObjectsFile, id: string) => f.objects.find((o) => o.id === id) as SceneObject;
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('poseAt: the start until t0, along the curve, the record\'s pose at and after the end; the turn takes the short way', () => {
  const o = { p: [10, 0, 0] as [number, number, number], ry: -3, motion: { from: { p: [0, 0, 0] as [number, number, number], ry: 3 }, to: { p: [10, 0, 0] as [number, number, number], ry: -3 }, t0: 1000, dur: 2000, curve: 'linear' as const } };
  assert.deepEqual(poseAt(o, 0), { p: [0, 0, 0], ry: 3 });
  const mid = poseAt(o, 2000);
  assert.ok(near(mid.p[0], 5));
  // 3 → −3 the short way is through π, not through 0
  assert.ok(Math.abs(Math.cos(mid.ry) - Math.cos(Math.PI)) < 1e-9 && mid.ry > 3, String(mid.ry));
  assert.deepEqual(poseAt(o, 3000), { p: [10, 0, 0], ry: -3 });
  assert.deepEqual(poseAt({ p: [1, 2, 3], ry: 0.5 }, 5), { p: [1, 2, 3], ry: 0.5 });
  assert.equal(motionRuns(o.motion, 2999), true);
  assert.equal(motionRuns(o.motion, 3000), false);
  assert.equal(motionRuns(undefined, 0), false);
});

test('the curves: ease starts and stops softly, an arc rises its apex at the middle and keeps an even pace over the ground', () => {
  const from = { p: [0, 0, 0] as [number, number, number], ry: 0 };
  const to = { p: [8, 0, 0] as [number, number, number], ry: 0 };
  const at = (curve: 'linear' | 'ease' | 'arc', k: number, apex?: number) =>
    poseAt({ p: to.p, ry: 0, motion: { from, to, t0: 0, dur: 1000, curve, ...(apex === undefined ? {} : { apex }) } }, k * 1000).p;
  assert.ok(at('ease', 0.1)[0] < at('linear', 0.1)[0], 'ease is behind at the start');
  assert.ok(near(at('ease', 0.5)[0], 4));
  assert.ok(at('ease', 0.9)[0] > at('linear', 0.9)[0], 'ease is ahead near the end');
  assert.ok(near(at('arc', 0.5, 2)[1], 2) && near(at('arc', 0.5, 2)[0], 4));
  assert.ok(near(at('arc', 0.25, 2)[1], 1.5) && near(at('arc', 0.25, 2)[0], 2));
  assert.equal(defaultApex(from, to), 2);
  assert.equal(defaultApex(from, { p: [0, 3, 0], ry: 0 }), 0.5);
});

test('travelMs: a steady pace for the way and the turn, within the limits', () => {
  assert.equal(travelMs({ p: [0, 0, 0], ry: 0 }, { p: [3, 0, 0], ry: 0 }), 2000);
  assert.equal(travelMs({ p: [0, 0, 0], ry: 0 }, { p: [0, 0, 0], ry: 1.5 }), 1000);
  assert.equal(travelMs({ p: [0, 0, 0], ry: 0 }, { p: [0, 0, 0.001], ry: 0 }), MOTION.MS[0]);
  assert.equal(travelMs({ p: [0, 0, 0], ry: 0 }, { p: [500, 0, 0], ry: 0 }), MOTION.MS[1]);
});

test('moveObject: the record takes the end pose and the move from where it stands; a move mid-move starts where it is', () => {
  let f = scene();
  const north = stopPose(get(f, 'platform'), 'north')!;
  const r = moveObject(f, 'platform', north, 1000, { dur: 2000 });
  assert.ok(typeof r === 'object');
  f = r;
  const o = get(f, 'platform');
  assert.deepEqual([o.p, o.ry], [north.p, north.ry]);
  assert.deepEqual(o.motion, { from: { p: [0, 0, 0], ry: 0 }, to: north, t0: 1000, dur: 2000, curve: 'ease' });
  assert.equal(stopAt(o)?.id, 'north');
  assert.equal(moveObject(f, 'platform', north, 1500), 'same', 'it goes there already');
  // halfway, the game master sends it back south
  const turned = moveObject(f, 'platform', stopPose(o, 'south')!, 2000, { dur: 2000 }) as ObjectsFile;
  const back = get(turned, 'platform').motion!;
  assert.ok(near(back.from.p[2], north.p[2] / 2, 0.001), JSON.stringify(back.from));
  assert.equal(back.t0, 2000);
  assert.equal(moveObject(f, 'nobody', north, 0), 'not-found');
  const arc = get(moveObject(f, 'box', { p: [7, 0, 3], ry: 0 }, 0, { curve: 'arc' }) as ObjectsFile, 'box').motion!;
  assert.equal(arc.apex, 1);
  assert.equal(motionTo(get(scene(), 'box'), { p: [3, 0, 3], ry: 0 }, 0), null, 'nowhere to go');
});

test('undo moves it back from where it stands, as long as the move took; redo goes again; a hand-set pose ends the move', () => {
  let f = scene();
  const north = stopPose(get(f, 'platform'), 'north')!;
  f = moveObject(record(f, 'Платформа: Север', ['platform'], 1000), 'platform', north, 1300, { dur: 3000, curve: 'linear' }) as ObjectsFile;
  // undo while it is a third of the way
  const u = undo(f, 2300)!;
  const back = get(u.file, 'platform');
  assert.deepEqual([back.p, back.ry], [[0, 0, 0], 0]);
  assert.equal(back.motion?.t0, 2300);
  assert.equal(back.motion?.dur, 3000);
  assert.ok(near(back.motion!.from.p[2], north.p[2] / 3, 0.001));
  assert.ok(dist(poseAt(back, 2300).p, poseAt(get(f, 'platform'), 2300).p) < 0.001, 'no jump at the moment of the undo');
  const r = redo(u.file, 10_000)!;
  assert.deepEqual(get(r.file, 'platform').p, north.p);
  assert.equal(get(r.file, 'platform').motion?.t0, 10_000);
  assert.deepEqual(get(r.file, 'platform').motion?.from.p, [0, 0, 0]);
  const dragged = patchObject(r.file, 'platform', { p: [1, 0, 0] }, 20_000) as ObjectsFile;
  assert.equal(get(dragged, 'platform').motion, undefined);
  const renamed = patchObject(r.file, 'platform', { name: 'Люлька' }, 20_000) as ObjectsFile;
  assert.ok(get(renamed, 'platform').motion !== undefined, 'other edits keep it');
});

test('a piece back at its build pose by a move is no longer pristine, so players get the move; stops alone keep it pristine', () => {
  let f = scene();
  assert.equal(isPristine(get(f, 'platform')), true);
  f = moveObject(f, 'platform', stopPose(get(f, 'platform'), 'middle')!, 1000) as ObjectsFile;
  f = moveObject(f, 'platform', stopPose(get(f, 'platform'), 'south')!, 9000) as ObjectsFile;
  assert.deepEqual(get(f, 'platform').p, [0, 0, 0]);
  assert.equal(isPristine(get(f, 'platform')), false);
});

test('players get the stops and a move that starts once the object is shown, never one that began while it was hidden', () => {
  const f = moveObject(scene(), 'box', { p: [5, 0, 3], ry: 0 }, 1000, { dur: 1000 }) as ObjectsFile;
  const seen = viewObject(get(f, 'box'), 1, 'public');
  assert.ok(seen.view === 'public');
  assert.deepEqual(seen.motion, get(f, 'box').motion);
  const shownLater = { ...get(f, 'box'), since: 1200 };
  const late = viewObject(shownLater, 1, 'public');
  assert.ok(late.view === 'public' && late.motion === undefined && late.p[0] === 5, 'the end alone');
  const plat = viewObject(get(moveObject(scene(), 'platform', STOPS[0], 500) as ObjectsFile, 'platform'), 1, 'public');
  assert.ok(plat.view === 'public');
  assert.deepEqual(plat.traits?.route?.stops, STOPS);
  assert.deepEqual(Object.keys(plat).slice(-3), ['motion', 'traits', 'wear']);
});

test('the file keeps stops and the move through print and parse; a move that ends elsewhere is dropped with a warning', () => {
  const f = moveObject(scene(), 'platform', STOPS[0], 500, { curve: 'arc', apex: 1.5 }) as ObjectsFile;
  const text = printObjects(f);
  const back = parseObjectsFile(JSON.parse(text), 'example');
  assert.ok(back.ok);
  assert.deepEqual(back.value, f);
  const raw = JSON.parse(text);
  raw.objects[0].p = [1, 0, 0];
  const fixed = parseObjectsFile(raw, 'example');
  assert.ok(fixed.ok);
  assert.equal(fixed.value.objects[0].motion, undefined);
  assert.deepEqual(legacyOf(fixed.value.objects[0]).stops, STOPS);
  assert.ok(fixed.warnings.some((w) => w.path.endsWith('/motion')));
});

test('requests: move takes a stop or a pose, not both and not neither; apex only with an arc; stops 2..8 with unique ids', () => {
  const read = createReaders(PERMISSIVE_HOOKS)['object:set'];
  const op = (o: unknown) => read({ op: o });
  assert.ok(op({ kind: 'move', id: 'platform', stop: 'north' }).ok);
  assert.ok(op({ kind: 'move', id: 'x', to: { p: [1, 0, 2], ry: 0 }, ms: 800, curve: 'arc', apex: 2 }).ok);
  assert.ok(!op({ kind: 'move', id: 'x' }).ok);
  assert.ok(!op({ kind: 'move', id: 'x', stop: 'a', to: { p: [1, 0, 2], ry: 0 } }).ok);
  assert.ok(!op({ kind: 'move', id: 'x', stop: 'a', apex: 1 }).ok);
  assert.ok(!op({ kind: 'move', id: 'x', stop: 'a', ms: 50 }).ok);
  assert.ok(!op({ kind: 'move', id: 'x', stop: 'Север' }).ok);
  const patch = (stops: unknown) => op({ kind: 'patch', id: 'x', set: { traits: { route: stops === null ? null : { stops } } } });
  assert.ok(patch(STOPS).ok);
  assert.ok(patch(null).ok);
  assert.ok(!patch([STOPS[0]]).ok);
  assert.ok(!patch([STOPS[0], STOPS[0]]).ok);
});
