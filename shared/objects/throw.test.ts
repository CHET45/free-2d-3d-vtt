import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ObjectsFile, SceneObject, Token, Vec3 } from '../model.ts';
import type { SightFrame } from '../sight/file.ts';
import type { FrameSource } from '../sight/occluders.ts';
import { printObjects } from '../stable-json.ts';
import { parseObjectsFile } from '../validate.ts';
import { handPoint, objectFrame, objectPoseAt, readerOf, seat, settle } from './carry.ts';
import { movedBack, poseAt } from './motion.ts';
import { addObjects } from './rules.ts';
import { flightMetres, flightPoints, giveTo, groundPose, handOffset, placeAt, THROW, throwMs, throwTo } from './throw.ts';

/** A ball of radius 0.15 m whose middle stands 0.15 m above its `p`: the middle of its bottom is `p`. */
const BALL = { kind: 'shape' as const, shape: { kind: 'parts' as const, parts: [{ kind: 'ball' as const, r: 0.15, at: [0, 0.15, 0] as Vec3, color: '#66ccff' }] } };
const CRATE = { kind: 'shape' as const, shape: { kind: 'parts' as const, parts: [{ kind: 'box' as const, size: [1, 1, 1] as Vec3, at: [0, 0, 0] as Vec3, color: '#777777' }] } };
/** A piece whose pivot is the middle of its bottom: a 0.4 m cube. */
const FRAMES: SightFrame[] = [{ key: 'urn', origin: [5, 0, 5], min: [-0.2, 0, -0.2], max: [0.2, 0.4, 0.2] }];
const SRC: FrameSource = { origin: [0, 0, 0], frames: new Map(FRAMES.map((f) => [f.key, f])) };
const T0 = 1_000;

const empty = (): ObjectsFile => ({ scene: 'example', block: true, seq: 0, objects: [], undo: [], redo: [] });
function scene(): ObjectsFile {
  return addObjects(empty(), [
    { body: BALL, name: 'Ядро', p: [0, 0, 3] },
    { body: CRATE, name: 'Ящик', p: [-3, 0, 0] },
    { id: 'urn', body: { kind: 'piece' }, name: 'Урна', p: [0, 0, 0] },
  ], ['core', 'crate'], 100) as ObjectsFile;
}
const token = (id: string, p: Vec3, o: Partial<Token> = {}): Token => ({ id, char: 'c', p, ry: 0, hidden: false, label: null, vitals: null, ...o });
const TOKENS = (): Token[] => [token('ann', [0, 0, 0]), token('bob', [6, 0, 0], { ry: Math.PI / 2 })];
const get = (f: ObjectsFile, id: string) => f.objects.find((o) => o.id === id) as SceneObject;
const near = (a: readonly number[], b: readonly number[], eps = 1e-3) => a.every((x, i) => Math.abs(x - b[i]) <= eps);
const middleOf = (f: ObjectsFile, id: string, now: number) => {
  const r = readerOf(f, TOKENS(), null);
  const fr = objectFrame(r, id, now);
  assert.ok(fr);
  return [fr.o[0], fr.o[1] + 0.15, fr.o[2]];
};

