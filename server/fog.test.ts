// The fog's sight state on the server: a scripted walk through two rooms with expected verdicts, ghosts, met
// figurines and explored cells; a door; a path ridden by the ticker; carried things; a blind figurine; the switch;
// a restart that keeps the memory.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { Mech, SceneObject, Vec3 } from '../shared/model.ts';
import type { Notice } from '../shared/protocol.ts';
import { defaultSettings } from '../shared/model.ts';
import type { SightFrame } from '../shared/sight/file.ts';
import { occludersOf, splittersOf } from '../shared/sight/occluders.ts';
import { createSight } from '../shared/sight/sight.ts';
import { cellKey } from '../shared/sight/cells.ts';
import type { Actor } from '../shared/view.ts';
import { bitCount, hasBit } from './fog-cells.ts';
import { twoRooms } from './fog-testkit.ts';
import { sceneKit } from '../shared/sight/testkit.ts';
import { decodeFog, encodeFog } from './fog-store.ts';
import { cellsIdOf, keepsSight, openFog, viewerChars } from './fog.ts';
import { sweep, sweepTrail, TRAIL_EYES, walked } from './fog-walk.ts';
import { openCells } from './fog-worker.ts';
import type { CellLink } from './fog-worker.ts';
import type { FromCells, ToCells } from './fog-cells.ts';
import type { Fog, FogSides } from './fog.ts';
import { record } from './objects-testkit.ts';
import { emptyTouched } from './ops.ts';
import type { Touched } from './ops.ts';
import type { Occluders, SightScene } from './sight.ts';
import { fakeClock, makeChar, makeToken, removeScratch, scratch } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';
import { withState } from '../shared/objects/mech.ts';

// The fog's own deadlines keep no process awake, and Node 22 cancels a test, and all after it, once nothing does.
const awake = setInterval(() => {}, 1_000);
after(() => {
  clearInterval(awake);
  removeScratch();
});

const MIO: Actor = { role: 'player', name: 'Мио', key: 'мио' };
const KATYA: Actor = { role: 'player', name: 'Катя', key: 'катя' };
const GM: Actor = { role: 'gm' };
const WATCHER: Actor = { role: 'spectator' };

const DOOR_MECH: Mech = { kind: 'door', hinge: [0, -0.5], angle: 1.5 };
const FRAMES: SightFrame[] = [{ key: 'door', origin: [5, 0, 2.5], min: [-0.1, 0, -0.5], max: [0.1, 2.2, 0.5], mech: DOOR_MECH }];
const TRIS = twoRooms();

/** A sight store over a fixed geometry whose occluders and splitters follow the world, as server/sight.ts does. */
function fakeSight(w: World, opts: { geometry?: boolean } = {}) {
  let has = opts.geometry ?? true;
  const scene: SightScene = {
    hash: 'rooms', triangles: TRIS, frames: new Map(FRAMES.map((f) => [f.key, f])),
    geometry: { mesh: { vertices: new Float32Array(0), indices: new Uint32Array(0), solids: new Uint32Array(0) } as never, origin: [0, 0, 0], frames: FRAMES, parts: [{ id: 'west', min: [-1, -1, -1], max: [5, 4, 6] }] },
  };
  let occ: Occluders = { rev: 0, boxes: [], splitters: [] };
  let key = '';
  const listeners = new Set<(what: 'geometry' | 'occluders') => void>();
  const refresh = () => {
    const src = { origin: [0, 0, 0] as Vec3, frames: scene.frames };
    const boxes = occludersOf(w.objects(), src), splitters = splittersOf(w.objects(), src);
    const k = JSON.stringify([boxes, splitters]);
    if (k === key) return;
    key = k;
    occ = { rev: occ.rev + 1, boxes, splitters };
    for (const fn of listeners) fn('occluders');
  };
  refresh();
  return {
    current: () => (has ? scene : null),
    held: () => scene,
    occluders: () => occ,
    onChange(fn: (what: 'geometry' | 'occluders') => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    refresh,
    setGeometry(on: boolean) {
      has = on;
      for (const fn of listeners) fn('geometry');
    },
  };
}

interface Rig { w: World; fog: Fog; clock: ReturnType<typeof fakeClock>; sight: ReturnType<typeof fakeSight>; notices: Notice[]; file: string; dir: string }

/** Ilya (Мио) in room A, Akira (Катя) and the shade (an NPC) in room B behind the wall, the door open. */
function rig(o: { dir?: string; fog?: boolean; geometry?: boolean; door?: 'open' | 'closed'; tickMs?: number; thread?: boolean; cellsLink?: (thread: boolean) => CellLink; packMs?: number; blindMs?: number; flat?: boolean; stableMs?: number; answerMs?: number; retryMs?: number; reopenMs?: number; log?: (line: string) => void } = {}): Rig {
  const clock = fakeClock();
  const w = memoryWorld({
    chars: [
      makeChar('ilya', { kind: 'pc', owner: 'Мио', name: 'Илья' }),
      makeChar('akira', { kind: 'pc', owner: 'Катя', name: 'Акира' }),
      makeChar('shade', { kind: 'npc', owner: null, name: 'Тень' }),
    ],
    tokens: [
      makeToken('t-ilya', 'ilya', { p: [1, 0, 1] }),
      makeToken('t-akira', 'akira', { p: [9, 0, 0.8] }),
      makeToken('t-shade', 'shade', { p: [6, 0, 4.5] }),
    ],
    campaign: { ...defaultSettings(), ...(o.fog === false ? {} : { fog: true }) },
    clock: () => clock.now(),
  });
  const door = record('door', { body: { kind: 'piece' }, mech: DOOR_MECH, state: { v: o.door ?? 'open', from: o.door ?? 'open', since: 0 } });
  w.setEnv({ ...w.env, objects: [door] }, ['door']);
  const sight = fakeSight(w, { geometry: o.geometry });
  const dir = o.dir ?? scratch('fog');
  fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true });
  const notices: Notice[] = [];
  const file = path.join(dir, 'fog', 'example.bin');
  const fog = openFog({
    world: w, sight, file, tmpDir: path.join(dir, 'tmp'), log: o.log ?? (() => {}), notice: (n) => notices.push(n), clock: () => clock.now(),
    thread: o.thread ?? false, saveMs: 20, tickMs: o.tickMs ?? 10, cellsLink: o.cellsLink, packMs: o.packMs, blindMs: o.blindMs, flat: o.flat, stableMs: o.stableMs, answerMs: o.answerMs, retryMs: o.retryMs, reopenMs: o.reopenMs,
  });
  return { w, fog, clock, sight, notices, file, dir };
}

const touchedTokens = (...ids: string[]): Touched => ({ ...emptyTouched(), tokens: new Set(ids) });

/** A move as the session runs it: the world first, then the fog. */
function moveTo(r: Rig, id: string, p: Vec3, final = true) {
  const t = r.w.token(id)!;
  r.w.putToken({ ...t, p }, { positionOnly: true, final });
  return r.fog.move(id, final, r.clock.now());
}

/** The table the fog builds: the door's closed box splits the cells whatever state it is in. */
const SPLIT = splittersOf([record('door', { body: { kind: 'piece' }, mech: DOOR_MECH, state: { v: 'open', from: 'open', since: 0 } })], { origin: [0, 0, 0], frames: new Map(FRAMES.map((f) => [f.key, f])) });
const sightOf = createSight(TRIS, { splitters: SPLIT });
const cellAt = (p: Vec3) => sightOf.cellOf(p, [0, 1, 0]);

