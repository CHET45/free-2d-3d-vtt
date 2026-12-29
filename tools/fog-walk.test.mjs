// The «done when» of plan K3b: scripted walks with the explored set and the snapshots expected, through the example
// scene (the tavern, built in Node as the GM page builds it) and the synthetic warehouse of the sight bench, and a
// restart that keeps them. The verdicts are written by hand from the layouts; the explored set is checked against the
// sight core run directly (the union of the cells seen from every stop and every swept sample).

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { defaultSettings } from '../shared/model.ts';
import { occludersOf, splittersOf } from '../shared/sight/occluders.ts';
import { createSight } from '../shared/sight/sight.ts';
import { syntheticWarehouse } from '../shared/sight/testkit.ts';
import { trianglesOf } from '../shared/sight/solids.ts';
import { hasBit } from '../server/fog-cells.ts';
import { openFog } from '../server/fog.ts';
import { sweep } from '../server/fog-walk.ts';
import { makeChar, makeToken } from '../server/testkit.ts';
import { memoryWorld } from '../server/world.ts';
import { sceneSightInNode } from './scene-node.mjs';

const dirs = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});

const MIO = { role: 'player', name: 'Мио', key: 'мио' };

/** A sight store over a fixed geometry; its occluders and splitters follow the world as server/sight.ts does. */
function store(scene, w) {
  let occ = { rev: 0, boxes: [], splitters: [] };
  const src = { origin: scene.geometry.origin, frames: scene.frames };
  const boxes = occludersOf(w.objects(), src), splitters = splittersOf(w.objects(), src);
  occ = { rev: 1, boxes, splitters };
  return { current: () => scene, held: () => scene, occluders: () => occ, onChange: () => () => {} };
}

function table(scene, tokens, dir) {
  let now = Date.UTC(2026, 10, 18, 18);
  const w = memoryWorld({
    chars: [makeChar('ilya', { kind: 'pc', owner: 'Мио', name: 'Илья' }), makeChar('npc', { kind: 'npc', name: 'Хозяин' })],
    tokens, campaign: { ...defaultSettings(), fog: true }, clock: () => now,
  });
  mkdirSync(join(dir, 'tmp'), { recursive: true });
  const fog = openFog({
    world: w, sight: store(scene, w), file: join(dir, 'fog', 'scene.bin'), tmpDir: join(dir, 'tmp'), log: () => {}, notice: () => {},
    clock: () => now, thread: false, saveMs: 10,
  });
  const move = (id, p) => {
    now += 1000;
    w.putToken({ ...w.token(id), p }, { positionOnly: true, final: true });
    return fog.move(id, true, now);
  };
  return { w, fog, move };
}

/** The cells the core sees from the stops of a walk and the samples of each swept move, as one sorted list. */
function expectedExplored(ref, stops) {
  const set = new Set();
  const add = (eye) => {
    for (const i of ref.visibleCells(eye)) set.add(i);
  };
  add(ref.stand(stops[0]).eye);
  for (let k = 1; k < stops.length; k++) {
    for (const eye of sweep(ref, stops[k - 1], stops[k])) add(eye);
    add(ref.stand(stops[k]).eye);
  }
  return [...set].sort((a, b) => a - b);
}

const idsIn = (bits) => {
  const out = [];
  for (let i = 0; i < bits.length * 8; i++) if (hasBit(bits, i)) out.push(i);
  return out;
};

function scratch(prefix) {
  const d = mkdtempSync(join(realpathSync.native(tmpdir()), `${prefix}-`));
  dirs.push(d);
  return d;
}