test('handOffset puts the middle of a thing at the hand; groundPose puts the middle of its bottom on a point', () => {
  assert.deepEqual(handOffset({ min: [-0.15, 0, -0.15], max: [0.15, 0.3, 0.15] }, 1), [0, -0.15, 0]);
  assert.deepEqual(handOffset({ min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, 2), [0, -1, 0]);
  // a piece: its pose is the shift of its pivot, which sits at the bottom's middle here
  const pose = groundPose({ origin: [5, 0, 5], min: [-0.2, 0, -0.2], max: [0.2, 0.4, 0.2] }, 1, [7, 1, 4], 0);
  assert.deepEqual(pose, { p: [2, 1, -1], ry: 0 });
  // turned, with a bottom off its origin: the bottom's middle still lands on the point
  const off = groundPose({ origin: [0, 0, 0], min: [0, 0, 0], max: [2, 1, 0] }, 1, [3, 0, 3], Math.PI / 2);
  assert.ok(near(off.p, [3, 0, 4]));
});

test('giveTo: the thing goes into the figurine\'s hand, its middle at the hand point; refused for an unknown piece', () => {
  const f = giveTo(scene(), TOKENS(), 'core', 'ann', T0, null);
  assert.ok(f !== null && f !== 'same');
  const core = get(f, 'core');
  assert.deepEqual(core.carrier, { kind: 'token', id: 'ann', offset: [0, -0.15, 0], ry: 0 });
  assert.equal(core.motion, undefined);
  assert.ok(near(middleOf(f, 'core', Infinity), handPoint({ p: [0, 0, 0], ry: 0 }).o));
  assert.equal(giveTo(f, TOKENS(), 'core', 'ann', T0, null), 'same', 'already in that hand');
  assert.equal(giveTo(scene(), TOKENS(), 'urn', 'ann', T0, null), null, 'a piece without the sight geometry');
  const urn = giveTo(scene(), TOKENS(), 'urn', 'bob', T0, SRC);
  assert.ok(urn !== null && urn !== 'same');
  assert.deepEqual(get(urn, 'urn').carrier?.offset, [0, -0.2, 0]);
});

test('placeAt: the thing leaves the hand and goes to the ground point in a short move every page plays', () => {
  const held = giveTo(scene(), TOKENS(), 'core', 'ann', T0, null);
  assert.ok(held !== null && held !== 'same');
  const r = placeAt(held, TOKENS(), 'core', [1, 0, 1], T0 + 100, null);
  assert.ok(r !== null && r !== 'same');
  const core = get(r, 'core');
  assert.equal(core.carrier, undefined);
  assert.deepEqual([core.p, core.ry], [[1, 0, 1], 0]);
  const m = core.motion;
  assert.ok(m);
  assert.equal(m.dur, THROW.PLACE_MS);
  assert.deepEqual(m.left, { kind: 'token', id: 'ann' }, 'the move remembers the hand it left');
  assert.ok(near(m.from.p, get(held, 'core').p), 'from the hand');
  assert.ok(near(poseAt(core, T0 + 100 + THROW.PLACE_MS).p, [1, 0, 1]));
  assert.equal(placeAt(r, TOKENS(), 'core', [1, 0, 1], T0 + 5_000, null), 'same');
});

test('throwTo a point: an arc from the hand to the ground; the length follows the way; the distance is the straight line', () => {
  const held = giveTo(scene(), TOKENS(), 'core', 'ann', T0, null);
  assert.ok(held !== null && held !== 'same');
  const r = throwTo(held, TOKENS(), 'core', { at: [0, 0, 6] }, T0, null, {});
  assert.ok(r !== null && r !== 'same');
  const core = get(r.file, 'core');
  assert.equal(core.carrier, undefined);
  assert.deepEqual(core.p, [0, 0, 6]);
  const m = core.motion;
  assert.ok(m && m.curve === 'arc' && m.apex !== undefined && m.apex > 0);
  assert.equal(m.t0, T0);
  assert.equal(m.dur, throwMs(m.from, m.to));
  assert.deepEqual(m.left, { kind: 'token', id: 'ann' });
  assert.ok(Math.abs(flightMetres(m) - Math.hypot(0.25, 0.85, 5.8)) < 1e-3);
  // the middle of the flight is above the straight line by the apex
  const mid = poseAt(core, T0 + m.dur / 2);
  assert.ok(Math.abs(mid.p[1] - ((m.from.p[1] + m.to.p[1]) / 2 + m.apex)) < 1e-6);
  const pts = flightPoints(m, 8);
  assert.equal(pts.length, 9);
  assert.ok(near(pts[0], m.from.p) && near(pts[8], m.to.p));
  assert.ok(THROW.MS[0] <= m.dur && m.dur <= THROW.MS[1]);
});

test('throwTo a figurine: it flies along the arc, then rides in that hand; things it carries fly with it', () => {
  let f = giveTo(scene(), TOKENS(), 'core', 'ann', T0, null);
  assert.ok(f !== null && f !== 'same');
  const r = throwTo(f, TOKENS(), 'core', { token: 'bob' }, T0, null, { ms: 1_000, apex: 2 });
  assert.ok(r !== null && r !== 'same');
  f = r.file;
  const core = get(f, 'core');
  assert.deepEqual(core.carrier, { kind: 'token', id: 'bob', offset: [0, -0.15, 0], ry: 0 });
  const m = core.motion;
  assert.ok(m && m.dur === 1_000 && m.apex === 2);
  assert.deepEqual(m.to, { p: core.p, ry: core.ry }, 'the arc ends where it rests in the hand');
  const read = readerOf(f, TOKENS(), null);
  // mid-flight the record's own arc decides; after it the hand
  assert.ok(near(objectPoseAt(read, core, T0 + 500)!.p, poseAt(core, T0 + 500).p));
  assert.ok(objectPoseAt(read, core, T0 + 500)!.p[1] > 2, 'high in the air');
  assert.ok(near(middleOf(f, 'core', T0 + 2_000), handPoint({ p: [6, 0, 0], ry: Math.PI / 2 }).o));
  // the invariant keeps the flight while the hand stays
  assert.equal(settle(f, TOKENS(), null).file, f);
  assert.equal(throwTo(f, TOKENS(), 'core', { token: 'bob' }, T0 + 5_000, null, {}), 'same', 'already in that hand');
  // a crate hung under the Core flies with it
  const hung = seat(f, TOKENS(), 'crate', { kind: 'object', id: 'core' }, T0 + 5_000, null, { offset: [0, -1, 0], ry: 0 });
  assert.ok(hung);
  const again = throwTo(hung, TOKENS(), 'core', { at: [0, 0, 9] }, T0 + 6_000, null, { ms: 1_000 });
  assert.ok(again !== null && again !== 'same');
  const r2 = readerOf(again.file, TOKENS(), null);
  const coreMid = objectFrame(r2, 'core', T0 + 6_500)!.o;
  assert.ok(near(objectFrame(r2, 'crate', T0 + 6_500)!.o, [coreMid[0], coreMid[1] - 1, coreMid[2]]));
});

test('undo of a throw plays the arc back, from where it is, into the hand it left', () => {
  const held = giveTo(scene(), TOKENS(), 'core', 'ann', T0, null);
  assert.ok(held !== null && held !== 'same');
  const r = throwTo(held, TOKENS(), 'core', { at: [0, 0, 6] }, T0, null, {});
  assert.ok(r !== null && r !== 'same');
  const back = movedBack(get(held, 'core'), get(r.file, 'core'), T0 + 10_000);
  assert.equal(back.carrier?.id, 'ann');
  assert.ok(back.motion && back.motion.curve === 'arc');
  assert.deepEqual(back.motion.from.p, [0, 0, 6]);
  assert.deepEqual(back.motion.to, { p: back.p, ry: back.ry });
  const read = readerOf({ objects: [back] }, TOKENS(), null);
  assert.ok(objectPoseAt(read, back, T0 + 10_000 + back.motion.dur / 2)!.p[1] > 1.5, 'on its way back through the air');
});

test('the remembered hand is kept by the objects file', () => {
  const held = giveTo(scene(), TOKENS(), 'core', 'ann', T0, null);
  assert.ok(held !== null && held !== 'same');
  const r = throwTo(held, TOKENS(), 'core', { at: [0, 0, 6] }, T0, null, {});
  assert.ok(r !== null && r !== 'same');
  const text = printObjects(r.file);
  const back = parseObjectsFile(JSON.parse(text), 'example');
  assert.ok(back.ok, JSON.stringify(back));
  if (back.ok) assert.deepEqual(get(back.value, 'core').motion, get(r.file, 'core').motion);
});