describe('the fog of war on the server: sight per character', () => {
  test('the defaults of the owner’s questions live in one place each', () => {
    assert.equal(keepsSight(makeChar('a', { kind: 'pc', owner: null })), true);
    assert.equal(keepsSight(makeChar('b', { kind: 'npc', owner: null })), false);
    assert.equal(keepsSight(makeChar('c', { kind: 'npc', owner: 'Мио' })), true);
    const list = [makeChar('ilya', { kind: 'pc', owner: 'Мио' }), makeChar('x', { kind: 'pc', owner: 'Катя' })];
    assert.deepEqual(viewerChars(MIO, list), ['ilya']);
    assert.deepEqual(viewerChars(WATCHER, list), [], 'a watcher without a character sees through nobody');
    // a drag through the wall: only the end counts; along the open floor: samples every metre
    assert.deepEqual(sweep(sightOf, [1, 0, 1], [9, 0, 1]), []);
    assert.equal(sweep(sightOf, [1, 0, 2.5], [9, 0, 2.5]).length, 7);
    assert.equal(sweep(sightOf, [0.5, 0, 2.5], [9.5, 0, 2.5]).length, 8);
    // led by hand from one room to the other through the doorway, where the straight line crosses the wall
    const led = sweepTrail(sightOf, [1, 0, 1], [[2, 0, 2.5], [4, 0, 2.5], [6, 0, 2.5], [8, 0, 1.5]], [9, 0, 1]);
    assert.ok(led.some((e) => e[0] > 7) && led.length > 6, JSON.stringify(led));
    // the hand passes over the wall and comes back: the other room was not walked
    const over = sweepTrail(sightOf, [1, 0, 1], [[3, 0, 1], [6, 0, 1], [8, 0, 1], [4, 0, 1]], [3, 0, 0.8]);
    assert.ok(over.length > 0 && over.every((e) => e[0] < 5), JSON.stringify(over));
    const long = Array.from({ length: 48 }, (_, i): Vec3 => [1 + (i % 2) * 2, 0, 1]);
    assert.equal(sweepTrail(sightOf, [1, 0, 1], long, [1, 0, 1]).length, TRAIL_EYES);
  });

  test('a way the hand led is walked straight, along its spots or by a short way round; through a wall it is not', () => {
    const shut = createSight(twoRooms(true));
    assert.equal(walked(sightOf, [1, 0, 1], [], [4, 0, 4]), true);
    assert.equal(walked(sightOf, [1, 0, 1], [], [9, 0, 1]), true, 'the doorway is a step aside');
    assert.equal(walked(shut, [1, 0, 1], [], [9, 0, 1]), false);
    assert.equal(walked(shut, [1, 0, 1], [[3, 0, 1], [6, 0, 1]], [9, 0, 1]), false);
    assert.equal(walked(shut, [1, 0, 1], [[3, 0, 1], [6, 0, 1]], [4, 0, 1]), true, 'the hand came back');
    // a long wall between: the way round is too long unless the hand went it
    const k = sceneKit();
    k.box([-10, -0.2, -10], [10, 0, 10], 1);
    k.box([-0.1, 0, -10], [0.1, 3, 7]);
    k.box([4, 0, 0], [5, 3, 1]);
    const yard = createSight(k.triangles());
    assert.equal(walked(yard, [-2, 0, -5], [], [2, 0, -5]), false);
    assert.equal(walked(yard, [-2, 0, -5], [[-2, 0, 2], [-2, 0, 8], [2, 0, 8], [2, 0, 1]], [2, 0, -5]), true);
    assert.equal(walked(yard, [3, 0, 0.5], [], [6, 0, 0.5]), true, 'round a pillar');
    assert.equal(walked(yard, [3, 0, 0.5], [], [4.5, 0, 0.5]), false, 'into a pillar');
    assert.equal(walked(yard, [4.5, 0, 0.5], [], [6, 0, 0.5]), true, 'out of one nothing can be told');
  });

  test('over a doorstep and up a flight one walks, through a wall, a shut door and a window one does not, with spots of the drag and without', () => {
    const k = sceneKit();
    k.box([-10, -0.2, -10], [10, 0, 10], 1);
    // a wall along x: a doorway from 2 to 4 with a doorstep before it, a window from 7 to 8.5
    for (const [a, b] of [[[-20, 0], [2, 3]], [[4, 0], [7, 3]], [[8.5, 0], [20, 3]], [[2, 2.4], [4, 3]], [[7, 0], [8.5, 0.9]], [[7, 2.1], [8.5, 3]]]) k.box([a[0], a[1], 5], [b[0], b[1], 5.2]);
    k.box([2, 0, 5], [4, 0.12, 5.9]);
    // a flight of 16 steps against the left side, up to a deck, and a counter
    for (let i = 0; i < 16; i++) k.box([-9, 0, 2 - (i + 1) * 0.35], [-7.5, (i + 1) * 0.2, 2 - i * 0.35]);
    k.box([-9, 3, -9], [0, 3.2, -3.6]);
    k.box([4, 0, -2.7], [8, 1.1, -2.4]);
    const house = createSight(k.triangles());
    const shut = createSight(k.triangles(), { occluders: [{ id: 'door', center: [3, 1.2, 5.1], half: [1, 1.2, 0.05] }] });
    const floor = (x: number, z: number) => (x > 2 && x < 4 && z > 5 && z < 5.9 ? 0.12 : x < -7.5 && z < 2 ? Math.min(3.2, Math.ceil((2 - z) / 0.35 - 1e-9) * 0.2) : 0);
    /** Led straight from a to b with `n` spots on the way, each on the floor there. */
    const led = (core: typeof house, a: Vec3, b: Vec3, n: number) => {
      const spots = Array.from({ length: n }, (_, i): Vec3 => {
        const [x, z] = [0, 2].map((c) => a[c] + ((b[c] - a[c]) * (i + 1)) / (n + 1));
        return [x, floor(x, z), z];
      });
      return walked(core, a, spots, b);
    };
    for (const n of [0, 1, 2, 3, 5, 8]) {
      for (const [x0, x1, z] of [[2.6, 3.4, 1], [3.3, 2.7, 3], [3, 3, 4]]) {
        const [yard, hall]: Vec3[] = [[x0, 0, 8], [x1, 0, z]];
        assert.equal(led(house, yard, hall, n), true, `in, ${n} spots, to ${z}`);
        assert.equal(led(house, hall, yard, n), true, `out, ${n} spots, from ${z}`);
        assert.equal(led(shut, yard, hall, n), false, `the door is shut, ${n} spots`);
      }
      assert.equal(led(house, [-8.2, 0, 3], [-8.2, 3.2, -5], n), true, `up, ${n} spots`);
      assert.equal(led(house, [-8.2, 3.2, -5], [-8.2, 0, 3], n), true, `down, ${n} spots`);
      assert.equal(led(house, [-3, 0, 7], [-3, 0, 3], n), false, `the wall, ${n} spots`);
      assert.equal(led(house, [7.7, 0, 7], [7.7, 0, 3], n), false, `the window, ${n} spots`);
      assert.equal(led(house, [6, 0, -4], [6, 0, -1], n), true, `over the counter, ${n} spots`);
    }
    // a steep flight through a deck: between two spots the line runs under the landing
    for (let i = 0; i < 16; i++) k.box([-0.7, 0, 20 - (i + 1) * 0.3], [0.7, (i + 1) * 0.2, 20 - i * 0.3]);
    k.box([-0.7, 3, 10], [0.7, 3.2, 15.2]);
    const steep = createSight(k.triangles());
    for (const n of [0, 1, 2, 3, 5, 8]) {
      for (const [a, b] of [[21, 14.4], [14.4, 21]]) {
        const spot = (z: number): Vec3 => [0, z < 20 ? Math.min(3.2, Math.ceil((20 - z) / 0.3 - 1e-9) * 0.2) : 0, z];
        assert.equal(walked(steep, spot(a), Array.from({ length: n }, (_, i) => spot(a + ((b - a) * (i + 1)) / (n + 1))), spot(b)), true, `a landing, ${n} spots, from ${a}`);
      }
    }
    assert.equal(walked(house, [-4, 0, -6], [], [-4, 3.2, -6]), false, 'nor through a floor');
    assert.ok(sweepTrail(house, [3, 0, 8], [[3, 0.12, 5.5]], [3, 0, 2]).some((e) => e[2] < 5), 'what the hall shows on the way is seen');
  });

  test('a partition over the eyes and a window of any size are not walked through, from any spot before them; a tall doorway and a table under a ceiling are', () => {
    /** A floor, a ceiling when asked, and a barrier across it at z 5 of the boxes [y0, y1]. */
    const across = (bands: ReadonlyArray<readonly [number, number]>, thick: number, ceiling = true, x: readonly [number, number] = [-20, 20]) => {
      const k = sceneKit();
      k.box([-20, -0.2, -20], [20, 0, 20], 1);
      for (const [y0, y1] of bands) k.box([x[0], y0, 5], [x[1], y1, 5 + thick]);
      if (ceiling) k.box([-20, 3, -20], [20, 3.2, 20]);
      return createSight(k.triangles());
    };
    /** From where before the barrier a straight move of 3 m comes across. */
    const through = (core: ReturnType<typeof across>): number[] =>
      Array.from({ length: 34 }, (_, i) => +(5.3 + i * 0.05).toFixed(2)).filter((z) => walked(core, [0, 0, z], [], [0, 0, z - 3]));
    for (const [h, thick] of [[1.65, 0.2], [1.8, 0.2], [2, 0.05], [2.05, 0.05]] as const) {
      const core = across([[0, h]], thick, false);
      assert.deepEqual(through(core), [], `a partition ${h} high`);
      assert.deepEqual(sweep(core, [0, 0, 6.8], [0, 0, 3.8]).filter((e) => e[1] > 1.61), [], 'no eye of the way hangs in the air');
    }
    for (const [sill, top, thick] of [[0.55, 2.1, 0.05], [0.6, 2.1, 0.2], [0.8, 2.1, 0.2], [0.9, 2.1, 0.05], [1, 2.4, 0.2], [0.7, 2.7, 0.2]] as const) {
      assert.deepEqual(through(across([[0, sill], [top, 3]], thick)), [], `a window from ${sill} to ${top}`);
    }
    assert.equal(through(across([[2.4, 3]], 0.2)).length, 34, 'a doorway 2.4 high');
    assert.equal(through(across([[0, 0.12], [2.4, 3]], 0.2)).length, 34, 'and one with a doorstep');
    assert.equal(through(across([[0, 0.8]], 0.6)).length > 20, true, 'a counter to climb over');
  });

  test('a memory kept and brought back forgets what was learned since, through a new table of cells too', async () => {
    for (const thread of [false, true]) {
      const r = rig({ door: 'closed', thread });
      await r.fog.settled();
      const before: number[] = [...idsIn(r.fog.cells(MIO)!.explored)];
      const kept = r.fog.keep('ilya')!;
      moveTo(r, 't-ilya', [9, 0, 1]);
      assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
      await r.fog.settled();
      assert.ok(seenIn(r.fog.cells(MIO)!.explored, cellAt([9, 0, 0.5])));
      // the geometry goes and comes: the cells are built anew, and the kept ones with them
      r.sight.setGeometry(false);
      r.sight.setGeometry(true);
      await r.fog.settled();
      moveTo(r, 't-ilya', [1, 0, 1]);
      assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
      assert.equal(r.fog.back(kept), true);
      assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'none');
      assert.equal(r.fog.met(MIO, 't-shade'), false);
      assert.equal(r.fog.met(MIO, 't-ilya'), true);
      await r.fog.settled();
      assert.deepEqual(idsIn(r.fog.cells(MIO)!.explored), before);
      // and the cells' own memory went back, not the mirror alone
      moveTo(r, 't-ilya', [1, 0, 1.01]);
      await r.fog.flush();
      assert.equal(decodeFog(fs.readFileSync(r.file)).chars.find((c) => c.id === 'ilya')!.explored.length < before.length * 1.2, true);
      assert.equal(r.fog.back(kept), false, 'once');
      const again = r.fog.keep('ilya')!;
      r.fog.reset('ilya');
      assert.equal(r.fog.back(again), false, 'a reset leaves nothing to go back to');
      await r.fog.close();
    }
  });

  test('a scripted walk: verdicts, met figurines, ghosts, explored cells', async () => {
    const r = rig();
    await r.fog.settled();
    const { fog } = r;
    assert.equal(fog.on(), true);
    assert.equal(fog.status().cells, 'ready');
    // Ilya in the corner of room A: his own figurine, nobody in room B
    assert.equal(fog.verdict(MIO, 't:t-ilya'), 'live');
    assert.equal(fog.verdict(MIO, 't:t-shade'), 'none');
    assert.equal(fog.verdict(MIO, 't:t-akira'), 'none');
    assert.equal(fog.verdict(KATYA, 't:t-akira'), 'live', 'the owner always');
    assert.equal(fog.verdict(GM, 't:t-shade'), 'live');
    assert.equal(fog.verdict(WATCHER, 't:t-ilya'), 'none');
    assert.equal(fog.met(MIO, 't-shade'), false);
    const start = fog.cells(MIO)!;
    assert.ok(start.visible.includes(cellAt([2, 0, 2])));
    assert.ok(!start.visible.includes(cellAt([9, 0, 0.5])));
    assert.deepEqual(start.parts.visible, ['west']);
    assert.equal(fog.cells(GM), null);

    // to the doorway in one move: room B opens, the shade and Akira are met; the way there is explored
    const t1 = moveTo(r, 't-ilya', [5, 0, 2.5]);
    assert.ok(t1.tokens.has('t-shade') && t1.tokens.has('t-akira'));
    assert.equal(fog.verdict(MIO, 't:t-shade'), 'live');
    assert.equal(fog.verdict(MIO, 't:t-akira'), 'live');
    assert.equal(fog.met(MIO, 't-shade'), true);
    await fog.settled();
    const door = fog.cells(MIO)!;
    assert.ok(door.visible.includes(cellAt([9, 0, 0.5])));
    assert.ok(door.rev > start.rev);
    assert.ok(seenIn(door.explored, cellAt([2, 0, 2])), 'explored stays');

    // back to the corner: they stay as ghosts where they were last seen
    moveTo(r, 't-ilya', [1, 0, 1]);
    assert.equal(fog.verdict(MIO, 't:t-shade'), 'ghost');
    const g = fog.ghost(MIO, 't:t-shade')!;
    assert.deepEqual((g.view as { p: Vec3 }).p, [6, 0, 4.5]);
    await fog.settled();
    const back = fog.cells(MIO)!;
    assert.ok(!back.visible.includes(cellAt([9, 0, 0.5])));
    assert.ok(seenIn(back.explored, cellAt([9, 0, 0.5])), 'room B stays explored');
    assert.deepEqual(back.parts.explored, ['west']);

    // the shade walks into room A, in sight: live again, the ghost is gone
    moveTo(r, 't-shade', [3, 0, 2], false);
    assert.equal(fog.verdict(MIO, 't:t-shade'), 'live', 'a drag frame changes it as a target');
    assert.equal(fog.ghost(MIO, 't:t-shade'), null);
    // and walks out of sight while watched: its old place is seen empty, so no ghost stays
    moveTo(r, 't-shade', [6, 0, 4.5]);
    assert.equal(fog.verdict(MIO, 't:t-shade'), 'none');

    // Akira leaves the table while unseen: her ghost stays until Ilya sees the place empty
    r.w.dropToken('t-akira');
    fog.update(touchedTokens('t-akira'), r.clock.now());
    assert.equal(fog.verdict(MIO, 't:t-akira'), 'ghost');
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    assert.equal(fog.verdict(MIO, 't:t-akira'), 'none', 'the place is seen empty');
    assert.equal(fog.met(MIO, 't-akira'), false, 'a figurine gone from the table is forgotten with its ghost');
    await fog.close();
  });

  test('a drag frame moves no eyes; a move explores the way unless it crossed a wall', async () => {
    const r = rig();
    await r.fog.settled();
    const ids = (eye: Vec3) => [...sightOf.visibleCells(eye)];
    const before = r.fog.cells(MIO)!.explored.slice();
    assert.deepEqual(idsIn(before), ids([1, 1.6, 1]));
    moveTo(r, 't-ilya', [9, 0, 4], false);
    assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'none', 'the eyes stay where the drag began');
    await r.fog.settled();
    assert.deepEqual([...r.fog.cells(MIO)!.explored], [...before]);
    // the final move crosses the wall: only its end adds
    moveTo(r, 't-ilya', [9, 0, 1]);
    await r.fog.settled();
    assert.deepEqual(idsIn(r.fog.cells(MIO)!.explored), [...new Set([...ids([1, 1.6, 1]), ...ids([9, 1.6, 1])])].sort((x, y) => x - y));
    // back along the open line through the doorway: every metre of the way adds
    moveTo(r, 't-ilya', [9, 0, 2.5]);
    moveTo(r, 't-ilya', [0.5, 0, 2.5]);
    await r.fog.settled();
    const got = new Set(idsIn(r.fog.cells(MIO)!.explored));
    const way = sweep(sightOf, [9, 0, 2.5], [0.5, 0, 2.5]);
    assert.equal(way.length, 8);
    for (const eye of way) for (const i of ids(eye)) assert.ok(got.has(i), `cell ${i} seen from ${eye} not explored`);
    await r.fog.close();
  });

  test('a door that closes hides what is behind it; the cells are cut at it', async () => {
    const r = rig();
    await r.fog.settled();
    const openId = cellsIdOf('rooms', splittersOf([...r.w.objects()], { origin: [0, 0, 0], frames: new Map(FRAMES.map((f) => [f.key, f])) }));
    assert.ok(openId.length === 16);
    moveTo(r, 't-ilya', [4.7, 0, 2.5]);
    moveTo(r, 't-akira', [9, 0, 2.5]);
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'live');
    // the GM closes the door: the world changes, the store's occluders follow, then the fog
    const door = r.w.object('door')!;
    r.w.setEnv({ ...r.w.env, objects: [withState(door, { v: 'closed', from: 'open', since: r.clock.now() })] }, ['door']);
    r.sight.refresh();
    const t = r.fog.update({ ...emptyTouched(), objects: new Set(['door']) }, r.clock.now());
    assert.ok(t.tokens.has('t-akira'));
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'ghost');
    assert.equal(r.fog.seesPoint(MIO, [8, 1, 4]), false);
    assert.equal(r.fog.seesPoint(MIO, [1, 1, 4]), true);
    await r.fog.settled();
    assert.ok(!r.fog.cells(MIO)!.visible.includes(cellAt([9, 0, 0.5])));
    await r.fog.close();
  });

  test('a door record moved while running: a new table, explored space carried over, the old door’s voxels unseen meanwhile', async () => {
    const r = rig();
    await r.fog.settled();
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    await r.fog.settled();
    const before = r.fog.cells(MIO)!;
    const id0 = before.cellsId;
    // the GM shifts the door half a metre: its closed box, a splitter, moves
    const door = r.w.object('door')!;
    r.w.setEnv({ ...r.w.env, objects: [{ ...door, p: [0, 0, 0.5] }] }, ['door']);
    r.sight.refresh();
    r.fog.update({ ...emptyTouched(), objects: new Set(['door']) }, r.clock.now());
    const during = r.fog.cells(MIO)!;
    assert.equal(during.cellsId, id0, 'the old table until the new one is built');
    assert.ok(during.visible.length < before.visible.length, 'cells by the door count as unseen meanwhile');
    await r.fog.settled();
    const after = r.fog.cells(MIO)!;
    assert.notEqual(after.cellsId, id0);
    const n0 = before.explored.reduce((a, b) => a + popcount(b), 0), n1 = after.explored.reduce((a, b) => a + popcount(b), 0);
    assert.ok(n1 > n0 * 0.95 && n1 <= n0 + 10, `explored ${n1} after, ${n0} before`);
    await r.fog.close();
  });

  test('a figurine on a path is followed by the ticker, its eyes and as a target', async () => {
    const r = rig({ tickMs: 5 });
    await r.fog.settled();
    // the shade runs from room B through the doorway into room A, along a path of 4 s
    const t = r.w.token('t-shade')!;
    const segs = [{ kind: 'run' as const, points: [[6, 0, 4.5], [5.5, 0, 2.5], [2, 0, 2.5]] as Vec3[], up: [0, 1, 0] as Vec3 }];
    const t0 = r.clock.now();
    r.w.putToken({ ...t, p: [2, 0, 2.5], path: { t0, dur: 4000, segs } }, { positionOnly: true, final: true });
    const changes: string[][] = [];
    r.fog.onChange((c) => changes.push([...c.tokens]));
    r.fog.move('t-shade', true, t0);
    assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'none', 'it starts behind the wall, though its record says the end');
    r.clock.advance(3900);
    await waitFor(() => r.fog.verdict(MIO, 't:t-shade') === 'live');
    assert.ok(changes.some((c) => c.includes('t-shade')));
    r.clock.advance(1000);
    await waitFor(() => r.fog.stats().ticks > 1);
    await new Promise((res) => setTimeout(res, 40));
    const ticks = r.fog.stats().ticks;
    await new Promise((res) => setTimeout(res, 40));
    assert.equal(r.fog.stats().ticks, ticks, 'the ticker stops when nothing moves');
    await r.fog.close();
  });

  test('a thing in a hand takes its holder’s verdict; a figurine inside a wall is blind and the GM is told', async () => {
    const r = rig();
    await r.fog.settled();
    const lamp: SceneObject = record('lamp', { p: [0, 0, 0], carrier: { kind: 'token', id: 't-shade', offset: [0, 0, 0], ry: 0 } });
    r.w.setEnv({ ...r.w.env, objects: [...r.w.env.objects, lamp] }, ['lamp']);
    r.fog.update({ ...emptyTouched(), objects: new Set(['lamp']) }, r.clock.now());
    assert.equal(r.fog.verdict(MIO, 'o:lamp'), 'none');
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    assert.equal(r.fog.verdict(MIO, 'o:lamp'), 'live');

    moveTo(r, 't-akira', [5, 0, 1]);
    assert.ok(r.notices.some((n) => n.code === 'fog' && /Акира/.test(n.text)), JSON.stringify(r.notices));
    assert.deepEqual(r.fog.status().blind.map((b) => b.token), ['t-akira']);
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'none', 'nobody sees a figurine inside a wall');
    assert.equal(r.fog.verdict(KATYA, 't:t-akira'), 'live', 'its owner still does');
    await r.fog.close();
  });

  test('off: everything live and nothing kept; on without geometry: fail closed with a notice', async () => {
    const off = rig({ fog: false });
    assert.equal(off.fog.on(), false);
    assert.equal(off.fog.verdict(MIO, 't:t-shade'), 'live');
    assert.equal(off.fog.cells(MIO), null);
    assert.equal(off.fog.status().cells, 'off');
    moveTo(off, 't-ilya', [5, 0, 2.5]);
    await off.fog.flush();
    assert.equal(fs.existsSync(off.file), false, 'no memory file while off');
    // the GM switches it on
    off.w.setCampaign({ ...off.w.campaign, fog: true });
    off.fog.update({ ...emptyTouched(), campaign: true }, off.clock.now());
    await off.fog.settled();
    assert.equal(off.fog.on(), true);
    assert.equal(off.fog.verdict(MIO, 't:t-shade'), 'live', 'Ilya stands in the doorway');
    await off.fog.close();

    // a flat map has none and wants none: nobody is told
    const flat = rig({ geometry: false, blindMs: 300, flat: true });
    const blind = rig({ geometry: false, blindMs: 300 });
    await blind.fog.settled();
    assert.equal(blind.fog.verdict(MIO, 't:t-shade'), 'none');
    assert.equal(blind.fog.verdict(MIO, 't:t-ilya'), 'live');
    assert.equal(blind.fog.status().cells, 'none');
    const toldBlind = () => blind.notices.filter((n) => n.code === 'fog' && /стен этой сцены стол ещё не знает/.test(n.text)).length;
    assert.equal(toldBlind(), 0, 'the page of the GM may be sending it right now');
    await new Promise((res) => setTimeout(res, 600));
    assert.equal(toldBlind(), 1, 'nothing came in a while: the GM is told, once');
    assert.deepEqual(flat.notices, []);
    await flat.fog.close();
    // the geometry comes, then goes again: every verdict is told as changed when it fails closed
    blind.sight.setGeometry(true);
    await new Promise((res) => setImmediate(res));
    await blind.fog.settled();
    assert.equal(blind.fog.status().cells, 'ready');
    const told: string[][] = [];
    blind.fog.onChange((c) => told.push([...c.tokens].sort()));
    blind.sight.setGeometry(false);
    await new Promise((res) => setImmediate(res));
    assert.deepEqual(told.at(-1), ['t-akira', 't-ilya', 't-shade']);
    assert.equal(blind.fog.status().cells, 'none');
    blind.sight.setGeometry(true);
    await new Promise((res) => setImmediate(res));
    await blind.fog.settled();
    assert.equal(blind.fog.status().cells, 'ready');
    assert.equal(blind.fog.verdict(MIO, 't:t-shade'), 'none');
    // the same geometry back after the gap: the cells resume and exploring goes on
    assert.ok(blind.fog.cells(MIO)!.visible.length > 0, 'cells seen again after the gap');
    const before = idsIn(blind.fog.cells(MIO)!.explored).length;
    moveTo(blind, 't-ilya', [9, 0, 4]);
    await blind.fog.settled();
    assert.ok(blind.fog.cells(MIO)!.visible.includes(cellAt([9, 0, 0.5])));
    assert.ok(idsIn(blind.fog.cells(MIO)!.explored).length > before, 'explored grows after the gap');
    await new Promise((res) => setTimeout(res, 400));
    assert.equal(toldBlind(), 1, 'a gap that closed at once is not told');
    await blind.fog.close();
  });

  test('a restart keeps explored space, ghosts and met figurines; a new table keeps explored space', async () => {
    const dir = scratch('fog-restart');
    const a = rig({ dir });
    await a.fog.settled();
    moveTo(a, 't-ilya', [5, 0, 2.5]);
    moveTo(a, 't-ilya', [1, 0, 1]);
    await a.fog.settled();
    const explored = a.fog.cells(MIO)!.explored.slice();
    assert.equal(a.fog.verdict(MIO, 't:t-shade'), 'ghost');
    await a.fog.close();
    const onDisk = decodeFog(new Uint8Array(fs.readFileSync(a.file)));
    assert.deepEqual(onDisk.chars.find((c) => c.id === 'ilya')?.met.sort(), ['t-akira', 't-ilya', 't-shade']);
    assert.ok(onDisk.chars.find((c) => c.id === 'ilya')!.explored.length === bitCount(explored));

    const b = rig({ dir });
    await b.fog.settled();
    assert.deepEqual([...b.fog.cells(MIO)!.explored], [...explored]);
    assert.equal(b.fog.verdict(MIO, 't:t-shade'), 'ghost');
    assert.equal(b.fog.met(MIO, 't-shade'), true);

    // the GM resets Ilya's fog: memory gone
    b.fog.reset('ilya');
    await b.fog.settled();
    assert.equal(b.fog.verdict(MIO, 't:t-shade'), 'none');
    assert.equal(b.fog.met(MIO, 't-shade'), false);
    assert.ok(bitCount(b.fog.cells(MIO)!.explored) < bitCount(explored));
    await b.fog.close();

    // restart over a table cut by a closed door (another cellsId): explored space comes back by key
    const c0 = rig({ dir: scratch('fog-restart-2') });
    await c0.fog.settled();
    moveTo(c0, 't-ilya', [5, 0, 2.5]);
    await c0.fog.settled();
    const wide = bitCount(c0.fog.cells(MIO)!.explored);
    await c0.fog.close();
    const c1 = rig({ dir: c0.dir, door: 'closed' });
    await c1.fog.settled();
    const kept = bitCount(c1.fog.cells(MIO)!.explored);
    assert.ok(kept > wide * 0.9 && kept <= wide + 5, `kept ${kept} of ${wide}`);
    await c1.fog.close();
  });

  test('«глазами»: an NPC watched gets eyes; the cells directory', async () => {
    const r = rig();
    await r.fog.settled();
    assert.equal(r.fog.eyes('shade'), null, 'the fog keeps no NPC by itself');
    r.fog.watch('shade', true);
    await r.fog.settled();
    const e = r.fog.eyes('shade')!;
    assert.equal(e.eyes.length, 1);
    assert.ok(e.live.includes('t:t-shade'));
    assert.ok(e.explored.byteLength > 0);
    const d = r.fog.dir();
    assert.equal(d.centres.length, d.count * 3);
    assert.ok(r.fog.status().chars.some((c) => c.id === 'shade'));
    r.fog.watch('shade', false);
    assert.ok(!r.fog.status().chars.some((c) => c.id === 'shade'));
    await r.fog.close();
  });
});

