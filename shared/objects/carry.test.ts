import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Carrier, ObjectsFile, SceneObject, Token, Vec3 } from '../model.ts';
import type { SightFrame } from '../sight/file.ts';
import type { FrameSource } from '../sight/occluders.ts';
import { PERMISSIVE_HOOKS } from '../hooks.ts';
import { printObjects, printTable } from '../stable-json.ts';
import { createReaders, parseObjectsFile, parseTableFile } from '../validate.ts';
import {
  baseOf, basesOf, board, bottomOf, carrierFrame, carrierMoves, chainOf, CARRY, figuresOn, handPoint, objectFrame, objectPoseAt, onTop, readerOf, seat,
  setDown, settle, tokenFeet, tokenPoseAt, wouldLoop,
} from './carry.ts';
import { carriedPose, frameOfPose, moveObject, offsetOn, onCarrier, poseAt, turnY } from './motion.ts';
import { addObjects } from './rules.ts';

const BOX = { kind: 'shape' as const, shape: { kind: 'parts' as const, parts: [{ kind: 'box' as const, size: [1, 1, 1] as Vec3, at: [0, 0, 0] as Vec3, color: '#777777' }] } };
/** The platform is a piece: pivot at its top middle, a 3 × 3 m slab 0.2 m thick below it. */
const PIVOT: Vec3 = [10, 2, 20];
const FRAMES: SightFrame[] = [{ key: 'platform', origin: PIVOT, min: [-1.5, -0.2, -1.5], max: [1.5, 0, 1.5] }];
const SRC: FrameSource = { origin: [0, 0, 0], frames: new Map(FRAMES.map((f) => [f.key, f])) };
const NORTH = { p: [0, 0, -4.877] as Vec3, ry: 0 };

const empty = (): ObjectsFile => ({ scene: 'example', block: true, seq: 0, objects: [], undo: [], redo: [] });
function scene(): ObjectsFile {
  return addObjects(empty(), [
    { id: 'platform', body: { kind: 'piece' }, name: 'Платформа', p: [0, 0, 0], walk: true },
    // on the top, and on the floor beside the platform
    { body: BOX, name: 'Ящик', p: [10.5, 2, 20.5] },
    { body: BOX, name: 'Бочка', p: [14, 0, 20] },
  ], ['crate', 'barrel'], 100) as ObjectsFile;
}
const token = (id: string, p: Vec3, o: Partial<Token> = {}): Token => ({ id, char: 'c', p, ry: 0, hidden: false, label: null, vitals: null, ...o });
const TOKENS = (): Token[] => [token('ann', [9.5, 2, 19.5]), token('bob', [10.8, 2.05, 21]), token('cid', [10, 0, 23])];
const get = (f: ObjectsFile, id: string) => f.objects.find((o) => o.id === id) as SceneObject;
const near = (a: readonly number[], b: readonly number[], eps = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) <= eps);

test('frames: a child sits at its offset in the carrier\'s turned frame, about the carrier\'s pivot; offsetOn undoes onCarrier', () => {
  assert.ok(near(turnY([0, 0, 1], Math.PI / 2), [1, 0, 0]), 'own +Z turns to +X as three\'s rotation.y');
  const carrier = frameOfPose({ p: [1, 0, 0], ry: Math.PI / 2 }, [10, 2, 20]);
  const child = onCarrier(carrier, [0, 0.5, 2], 0.25);
  assert.ok(near(child.o, [13, 2.5, 20]));
  assert.ok(Math.abs(child.ry - (Math.PI / 2 + 0.25)) < 1e-9);
  assert.deepEqual(offsetOn(carrier, child), { offset: [0, 0.5, 2], ry: 0.25 });
  // the world-pose helper gives the child's record pose from its own base
  const pose = carriedPose(frameOfPose({ p: [1, 0, 0], ry: Math.PI / 2 }, [10, 2, 20]), { offset: [0, 0.5, 2], ry: 0.25 }, [3, 0, 0]);
  assert.ok(near(pose.p, [10, 2.5, 20]));
});