describe('scripted walks of the fog (plan K3b, done when)', () => {
  test('the tavern of the example scene: in from the yard, the host met at the bar, out again, a restart', async () => {
    const built = await sceneSightInNode('example');
    const g = built.geometry;
    const scene = { hash: built.hash, geometry: g, triangles: trianglesOf(g.mesh), frames: new Map(g.frames.map((f) => [f.key, f])) };
    const src = { origin: g.origin, frames: scene.frames };
    const ref = createSight(scene.triangles, { occluders: occludersOf([], src), splitters: splittersOf([], src), parts: g.parts });
    // Ilya at the spawn point in the yard; the host behind the bar inside, out of sight through the front wall. The
    // scene's local metres (scenes/example/scene.ts) sit at its origin in the world
    const [ox, , oz] = g.origin;
    const at = (x, z) => [x + ox, 0, z + oz];
    const yard = at(10.5, 13), door = at(10, 9.4), hall = at(8, 7), host = at(1.2, 5.7);
    const dir = scratch('fog-walk-tavern');
    const t = table(scene, [makeToken('t-ilya', 'ilya', { p: yard }), makeToken('t-npc', 'npc', { p: host })], dir);
    await t.fog.settled();
    assert.equal(t.fog.status().cells, 'ready');
    assert.equal(t.fog.verdict(MIO, 't:t-npc'), 'none', 'the host is not seen from the yard');
    assert.equal(t.fog.met(MIO, 't-npc'), false);

    t.move('t-ilya', door);
    t.move('t-ilya', hall);
    assert.equal(t.fog.verdict(MIO, 't:t-npc'), 'live', 'the host is seen from the hall');
    assert.equal(t.fog.met(MIO, 't-npc'), true);
    t.move('t-ilya', door);
    t.move('t-ilya', yard);
    await t.fog.settled();
    assert.equal(t.fog.verdict(MIO, 't:t-npc'), 'ghost', 'out in the yard, the host stays where he was seen');
    const ghost = t.fog.ghost(MIO, 't:t-npc');
    assert.deepEqual(ghost.view.p, host);
    assert.equal(ghost.view.path, undefined);

    const want = expectedExplored(ref, [yard, door, hall, door, yard]);
    const got = idsIn(t.fog.cells(MIO).explored);
    assert.deepEqual(got, want);
    // the bar's floor is explored, the floor under the gallery deck is not seen from the yard now
    const bar = ref.cellOf(at(2.6, 5.7), [0, 1, 0]);
    assert.ok(bar >= 0 && got.includes(bar), 'the floor by the bar');
    assert.ok(!t.fog.cells(MIO).visible.includes(bar), 'not seen from the yard');
    await t.fog.close();

    const again = table(scene, [makeToken('t-ilya', 'ilya', { p: yard }), makeToken('t-npc', 'npc', { p: host })], dir);
    await again.fog.settled();
    assert.deepEqual(idsIn(again.fog.cells(MIO).explored), want, 'a restart keeps the explored set');
    assert.equal(again.fog.verdict(MIO, 't:t-npc'), 'ghost');
    assert.equal(again.fog.met(MIO, 't-npc'), true);
    await again.fog.close();
  });

  test('the synthetic warehouse: through the doorway to the next room and back', async () => {
    const w = syntheticWarehouse();
    const scene = {
      hash: 'warehouse', triangles: w.triangles, frames: new Map(),
      geometry: { mesh: null, origin: [0, 0, 0], frames: [], parts: [{ id: 'room-0', min: [0, -1, 0], max: [13, 8, 15] }] },
    };
    const ref = createSight(w.triangles, { parts: scene.geometry.parts });
    // Ilya in room 0 by its north wall; the host in room 1 to the north-east, hidden by the wall beside the doorway
    const start = [4, 0, 13], doorway = [6.5, 0, 15], host = [9, 0, 28];
    const dir = scratch('fog-walk-warehouse');
    const t = table(scene, [makeToken('t-ilya', 'ilya', { p: start }), makeToken('t-npc', 'npc', { p: host })], dir);
    await t.fog.settled();
    assert.equal(t.fog.verdict(MIO, 't:t-npc'), 'none');
    t.move('t-ilya', doorway);
    assert.equal(t.fog.verdict(MIO, 't:t-npc'), 'live', 'seen through the doorway');
    t.move('t-ilya', start);
    assert.equal(t.fog.verdict(MIO, 't:t-npc'), 'ghost');
    await t.fog.settled();
    const cells = t.fog.cells(MIO);
    assert.deepEqual(idsIn(cells.explored), expectedExplored(ref, [start, doorway, start]));
    assert.deepEqual(cells.parts.visible, ['room-0']);
    assert.deepEqual(cells.parts.explored, ['room-0']);
    const stats = t.fog.stats();
    assert.ok(stats.buildMs > 0 && stats.cellsMaxMs > 0);
    await t.fog.close();
  });
});