describe('the fog of war on the server: fix round 1', () => {
  test('«Сбросить туман» keeps what the character sees now and tells it; an answer asked before the reset adds nothing', async () => {
    const r = rig();
    await r.fog.settled();
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    await r.fog.settled();
    assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
    const told: string[][] = [];
    r.fog.onChange((c) => told.push([...c.tokens].sort()));
    r.fog.reset('ilya');
    assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live', 'still seen right after the reset');
    assert.equal(r.fog.met(MIO, 't-shade'), true, 'met again at once: it is seen now');
    assert.ok(told.some((t) => t.includes('t-shade')), 'the reset is told');
    await r.fog.settled();
    // a move into room B through the wall is in flight, the figurine is moved back, then the fog is reset: only what
    // it sees after the reset is explored
    moveTo(r, 't-ilya', [1, 0, 1]);
    await r.fog.settled();
    moveTo(r, 't-ilya', [9, 0, 4]);
    moveTo(r, 't-ilya', [1, 0, 1]);
    r.fog.reset('ilya');
    await r.fog.settled();
    assert.deepEqual(idsIn(r.fog.cells(MIO)!.explored), [...sightOf.visibleCells(sightOf.stand([1, 0, 1]).eye!)]);
    // the eyes of a long way wait for a request of their own: a reset before it goes out forgets them
    moveTo(r, 't-ilya', [9, 0, 2.5]);
    await r.fog.settled();
    r.fog.reset('ilya');
    await r.fog.settled();
    moveTo(r, 't-ilya', [1, 0, 1]);
    r.fog.reset('ilya');
    await r.fog.settled();
    assert.deepEqual(idsIn(r.fog.cells(MIO)!.explored), [...sightOf.visibleCells(sightOf.stand([1, 0, 1]).eye!)]);
    await r.fog.close();
  });

  test('a figurine first seen on the way of a swept move and still seen at its end is told', async () => {
    const r = rig();
    await r.fog.settled();
    moveTo(r, 't-ilya', [1, 0, 2.5]);
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'none');
    const t = moveTo(r, 't-ilya', [5, 0, 2.5]);
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'live');
    assert.ok(t.tokens.has('t-akira'), 'none → live is in the touched set');
    await r.fog.close();
  });

  test('a real worker killed twice comes back each time with the explored space it had', async () => {
    const r = rig({ thread: true });
    await r.fog.settled();
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    await r.fog.settled();
    const explored = idsIn(r.fog.cells(MIO)!.explored);
    for (let k = 0; k < 2; k++) {
      await r.fog.killCells();
      await waitFor(() => r.fog.status().cells === 'ready' && r.fog.cells(MIO)!.visible.length > 0, 10_000);
      await r.fog.settled();
      assert.deepEqual(idsIn(r.fog.cells(MIO)!.explored), explored, `explored kept after kill ${k + 1}`);
    }
    moveTo(r, 't-ilya', [9, 0, 4]);
    await r.fog.settled();
    assert.ok(idsIn(r.fog.cells(MIO)!.explored).length > explored.length, 'cells go on after the restarts');
    await r.fog.close();
  });

  test('an error answer releases the character; a failed first build keeps the keys from the file', async () => {
    const dir = scratch('fog-errors');
    const a = rig({ dir });
    await a.fog.settled();
    moveTo(a, 't-ilya', [5, 0, 2.5]);
    await a.fog.settled();
    const explored = idsIn(a.fog.cells(MIO)!.explored);
    await a.fog.close();
    // a link over the real engine that fails the first build and the first «see»
    let builds = 0, sees = 0;
    const faulty = (): CellLink => {
      const real = openCells({ thread: false });
      const listeners: Array<(m: FromCells) => void> = [];
      const tell = (m: FromCells) => setImmediate(() => {
        for (const fn of listeners) fn(m);
      });
      real.onMessage((m) => {
        for (const fn of listeners) fn(m);
      });
      return {
        thread: false,
        post(m: ToCells, transfer?: ArrayBuffer[]) {
          if (m.t === 'build' && builds++ === 0) return tell({ t: 'error', msg: 'build failed', op: 'build' });
          if (m.t === 'see' && sees++ === 0) return tell({ t: 'error', msg: 'see failed', op: 'see', char: m.char, seq: m.seq });
          real.post(m, transfer);
        },
        onMessage: (fn) => void listeners.push(fn),
        onExit: (fn) => real.onExit(fn),
        close: () => real.close(),
        kill: () => real.kill(),
      };
    };
    const b = rig({ dir, cellsLink: faulty });
    await b.fog.settled();
    assert.equal(builds, 1);
    // the next change builds again, with the file's keys still there
    moveTo(b, 't-ilya', [1, 0, 1]);
    await waitFor(() => b.fog.status().cells === 'ready');
    await b.fog.settled();
    const got = idsIn(b.fog.cells(MIO)!.explored);
    for (const i of explored) assert.ok(got.includes(i), `explored cell ${i} kept through the failed build`);
    // the character whose «see» failed asks again on its next move
    moveTo(b, 't-ilya', [9, 0, 4]);
    await b.fog.settled();
    assert.ok(b.fog.cells(MIO)!.visible.includes(cellAt([9, 0, 0.5])));
    await b.fog.close();
  });

  /** The real cells on this thread, with some requests answered by `instead` and some answers changed by `change`. */
  const between = (instead: (m: ToCells) => FromCells | null, change: (m: FromCells) => FromCells = (m) => m) => (): CellLink => {
    const real = openCells({ thread: false });
    const listeners: Array<(m: FromCells) => void> = [];
    const tell = (m: FromCells) => {
      for (const fn of listeners) fn(m);
    };
    real.onMessage((m) => tell(change(m)));
    return {
      thread: false,
      post(m, transfer) {
        const answer = instead(m);
        if (answer !== null) setImmediate(() => tell(answer));
        else real.post(m, transfer);
      },
      onMessage: (fn) => void listeners.push(fn),
      onExit: (fn) => real.onExit(fn),
      close: () => real.close(),
      kill: () => real.kill(),
    };
  };
  const failing = (n: { left: number }, op: 'build' | 'see') => (m: ToCells): FromCells | null =>
    m.t !== op || n.left-- <= 0 ? null : m.t === 'see' ? { t: 'error', msg: 'no luck', op, char: m.char, seq: m.seq } : { t: 'error', msg: 'no luck', op };

  test('a count that failed once is asked for again with nobody touching the table', async () => {
    for (const op of ['build', 'see'] as const) {
      const r = rig({ cellsLink: between(failing({ left: 1 }, op)), retryMs: 20 });
      await waitFor(() => typeof r.fog.shape() === 'object' && r.fog.shape() !== null && r.fog.sides(MIO) !== null, 3000);
      assert.equal((r.fog.sides(MIO) as FogSides).visible.length > 0, true, op);
      assert.deepEqual(r.notices, [], op);
      await r.fog.close();
    }
  });

  test('a table that fails for good is said to have failed, to the GM once; the next change may still bring it', async () => {
    const n = { left: 5 };
    const r = rig({ cellsLink: between(failing(n, 'build')), retryMs: 10 });
    await waitFor(() => r.fog.shape() !== null, 3000);
    assert.equal(r.fog.shape(), 'wait');
    await waitFor(() => r.fog.shape() === 'failed', 3000);
    assert.equal(r.fog.status().cells, 'failed');
    moveTo(r, 't-ilya', [2, 0, 1]);
    await new Promise((done) => setTimeout(done, 60));
    assert.equal(r.fog.shape(), 'failed', 'no «wait» in between');
    assert.deepEqual(r.notices.map((x) => /не удалось посчитать/.test(x.text)), [true]);
    n.left = 0;
    moveTo(r, 't-ilya', [1, 0, 1]);
    await waitFor(() => r.fog.status().cells === 'ready' && r.fog.sides(MIO) !== null, 3000);
    assert.equal(typeof r.fog.shape(), 'object');
    await r.fog.close();
  });

  test('the sight of a character that fails for good is said to have failed, and comes with a later step', async () => {
    const n = { left: Infinity };
    const r = rig({ cellsLink: between(failing(n, 'see')), retryMs: 10 });
    const heard: number[] = [];
    r.fog.onStatus((s) => heard.push(s.uncounted?.length ?? 0));
    await waitFor(() => r.fog.sides(MIO) === 'failed' && r.fog.sides(KATYA) === 'failed', 3000);
    assert.equal(r.notices.filter((x) => /не удалось посчитать/.test(x.text)).length, 1, 'one line, however many characters');
    assert.deepEqual(r.fog.status().uncounted?.map((c) => c.name).sort(), ['Акира', 'Илья']);
    assert.equal(heard.at(-1), 2, 'the GM’s block hears of it');
    // an attempt put off by an earlier failure may still be on its way: it has to fail as well
    await new Promise((done) => setTimeout(done, 120));
    n.left = 0;
    moveTo(r, 't-ilya', [2, 0, 1]);
    await waitFor(() => typeof r.fog.sides(MIO) === 'object' && r.fog.sides(MIO) !== null, 3000);
    assert.equal(heard.at(-1), 1);
    moveTo(r, 't-akira', [9, 0, 1.2]);
    await waitFor(() => r.fog.status().uncounted === undefined, 3000);
    assert.equal(heard.at(-1), 0);
    await r.fog.close();
  });

  test('cells that cannot be started again are told of in the server’s log once, and once more when they are', async () => {
    let refuse = false, die: (why: string) => void = () => {};
    const said: string[] = [];
    const r = rig({
      cellsLink: () => {
        if (refuse) throw new Error('no memory');
        const real = openCells({ thread: false });
        return { ...real, onExit: (fn) => void (die = fn) };
      },
      reopenMs: 10, log: (line) => said.push(line),
    });
    await r.fog.settled();
    refuse = true;
    die('crashed');
    await waitFor(() => r.fog.status().cells === 'failed', 3000);
    await new Promise((done) => setTimeout(done, 120));
    assert.equal(said.filter((x) => /не запущен заново/.test(x)).length, 1);
    assert.equal(r.notices.filter((x) => /не удалось посчитать/.test(x.text)).length, 1);
    refuse = false;
    await waitFor(() => r.fog.status().cells === 'ready', 3000);
    assert.equal(said.filter((x) => /снова запущен/.test(x)).length, 1);
    await r.fog.close();
  });

  test('a scene with more sides than can be numbered has failed, and is not taken for one without geometry', async () => {
    const far = (m: FromCells): FromCells => {
      if (m.t !== 'ready') return m;
      const keys = m.keys.slice();
      keys[0] = cellKey(-1000, -1000, -1000, 0.5, 0);
      keys[keys.length - 1] = cellKey(1000, 1000, 1000, 0.5, 0);
      return { ...m, keys };
    };
    const r = rig({ cellsLink: between(() => null, far) });
    await waitFor(() => r.fog.status().count > 0, 3000);
    assert.deepEqual([r.fog.shape(), r.fog.status().cells], ['failed', 'failed']);
    assert.deepEqual(r.notices.map((x) => /слишком велика/.test(x.text)), [true]);
    await r.fog.close();
  });

  test('switching the fog off and on in one turn keeps the worker and the memory', async () => {
    const dir = scratch('fog-toggle');
    const r = rig({ dir });
    await r.fog.settled();
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    await r.fog.settled();
    const explored = idsIn(r.fog.cells(MIO)!.explored);
    r.w.setCampaign({ ...r.w.campaign, fog: false });
    r.fog.update({ ...emptyTouched(), campaign: true }, r.clock.now());
    r.w.setCampaign({ ...r.w.campaign, fog: true });
    r.fog.update({ ...emptyTouched(), campaign: true }, r.clock.now());
    await r.fog.settled();
    assert.equal(r.fog.on(), true);
    assert.equal(r.fog.status().cells, 'ready');
    assert.deepEqual(idsIn(r.fog.cells(MIO)!.explored), explored, 'the memory came back');
    moveTo(r, 't-ilya', [9, 0, 4]);
    await r.fog.settled();
    assert.ok(r.fog.cells(MIO)!.visible.includes(cellAt([9, 0, 0.5])), 'the new worker answers');
    await r.fog.close();
    const onDisk = decodeFog(new Uint8Array(fs.readFileSync(r.file)));
    assert.ok(onDisk.chars.find((c) => c.id === 'ilya')!.explored.length >= explored.length);
  });

  test('switched off while its file takes no writes, the memory waits: a fog switched on again has it, and the exit writes it', async () => {
    const r = rig();
    await r.fog.settled();
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    await r.fog.settled();
    await r.fog.flush();
    const before = decodeFog(new Uint8Array(fs.readFileSync(r.file))).chars.find((c) => c.id === 'ilya')!.explored.length;
    moveTo(r, 't-ilya', [9, 0, 4]);
    await r.fog.settled();
    const explored = idsIn(r.fog.cells(MIO)!.explored);
    assert.ok(explored.length > before);
    // no temporary file can be made: every write fails
    const tmp = path.join(r.dir, 'tmp');
    fs.rmSync(tmp, { recursive: true });
    fs.writeFileSync(tmp, '');
    const turn = (fog: boolean) => {
      r.w.setCampaign({ ...r.w.campaign, fog });
      r.fog.update({ ...emptyTouched(), campaign: true }, r.clock.now());
    };
    turn(false);
    await r.fog.flush();
    turn(true);
    await r.fog.settled();
    assert.deepEqual(idsIn(r.fog.cells(MIO)!.explored), explored, 'not the older file');
    turn(false);
    await r.fog.flush();
    fs.rmSync(tmp);
    r.fog.flushSync();
    assert.equal(decodeFog(new Uint8Array(fs.readFileSync(r.file))).chars.find((c) => c.id === 'ilya')!.explored.length, explored.length, 'written with the fog off');
    await r.fog.close();
    assert.equal(decodeFog(new Uint8Array(fs.readFileSync(r.file))).chars.find((c) => c.id === 'ilya')!.explored.length, explored.length);
  });

  test('a thing thrown into a hand is judged by its flight until it lands; a last-seen view carries no act', async () => {
    const r = rig();
    await r.fog.settled();
    const t0 = r.clock.now();
    // a ball flies for 2 s from room A, in sight, to the shade's hand in room B, out of sight
    const ball: SceneObject = record('ball', {
      p: [6, 0, 4.5], carrier: { kind: 'token', id: 't-shade', offset: [0, 0, 0], ry: 0 },
      motion: { from: { p: [2, 0.5, 2], ry: 0 }, to: { p: [6, 1, 4.5], ry: 0 }, t0, dur: 2000, curve: 'linear' },
    });
    r.w.setEnv({ ...r.w.env, objects: [...r.w.env.objects, ball] }, ['ball']);
    r.fog.update({ ...emptyTouched(), objects: new Set(['ball']) }, t0);
    assert.equal(r.fog.verdict(MIO, 'o:ball'), 'live', 'in the air where Ilya sees it');
    r.clock.advance(2500);
    r.fog.update({ ...emptyTouched(), objects: new Set(['ball']) }, r.clock.now());
    assert.notEqual(r.fog.verdict(MIO, 'o:ball'), 'live', 'landed in a hand Ilya does not see');

    // the shade acts at Ilya, then Ilya walks out of its sight: its ghost has no act
    const shade = r.w.token('t-shade')!;
    r.w.putToken({ ...shade, p: [3, 0, 2], act: { id: 'strike', t0: r.clock.now(), target: { token: 't-ilya' } } });
    r.fog.update(touchedTokens('t-shade'), r.clock.now());
    assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
    moveTo(r, 't-ilya', [8, 0, 0.5]);
    const g = r.fog.ghost(MIO, 't:t-shade');
    assert.ok(g !== null);
    assert.equal('act' in (g.view as object), false);
    await r.fog.close();
    const onDisk = decodeFog(new Uint8Array(fs.readFileSync(r.file)));
    assert.equal(JSON.stringify(onDisk).includes('strike'), false, 'no act in the memory file');
  });
});