test('handPoint: a fixed point by the feet, to the right, up and forward, turned with the figurine and its surface', () => {
  assert.ok(near(handPoint({ p: [0, 0, 0], ry: 0 }).o, [-0.25, 1, 0.2]));
  assert.ok(near(handPoint({ p: [1, 0, 1], ry: Math.PI / 2 }).o, [1.2, 1, 1.25]));
  // on a ceiling the hand hangs below the feet
  assert.ok(handPoint({ p: [0, 3, 0], ry: 0, up: [0, -1, 0] }).o[1] < 3);
});

test('bases: a shape and a zone from 0, a piece from its pivot; unknown without frames', () => {
  const b = basesOf(SRC);
  assert.deepEqual(baseOf({ id: 'x', body: BOX }, null), [0, 0, 0]);
  assert.deepEqual(baseOf({ id: 'platform', body: { kind: 'piece' } }, b), PIVOT);
  assert.equal(baseOf({ id: 'platform', body: { kind: 'piece' } }, null), null);
  assert.equal(baseOf({ id: 'nothing', body: { kind: 'piece' } }, b), null);
});

test('onTop: within the outline of the top and its height, turned with it; bottomOf the middle of a box\'s bottom', () => {
  const box = FRAMES[0];
  assert.equal(onTop(box, { p: [0, 0, 0], ry: 0 }, 1, [11.4, 2.1, 21.4]), true);
  assert.equal(onTop(box, { p: [0, 0, 0], ry: 0 }, 1, [11.6, 2, 20]), false, 'past the edge');
  assert.equal(onTop(box, { p: [0, 0, 0], ry: 0 }, 1, [10, 2 + CARRY.REACH + 0.01, 20]), false, 'above the reach');
  assert.equal(onTop(box, { p: [0, 0, 0], ry: 0 }, 1, [10, 0, 20]), false, 'under it');
  assert.equal(onTop(box, { p: [0, 0, 0], ry: 0 }, 1, [10, 2 - 0.25, 20]), false, 'a hand below the top is beside a low top, not on it');
  assert.equal(onTop(box, { p: [0, 0, 0], ry: 0 }, 1, [10, 2 - 0.03, 20]), true, 'a few centimetres below counts');
  assert.equal(onTop(box, { p: [0, 0, -4], ry: 0 }, 1, [10, 2, 16.5]), true, 'where it stands now');
  assert.deepEqual(bottomOf({ origin: [0, 0, 0], min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, { p: [10.5, 2, 20.5], ry: 1 }, 1), [10.5, 2, 20.5]);
});

test('board: the figurines and things on the top ride; the journal keeps them seated where they stood; the end pose carries them', () => {
  const f = scene();
  const tokens = TOKENS();
  const b = board(f, tokens, 'platform', 1000, NORTH, SRC);
  assert.ok(b);
  assert.deepEqual(b.ids, ['crate']);
  assert.deepEqual(b.riders, ['ann', 'bob']);
  // seated where they stand now, since the platform rests where the move starts
  const kept = get(b.remembered, 'crate');
  assert.deepEqual([kept.p, kept.carrier], [[10.5, 2, 20.5], { kind: 'object', id: 'platform', offset: [0.5, 0, 0.5], ry: 0, ride: true }]);
  assert.deepEqual(b.tokensWas.map((x) => [x.id, x.was.p, x.was.carrier?.offset]), [['ann', [9.5, 2, 19.5], [-0.5, 0, -0.5]], ['bob', [10.8, 2.05, 21], [0.8, 0.05, 1]]]);
  const moved = b.apply(moveObject(b.remembered, 'platform', NORTH, 1000, { dur: 2000, curve: 'linear' }) as ObjectsFile);
  assert.deepEqual(get(moved, 'crate').p, [10.5, 2, 15.623]);
  assert.deepEqual(get(moved, 'barrel'), get(f, 'barrel'));
  assert.deepEqual(b.tokens.map((x) => x.place.p), [[9.5, 2, 14.623], [10.8, 2.05, 16.123]]);
  // mid-move the passengers stand exactly where the platform has them
  const r = readerOf(moved, tokens.map((t) => {
    const at = b.tokens.find((x) => x.id === t.id);
    return at ? { ...t, ...at.place } : t;
  }), basesOf(SRC));
  for (const at of [0, 1000, 1500, 2000, 3000, 4000]) {
    const platform = poseAt(get(moved, 'platform'), at);
    const crate = objectPoseAt(r, get(moved, 'crate'), at);
    assert.ok(crate && near(crate.p, [10.5 + platform.p[0], 2 + platform.p[1], 20.5 + platform.p[2]]), `crate at ${at}`);
    const ann = tokenPoseAt(r, r.token('ann')!, at);
    assert.ok(ann && near(ann.p, [9.5, 2, 19.5 + platform.p[2]]), `ann at ${at}`);
    assert.equal(carrierMoves(r, get(moved, 'crate').carrier, at), at < 3000);
  }
});

test('board: a turning carrier swings its passengers about its pivot; a stander mid-move counts where the platform is then', () => {
  const f = scene();
  const quarter = { p: [0, 0, 0] as Vec3, ry: Math.PI / 2 };
  const b = board(f, TOKENS(), 'platform', 0, { p: quarter.p, ry: 1.571 }, SRC)!;
  const moved = b.apply(moveObject(b.remembered, 'platform', { p: quarter.p, ry: 1.571 }, 0, { dur: 1000 }) as ObjectsFile);
  // offset (0.5, 0, 0.5) turned by a quarter: (0.5, 0, −0.5)
  assert.ok(near(get(moved, 'crate').p, [10.5, 2, 19.5], 1e-3));
  // the platform half way north: the crate on the floor where the top now is
  const going = moveObject(f, 'platform', NORTH, 0, { dur: 2000, curve: 'linear' }) as ObjectsFile;
  const here = addObjects(going, [{ body: BOX, name: 'Груз', p: [10, 2, 18] }], ['load'], 0) as ObjectsFile;
  const mid = board(here, [], 'platform', 1000, { p: [0, 0, 0], ry: 0 }, SRC)!;
  assert.ok(mid.ids.includes('load'));
  assert.deepEqual(get(mid.remembered, 'load').carrier?.offset, [0, 0, 0.439]);
});

test('board: what rode before and stands there no more is set down; nothing for a top that does not walk or a box the build does not know', () => {
  const f = scene();
  const b = board(f, TOKENS(), 'platform', 0, NORTH, SRC)!;
  const moved = b.apply(moveObject(b.remembered, 'platform', NORTH, 0, { dur: 1000 }) as ObjectsFile);
  // the top no longer holds anything: the link of the crate is dropped by the next move
  const pushed = { ...moved, objects: moved.objects.map((o) => (o.id === 'platform' ? { ...o, walk: false } : o)) };
  const back = board(pushed, [], 'platform', 5000, { p: [0, 0, 0], ry: 0 }, SRC)!;
  assert.deepEqual(back.ids, ['crate']);
  const after = back.apply(pushed);
  assert.equal(get(after, 'crate').carrier, undefined);
  assert.deepEqual(get(after, 'crate').p, [10.5, 2, 15.623], 'set down where its link had it');
  assert.deepEqual(back.riders, []);
  const flat = { ...f, objects: f.objects.map((o) => (o.id === 'platform' ? { ...o, walk: false } : o)) };
  assert.deepEqual(board(flat, TOKENS(), 'platform', 0, NORTH, SRC)!.ids, []);
  assert.equal(board(f, TOKENS(), 'platform', 0, NORTH, { origin: [0, 0, 0], frames: new Map() }), null);
});

test('settle: what a figurine holds stands at its hand; a removed carrier, a gone one or a loop sets it down; a piece of unknown base is left', () => {
  const f = scene();
  const held = seat(f, TOKENS(), 'crate', { kind: 'token', id: 'ann' }, 0, null, { offset: [0, 0, 0], ry: 0 })!;
  assert.deepEqual(get(held, 'crate').p, [9.25, 3, 19.7]);
  const walked = TOKENS().map((t) => (t.id === 'ann' ? { ...t, p: [0, 0, 0] as Vec3 } : t));
  const s = settle(held, walked, null);
  assert.deepEqual(get(s.file, 'crate').p, [-0.25, 1, 0.2]);
  assert.equal(settle(s.file, walked, null).file, s.file, 'settled stays the same file');
  const gone = settle(held, walked.filter((t) => t.id !== 'ann'), null);
  assert.equal(get(gone.file, 'crate').carrier, undefined);
  assert.deepEqual(get(gone.file, 'crate').p, [9.25, 3, 19.7]);
  // a loop written by hand: each carries the other
  const loop: Carrier = { kind: 'object', id: 'barrel', offset: [0, 1, 0], ry: 0 };
  const looped = { ...f, objects: f.objects.map((o) => (o.id === 'crate' ? { ...o, carrier: loop } : o.id === 'barrel' ? { ...o, carrier: { ...loop, id: 'crate' } } : o)) };
  const unlooped = settle(looped, [], null).file;
  assert.ok(unlooped.objects.every((o) => o.carrier === undefined));
  // a piece's chain without frames: nothing to compute, nothing changes
  const onPiece = seat(f, [], 'crate', { kind: 'object', id: 'platform' }, 0, basesOf(SRC))!;
  assert.equal(settle(onPiece, [], null).file, onPiece);
  // a figurine riding on a destroyed platform is set free where it stands
  const riding = [token('ann', [9.5, 2, 19.5], { carrier: { kind: 'object', id: 'platform', offset: [-0.5, 0, -0.5], ry: 0 } })];
  const broken = { ...f, objects: f.objects.map((o) => (o.id === 'platform' ? { ...o, wreck: { at: 0, hpBefore: null, colors: [], pieces: [] } } : o)) };
  assert.deepEqual(settle(broken, riding, basesOf(SRC)).tokens, [{ id: 'ann', place: { p: [9.5, 2, 19.5], ry: 0 } }]);
});

test('seat and setDown; chains, loops and the frames of carried things', () => {
  const f = scene();
  const tokens = TOKENS();
  const held = seat(f, tokens, 'crate', { kind: 'token', id: 'ann' }, 0, null)!;
  assert.deepEqual(get(held, 'crate').p, [10.5, 2, 20.5], 'kept where it stood');
  const on = seat(held, tokens, 'barrel', { kind: 'object', id: 'crate' }, 0, null, { offset: [0, 1, 0] })!;
  const r = readerOf(on, tokens, null);
  assert.deepEqual(chainOf(r, get(on, 'barrel').carrier), [{ kind: 'object', id: 'crate' }, { kind: 'token', id: 'ann' }]);
  assert.equal(wouldLoop(r, { kind: 'object', id: 'barrel' }, { kind: 'object', id: 'crate' }), false);
  assert.equal(wouldLoop(r, { kind: 'object', id: 'crate' }, { kind: 'object', id: 'barrel' }), true);
  assert.equal(wouldLoop(r, { kind: 'token', id: 'ann' }, { kind: 'object', id: 'barrel' }), true);
  assert.ok(near(objectFrame(r, 'barrel', 0)!.o, [10.5, 3, 20.5]));
  const down = setDown(on, tokens, 'crate', 0, null)!;
  assert.equal(get(down, 'crate').carrier, undefined);
  assert.equal(setDown(down, tokens, 'crate', 0, null), down);
});

test('requests: carry names an object or a figurine, or null; an offset and a turn are optional', () => {
  const read = createReaders(PERMISSIVE_HOOKS)['object:set'];
  const op = (o: unknown) => read({ op: o });
  assert.ok(op({ kind: 'carry', id: 'core', by: { kind: 'token', id: 't-rin' } }).ok);
  assert.ok(op({ kind: 'carry', id: 'core', by: { kind: 'object', id: 'platform' }, offset: [0, 0.5, 1], ry: 1.5 }).ok);
  assert.ok(op({ kind: 'carry', id: 'core', by: null }).ok);
  assert.ok(!op({ kind: 'carry', id: 'core' }).ok, 'by is required');
  assert.ok(!op({ kind: 'carry', id: 'core', by: { kind: 'zone', id: 'x' } }).ok);
  assert.ok(!op({ kind: 'carry', id: 'core', by: { kind: 'token', id: 't-rin' }, offset: [0, 1] }).ok);
});

test('files: a carrier and an undo step with figurines round-trip; a carrier of itself or broken is dropped with a warning', () => {
  const held = seat(scene(), TOKENS(), 'crate', { kind: 'token', id: 'ann' }, 0, null, { offset: [0, 0.1, 0], ry: 0.5 })!;
  const withStep: ObjectsFile = {
    ...held,
    undo: [{ label: 'шаг', at: 5, objects: [], tokens: [{ id: 'ann', was: { p: [1, 2, 3], ry: 0, carrier: { kind: 'object', id: 'platform', offset: [0, 0, 0], ry: 0 } } }] }],
  };
  const again = parseObjectsFile(JSON.parse(printObjects(withStep)), 'example');
  assert.ok(again.ok);
  assert.deepEqual(get(again.value, 'crate').carrier, get(held, 'crate').carrier);
  assert.deepEqual(again.value.undo[0].tokens, withStep.undo[0].tokens);
  const raw = JSON.parse(printObjects(held));
  raw.objects.find((o: { id: string }) => o.id === 'crate').carrier = { kind: 'object', id: 'crate', offset: [0, 0, 0], ry: 0 };
  raw.objects.find((o: { id: string }) => o.id === 'barrel').carrier = { kind: 'box', id: 'x' };
  const fixed = parseObjectsFile(raw, 'example');
  assert.ok(fixed.ok);
  assert.equal(get(fixed.value, 'crate').carrier, undefined);
  assert.equal(get(fixed.value, 'barrel').carrier, undefined);
  assert.ok(fixed.warnings.some((w) => w.path.endsWith('/carrier')));
});

test('table files: a token keeps its carrier', () => {
  const t = token('ann', [1, 0, 1], { carrier: { kind: 'object', id: 'platform', offset: [0.5, 0, 0.5], ry: 0 } });
  const r = parseTableFile(JSON.parse(printTable({ scene: 'example', tokens: [t] })), 'example');
  assert.ok(r.ok);
  assert.deepEqual(r.value.tokens[0].carrier, t.carrier);
});

test('figuresOn: the figurines that stand on a top now, riding or not, on a floor only', () => {
  const tokens = [...TOKENS(), token('wall', [10, 2, 20], { up: [1, 0, 0] })];
  const r = readerOf(scene(), tokens, basesOf(SRC));
  assert.deepEqual(figuresOn(get(scene(), 'platform'), SRC, r, tokens, 0), ['ann', 'bob']);
  assert.deepEqual(figuresOn(get(scene(), 'barrel'), SRC, r, tokens, 0), []);
});

test('board: what the GM put on the mover goes with it, walkable or not; a thing he put elsewhere is not boarded by a top', () => {
  const f = scene();
  // a lamp hung under the platform by hand, the crate on its top held in Ann's hand by hand
  const lamp = seat(addObjects(f, [{ body: BOX, name: 'Фонарь', p: [10, 0, 20] }], ['lamp'], 0) as ObjectsFile, [], 'lamp', { kind: 'object', id: 'platform' }, 0, basesOf(SRC), { offset: [0, -1.5, 0] })!;
  const held = seat(lamp, TOKENS(), 'crate', { kind: 'token', id: 'ann' }, 0, basesOf(SRC))!;
  for (const walk of [true, false]) {
    const g = { ...held, objects: held.objects.map((o) => (o.id === 'platform' ? { ...o, walk } : o)) };
    const b = board(g, TOKENS(), 'platform', 0, NORTH, SRC)!;
    assert.ok(b.ids.includes('lamp'), `walk ${walk}: the lamp is journaled`);
    assert.ok(!b.ids.includes('crate'), 'the crate stays in the hand');
    const moved = b.apply(moveObject(b.remembered, 'platform', NORTH, 0, { dur: 1000 }) as ObjectsFile);
    assert.deepEqual(get(moved, 'lamp').carrier, { kind: 'object', id: 'platform', offset: [0, -1.5, 0], ry: 0 });
    assert.deepEqual(get(moved, 'lamp').p, [10, 0.5, 15.123]);
  }
});

test('tokenFeet: a figurine walking a path stands where the path has it at the moment, not at its end', () => {
  const path = { t0: 1000, dur: 1000, segs: [{ kind: 'run' as const, points: [[0, 0, 0], [4, 0, 0]] as Vec3[], up: [0, 1, 0] as Vec3 }] };
  const walker = token('walker', [4, 0, 0], { path });
  const r = readerOf(empty(), [walker], null);
  assert.ok(near(tokenFeet(r, 'walker', 1500)!.o, [2, 0, 0], 1e-6));
  assert.deepEqual(tokenFeet(r, 'walker', 5000)!.o, [4, 0, 0]);
  assert.deepEqual(tokenFeet(r, 'walker', Infinity)!.o, [4, 0, 0], 'at rest: its record');
});

test('board: a declared deck boards and counts only what stands on it, not on the top of the crane above it', () => {
  // a cradle whose box reaches a hook 6 m above the pivot; its deck is the slab at the pivot
  const tall: SightFrame = { key: 'platform', origin: PIVOT, min: [-1.5, -0.2, -1.5], max: [1.5, 6, 1.5], support: { min: [-1.5, -0.2, -1.5], max: [1.5, 0, 1.5] } };
  const src: FrameSource = { origin: [0, 0, 0], frames: new Map([[tall.key, tall]]) };
  const f = scene();
  const tokens = [...TOKENS(), token('dan', [10, 8, 20])];
  const b = board(f, tokens, 'platform', 1000, NORTH, src)!;
  assert.deepEqual(b.riders, ['ann', 'bob'], 'the deck boards; a figurine on the hook does not');
  assert.ok(b.ids.includes('crate'), 'a thing on the deck rides');
  const r = readerOf(f, tokens, basesOf(src));
  assert.deepEqual(figuresOn(get(f, 'platform'), src, r, tokens, 1000), ['ann', 'bob']);
  // without the deck the whole box is the top: nobody at deck height boards
  const plain: FrameSource = { origin: [0, 0, 0], frames: new Map([['platform', { ...tall, support: undefined }]]) };
  assert.deepEqual(board(f, tokens, 'platform', 1000, NORTH, plain)!.riders, ['dan']);
});

test("a flat picture (a standee) turns its hand to the camera, and what it holds points out of its side", () => {
  const t = { id: 'ilya', p: [0, 0, 0] as Vec3, ry: 0.4 };
  const base = { object: () => undefined, token: (id: string) => (id === 'ilya' ? t : undefined), bases: null };
  const plain = carrierFrame(base, { kind: 'token', id: 'ilya' }, 0);
  assert.ok(plain && Math.abs(plain.ry - 0.4) < 1e-9);
  // the camera looks from +Z: the picture faces it, its right hand on the screen's left (−X), the barrel further left
  const card = carrierFrame({ ...base, card: () => 0 }, { kind: 'token', id: 'ilya' }, 0);
  assert.ok(card && near(card.o, [-0.25, 1, 0.2]));
  assert.ok(card && Math.abs(card.ry - Math.PI) < 1e-9);
  // a figure in the round keeps its own facing
  const round = carrierFrame({ ...base, card: () => null }, { kind: 'token', id: 'ilya' }, 0);
  assert.ok(round && Math.abs(round.ry - 0.4) < 1e-9);
});