describe('the fog of war on the server: fix round 2', () => {
  /** A link over the real engine on this thread whose `pack` requests are dropped; `exitMs`: it then dies that much later. */
  const deaf = (exitMs: number | null) => (): CellLink => {
    const real = openCells({ thread: false });
    const exits: Array<(why: string) => void> = [];
    return {
      thread: false,
      post(m: ToCells, transfer?: ArrayBuffer[]) {
        if (m.t !== 'pack') return real.post(m, transfer);
        if (exitMs !== null) setTimeout(() => {
          for (const fn of exits) fn('died while packing');
        }, exitMs);
      },
      onMessage: (fn) => real.onMessage(fn),
      onExit: (fn) => void exits.push(fn),
      close: () => real.close(),
      kill: () => real.kill(),
    };
  };

  for (const exitMs of [50, null]) {
    test(`switching off while the worker ${exitMs === null ? 'never answers' : 'dies'} the memory question does not hang, and the fog comes on again`, async () => {
      const r = rig({ cellsLink: deaf(exitMs), packMs: 300 });
      await r.fog.settled();
      moveTo(r, 't-ilya', [5, 0, 2.5]);
      await r.fog.settled();
      const explored = idsIn(r.fog.cells(MIO)!.explored);
      r.w.setCampaign({ ...r.w.campaign, fog: false });
      r.fog.update({ ...emptyTouched(), campaign: true }, r.clock.now());
      r.w.setCampaign({ ...r.w.campaign, fog: true });
      r.fog.update({ ...emptyTouched(), campaign: true }, r.clock.now());
      await within(r.fog.settled(), 3000, 'the switch on after the off');
      assert.equal(r.fog.status().cells, 'ready');
      assert.deepEqual(idsIn(r.fog.cells(MIO)!.explored), explored, 'the memory was written from this thread’s copy');
      await within(r.fog.close(), 3000, 'close');
    });
  }

  test('a worker that keeps dying soon after it starts ends on the main thread, and the GM is told', async () => {
    let threads = 0;
    const dies = (thread: boolean): CellLink => {
      const real = openCells({ thread: false });
      if (!thread) return real;
      threads++;
      // a worker that builds its table and then dies at once, every time
      const exits: Array<(why: string) => void> = [];
      real.onMessage((m) => {
        if (m.t === 'ready') setImmediate(() => {
          for (const fn of exits) fn('crashed');
        });
      });
      return { ...real, thread: true, onExit: (fn) => void exits.push(fn) };
    };
    const r = rig({ thread: true, cellsLink: dies, stableMs: 60_000 });
    await waitFor(() => r.fog.status().cellsOnMain === true && r.fog.status().cells === 'ready', 15_000);
    assert.equal(threads, 4, 'four workers, then the main thread');
    await r.fog.settled();
    moveTo(r, 't-ilya', [9, 0, 4]);
    await r.fog.settled();
    assert.ok(r.fog.cells(MIO)!.visible.includes(cellAt([9, 0, 0.5])), 'cells go on, on the main thread');
    await r.fog.close();
  });
});

describe('the fog of war on the server: cost of a drag and robustness', () => {
  test('a drag frame recomputes the occluders only when they changed or one of them moves; a final move always does', async () => {
    const r = rig({ door: 'closed' });
    await r.fog.settled();
    const runs = () => r.fog.stats().occluderRuns;
    const n0 = runs();
    for (let i = 0; i < 10; i++) moveTo(r, 't-ilya', [1 + i * 0.2, 0, 1], false);
    assert.equal(runs(), n0, 'the frames in between skip it');
    moveTo(r, 't-ilya', [4.7, 0, 2.5]);
    assert.equal(runs(), n0 + 1, 'the final move recomputes');
    moveTo(r, 't-akira', [9, 0, 2.5]);
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'none', 'behind the closed door');

    // the door opens and the store's occluders follow before the fog hears of it: the next frame sees it
    const door = r.w.object('door')!;
    r.w.setEnv({ ...r.w.env, objects: [withState(door, { v: 'open', from: 'closed', since: r.clock.now() })] }, ['door']);
    r.sight.refresh();
    moveTo(r, 't-akira', [9, 0, 2.4], false);
    assert.equal(runs(), n0 + 3, 'a new revision of the occluders is recomputed on a frame');
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'live', 'through the open door');

    // a closed door in a timed move: its box moves with the clock, so every frame recomputes
    const t0 = r.clock.now();
    const open = r.w.object('door')!;
    r.w.setEnv({ ...r.w.env, objects: [{
      ...withState(open, { v: 'closed', from: 'open', since: t0 }),
      motion: { from: { p: [0, 0, 0], ry: 0 }, to: { p: [0, 0, 0.5], ry: 0 }, t0, dur: 10_000, curve: 'linear' },
    }] }, ['door']);
    r.sight.refresh();
    r.fog.update({ ...emptyTouched(), objects: new Set(['door']) }, t0);
    const n1 = runs();
    for (let i = 0; i < 3; i++) {
      r.clock.advance(100);
      moveTo(r, 't-akira', [9, 0, 2.3 - i * 0.1], false);
    }
    assert.equal(runs(), n1 + 3, 'a moving occluder is placed again on every frame');
    // the move ends and keeps its record: placed once more where it ended, then the frames skip again
    r.clock.advance(10_000);
    moveTo(r, 't-akira', [9, 0, 2.0], false);
    assert.equal(runs(), n1 + 4, 'the first frame after the end places it where the move ended');
    for (let i = 0; i < 3; i++) moveTo(r, 't-akira', [9, 0, 1.9 - i * 0.1], false);
    assert.equal(runs(), n1 + 4, 'a finished move moves nothing');

    // the door rides a platform at rest: nothing moves it, the frames skip
    const plat = record('plat', { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 0.1, 1], at: [0, 0, 0], color: '#8a6a40' }] } }, p: [5, 0, 2.5] });
    const ended = r.w.object('door')!;
    const { motion: _m, ...still } = ended;
    const riding = { ...still, carrier: { kind: 'object' as const, id: 'plat', offset: [0, 0, 0] as Vec3, ry: 0 } };
    r.w.setEnv({ ...r.w.env, objects: [riding, plat] }, ['door', 'plat']);
    r.sight.refresh();
    r.fog.update({ ...emptyTouched(), objects: new Set(['door', 'plat']) }, r.clock.now());
    const n2 = runs();
    for (let i = 0; i < 3; i++) moveTo(r, 't-akira', [9, 0, 2 + i * 0.1], false);
    assert.equal(runs(), n2, 'a carried occluder whose carrier rests');
    // the platform starts a timed move: the door rides it, every frame recomputes
    const t1 = r.clock.now();
    r.w.setEnv({ ...r.w.env, objects: [riding, { ...plat, motion: { from: { p: [5, 0, 2.5], ry: 0 }, to: { p: [5, 0, 3.5], ry: 0 }, t0: t1, dur: 5_000, curve: 'linear' } }] }, ['plat']);
    r.fog.update({ ...emptyTouched(), objects: new Set(['plat']) }, t1);
    const n3 = runs();
    for (let i = 0; i < 2; i++) {
      r.clock.advance(100);
      moveTo(r, 't-akira', [9, 0, 2.5 - i * 0.1], false);
    }
    assert.equal(runs(), n3 + 2, 'a carrier in a timed move moves what it carries');

    // the door in the shade's hand: another figurine's drag skips, the shade's own drag recomputes
    r.w.setEnv({ ...r.w.env, objects: [{ ...still, carrier: { kind: 'token', id: 't-shade', offset: [0, 0, 0], ry: 0 } }] }, ['door', 'plat']);
    r.sight.refresh();
    r.fog.update({ ...emptyTouched(), objects: new Set(['door', 'plat']) }, r.clock.now());
    const n4 = runs();
    moveTo(r, 't-akira', [9, 0, 2.2], false);
    assert.equal(runs(), n4, 'a figurine that carries nothing');
    moveTo(r, 't-shade', [6, 0, 4.4], false);
    assert.equal(runs(), n4 + 1, 'the carrier itself is dragged');
    await r.fog.close();
  });

  test('a worker that stays alive but stops answering is stopped after a while and started again', async () => {
    let opened = 0;
    let killed = 0;
    const hangs = (): CellLink => {
      const real = openCells({ thread: false });
      if (opened++ > 0) return real;
      // builds its table, then never answers a «see»; its exit is told only when it is killed
      const exits: Array<(why: string) => void> = [];
      return {
        thread: false,
        post(m: ToCells, transfer?: ArrayBuffer[]) {
          if (m.t !== 'see') real.post(m, transfer);
        },
        onMessage: (fn) => real.onMessage(fn),
        onExit: (fn) => void exits.push(fn),
        close: () => real.close(),
        async kill() {
          killed++;
          await real.close();
          for (const fn of exits) fn('killed');
        },
      };
    };
    const r = rig({ cellsLink: hangs, answerMs: 150 });
    await waitFor(() => opened === 2 && r.fog.status().cells === 'ready' && r.fog.cells(MIO)!.visible.length > 0, 5000);
    assert.equal(killed, 1);
    await r.fog.settled();
    moveTo(r, 't-ilya', [9, 0, 4]);
    await r.fog.settled();
    assert.ok(r.fog.cells(MIO)!.visible.includes(cellAt([9, 0, 0.5])), 'the new worker answers');
    assert.equal(killed, 1, 'a worker that answers is left alone');
    await r.fog.close();
  });

  test('a build that takes longer than a «see» may is not killed', async () => {
    let killed = 0;
    const slow = (): CellLink => {
      const real = openCells({ thread: false });
      const listeners: Array<(m: FromCells) => void> = [];
      // the table of a large scene: «ready» comes long after the build was asked, with nothing in between
      real.onMessage((m) => {
        const tell = () => {
          for (const fn of listeners) fn(m);
        };
        if (m.t === 'ready') setTimeout(tell, 400);
        else tell();
      });
      return {
        thread: false,
        post: (m: ToCells, transfer?: ArrayBuffer[]) => real.post(m, transfer),
        onMessage: (fn) => void listeners.push(fn),
        onExit: (fn) => real.onExit(fn),
        close: () => real.close(),
        async kill() {
          killed++;
          await real.kill();
        },
      };
    };
    const r = rig({ cellsLink: slow, answerMs: 100 });
    await within(r.fog.settled(), 5000, 'the slow build');
    assert.equal(killed, 0);
    assert.equal(r.fog.status().cells, 'ready');
    assert.ok(r.fog.cells(MIO)!.visible.length > 0);
    await r.fog.close();
  });

  test('a table put back to another time leaves nobody a ghost of what stood there meanwhile; where one has been stays known', async () => {
    const r = rig({ dir: scratch('fog-put-back') });
    await r.fog.settled();
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    await r.fog.settled();
    moveTo(r, 't-ilya', [1, 0, 1]);
    await r.fog.settled();
    assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
    const known = new Uint8Array(r.fog.eyes('ilya')!.explored);
    // Akira is gone with all that came later, the shade stands where it stood
    r.w.dropToken('t-akira');
    r.fog.putBack(-Infinity);
    r.fog.update({ ...emptyTouched(), tokens: new Set([...r.w.tokens()].map((t) => t.id)), settings: true }, r.clock.now());
    await r.fog.settled();
    for (const key of ['t:t-shade', 't:t-akira']) assert.equal(r.fog.verdict(MIO, key), 'none', key);
    assert.equal(r.fog.met(MIO, 't-akira'), false);
    assert.equal(r.fog.met(MIO, 't-shade'), true);
    assert.deepEqual(new Uint8Array(r.fog.eyes('ilya')!.explored), known);
    // and what he sees from now on he remembers as ever
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    moveTo(r, 't-ilya', [1, 0, 1]);
    assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
  });

  test('what was seen before that time stays as it was seen; what was seen since goes, whoever is left', async () => {
    const r = rig({ dir: scratch('fog-put-back-at') });
    await r.fog.settled();
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    moveTo(r, 't-ilya', [1, 0, 1]);
    assert.deepEqual(['t:t-shade', 't:t-akira'].map((key) => r.fog.verdict(MIO, key)), ['ghost', 'ghost']);
    const seen = r.fog.ghost(MIO, 't:t-shade')!.at;
    r.clock.advance(1000);
    const at = r.clock.now();
    r.clock.advance(1000);
    // later he sees Akira alone through the doorway, in another place, and walks back
    moveTo(r, 't-akira', [7, 0, 0.6]);
    moveTo(r, 't-ilya', [3.5, 0, 4]);
    assert.deepEqual(['t:t-shade', 't:t-akira'].map((key) => r.fog.verdict(MIO, key)), ['ghost', 'live']);
    moveTo(r, 't-ilya', [1, 0, 1]);
    assert.ok(r.fog.ghost(MIO, 't:t-akira')!.at > at);
    r.fog.putBack(at);
    r.fog.update({ ...emptyTouched(), tokens: new Set([...r.w.tokens()].map((t) => t.id)), settings: true }, r.clock.now());
    await r.fog.settled();
    assert.equal(r.fog.ghost(MIO, 't:t-shade')?.at, seen);
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'none');
    await r.fog.close();
  });

  /** The table put back to `back`, as the session does it: the world first, then the fog with its memory of that time. */
  async function putBack(r: Rig, memory: Uint8Array): Promise<void> {
    r.sight.refresh();
    r.fog.putBack(0, decodeFog(memory));
    r.fog.update({ ...emptyTouched(), tokens: new Set([...r.w.tokens()].map((t) => t.id)), settings: true, env: true }, r.clock.now());
    await r.fog.settled();
  }
  const about = (r: Rig) => ({ explored: new Uint8Array(r.fog.eyes('ilya')!.explored), met: r.fog.eyes('ilya')!.met, shade: r.fog.verdict(MIO, 't:t-shade'), akira: r.fog.verdict(MIO, 't:t-akira') });

  for (const thread of [false, true]) {
    test(`a table put back with the memory of that time: what was explored, met and seen since is forgotten${thread ? ', with the cells in their thread' : ''}`, async () => {
      const r = rig({ dir: scratch('fog-memory'), thread });
      await r.fog.settled();
      const was = about(r);
      const memory = (await r.fog.memory())!;
      moveTo(r, 't-ilya', [5, 0, 2.5]);
      await r.fog.settled();
      moveTo(r, 't-ilya', [1, 0, 1]);
      await r.fog.settled();
      const later = about(r);
      assert.deepEqual([was.met, later.met, later.shade], [['t-ilya'], ['t-akira', 't-ilya', 't-shade'], 'ghost']);
      assert.ok(bitCount(later.explored) > bitCount(was.explored));
      const memoryLater = (await r.fog.memory())!;

      await putBack(r, memory);
      assert.deepEqual(about(r), was);
      await r.fog.flush();
      const saved = decodeFog(new Uint8Array(fs.readFileSync(r.file)));
      assert.deepEqual(saved.chars.find((c) => c.id === 'ilya')!.met, was.met, 'and on the disk');
      assert.equal(saved.chars.find((c) => c.id === 'ilya')!.explored.length, bitCount(was.explored));

      // the copy made before a return brings back what that return took
      await putBack(r, memoryLater);
      assert.deepEqual(about(r), later);
      await r.fog.close();
    });
  }

  test('a memory put back over another state of the doors is exact: the cells are counted for the doors as they were first', async () => {
    const r = rig({ dir: scratch('fog-memory-door'), door: 'closed' });
    await r.fog.settled();
    const was = about(r);
    const memory = (await r.fog.memory())!;
    const door = (v: string) => {
      r.w.setEnv({ ...r.w.env, objects: r.w.env.objects.map((x) => (x.id === 'door' ? withState(x, { v, from: v, since: 0 }) : x)) }, ['door']);
      r.sight.refresh();
    };
    door('open');
    r.fog.update({ ...emptyTouched(), objects: new Set(['door']) }, r.clock.now());
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    await r.fog.settled();
    moveTo(r, 't-ilya', [1, 0, 1]);
    await r.fog.settled();
    assert.ok(bitCount(about(r).explored) > bitCount(was.explored));
    door('closed');
    await putBack(r, memory);
    assert.deepEqual(about(r), was);
    await r.fog.close();
  });

  test('a memory put back while the fog is off, or is just being switched on, is what it opens with', async () => {
    const r = rig({ dir: scratch('fog-memory-off') });
    await r.fog.settled();
    const was = about(r);
    const memory = (await r.fog.memory())!;
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    await r.fog.settled();
    moveTo(r, 't-ilya', [1, 0, 1]);
    await r.fog.settled();
    const later = about(r);
    const turn = (fog: boolean) => {
      r.w.setCampaign({ ...r.w.campaign, fog });
      r.fog.update({ ...emptyTouched(), campaign: true }, r.clock.now());
    };
    turn(false);
    const kept = decodeFog((await r.fog.memory())!);
    assert.equal(kept.chars.find((c) => c.id === 'ilya')!.explored.length, bitCount(later.explored), 'with the fog off: what it opens with next time');
    r.fog.putBack(0, decodeFog(memory));
    turn(true);
    await r.fog.settled();
    assert.deepEqual(about(r), was);

    r.fog.putBack(0, kept);
    await r.fog.settled();
    turn(false);
    turn(true);
    r.fog.putBack(0, decodeFog(memory));
    await r.fog.settled();
    await r.fog.settled();
    assert.deepEqual(about(r), was);
    await r.fog.close();
  });

  test('a fog that never was has an empty memory; one whose file does not read has none', async () => {
    const dir = scratch('fog-memory-none');
    const r = rig({ dir, fog: false });
    assert.deepEqual(decodeFog((await r.fog.memory())!), { cellsId: '', chars: [] });
    fs.mkdirSync(path.dirname(r.file), { recursive: true });
    fs.writeFileSync(r.file, 'broken');
    assert.equal(await r.fog.memory(), null);
    await r.fog.close();
  });

  test('removed figurines and things leave the memory, and the file, unless a character still holds their ghost', async () => {
    const dir = scratch('fog-forget');
    const r = rig({ dir });
    await r.fog.settled();
    const crate = record('crate', { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.5, 0.5, 0.5], at: [0, 0, 0], color: '#8a6a40' }] } }, p: [7, 0, 2.5] });
    r.w.setEnv({ ...r.w.env, objects: [...r.w.env.objects, crate] }, ['crate']);
    r.fog.update({ ...emptyTouched(), objects: new Set(['crate']) }, r.clock.now());
    const empty = r.fog.stats().remembered;
    // Ilya in the doorway sees room B: the shade, Akira and the crate
    moveTo(r, 't-ilya', [5, 0, 2.5]);
    assert.equal(r.fog.verdict(MIO, 'o:crate'), 'live');
    assert.equal(r.fog.met(MIO, 't-shade'), true);
    const seen = r.fog.stats().remembered;
    assert.ok(seen > empty);

    // removed in his sight: nothing of them is kept
    r.w.dropToken('t-shade');
    r.w.setEnv({ ...r.w.env, objects: r.w.env.objects.filter((x) => x.id !== 'crate') }, ['crate']);
    r.fog.update({ ...emptyTouched(), tokens: new Set(['t-shade']), objects: new Set(['crate']) }, r.clock.now());
    assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'none');
    assert.equal(r.fog.verdict(MIO, 'o:crate'), 'none');
    assert.equal(r.fog.met(MIO, 't-shade'), false);
    assert.ok(r.fog.stats().remembered < seen);

    // Akira removed while Ilya is out of the room: her ghost stays, and she stays met, until he sees the place empty
    moveTo(r, 't-ilya', [1, 0, 1]);
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'ghost');
    r.w.dropToken('t-akira');
    r.fog.update(touchedTokens('t-akira'), r.clock.now());
    assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'ghost');
    assert.equal(r.fog.met(MIO, 't-akira'), true);
    await r.fog.flush();
    await r.fog.close();
    let onDisk = decodeFog(new Uint8Array(fs.readFileSync(r.file))).chars.find((c) => c.id === 'ilya')!;
    assert.deepEqual(onDisk.met, ['t-akira', 't-ilya']);
    assert.deepEqual(onDisk.ghosts.map((g) => g.key), ['t:t-akira']);

    // a restart keeps the ghost; once its place is seen empty the figurine is forgotten in the file too
    const b = rig({ dir });
    await b.fog.settled();
    b.w.dropToken('t-shade');
    b.w.dropToken('t-akira');
    b.fog.update(touchedTokens('t-shade', 't-akira'), b.clock.now());
    assert.equal(b.fog.verdict(MIO, 't:t-akira'), 'ghost');
    moveTo(b, 't-ilya', [5, 0, 2.5]);
    assert.equal(b.fog.verdict(MIO, 't:t-akira'), 'none');
    assert.equal(b.fog.met(MIO, 't-akira'), false);
    await b.fog.close();
    onDisk = decodeFog(new Uint8Array(fs.readFileSync(b.file))).chars.find((c) => c.id === 'ilya')!;
    assert.deepEqual(onDisk.met, ['t-ilya']);
    assert.deepEqual(onDisk.ghosts, []);
  });

  test('a memory file that names figurines no longer on the table loads without them', async () => {
    const dir = scratch('fog-forget-load');
    const a = rig({ dir });
    await a.fog.settled();
    moveTo(a, 't-ilya', [5, 0, 2.5]);
    moveTo(a, 't-ilya', [1, 0, 1]);
    await a.fog.close();
    const before = decodeFog(new Uint8Array(fs.readFileSync(a.file))).chars.find((c) => c.id === 'ilya')!;
    assert.ok(before.met.includes('t-shade'));
    // the shade's ghost was seen empty earlier in another run: met alone is left in the file
    const fileNow = decodeFog(new Uint8Array(fs.readFileSync(a.file)));
    for (const c of fileNow.chars) c.ghosts = c.ghosts.filter((g) => g.key !== 't:t-shade');
    fs.writeFileSync(a.file, encodeFog(fileNow));
    // the next run starts without the shade on the table
    const b = rig({ dir, fog: false });
    b.w.dropToken('t-shade');
    b.w.setCampaign({ ...b.w.campaign, fog: true });
    b.fog.update({ ...emptyTouched(), campaign: true }, b.clock.now());
    await b.fog.settled();
    assert.equal(b.fog.met(MIO, 't-shade'), false);
    assert.equal(b.fog.met(MIO, 't-akira'), true, 'a figurine still on the table stays met');
    await b.fog.close();
    const after = decodeFog(new Uint8Array(fs.readFileSync(b.file))).chars.find((c) => c.id === 'ilya')!;
    assert.equal(after.met.includes('t-shade'), false);
  });
});

async function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: hung for ${ms} ms`)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

function popcount(b: number): number {
  let n = 0;
  for (let x = b; x; x &= x - 1) n++;
  return n;
}

function idsIn(bits: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < bits.length * 8; i++) if (hasBit(bits, i)) out.push(i);
  return out;
}

function seenIn(bits: Uint8Array, id: number): boolean {
  return id >= 0 && hasBit(bits, id);
}

async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) assert.fail('timed out waiting');
    await new Promise((res) => setTimeout(res, 5));
  }
}
