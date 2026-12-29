import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Vec3 } from '../shared/model.ts';
import type { SightBox } from '../shared/sight/boxes.ts';
import { CELL_RULES } from '../shared/sight/cells.ts';
import { createSight } from '../shared/sight/sight.ts';
import { sceneKit } from '../shared/sight/testkit.ts';
import { bitCount, createCellEngine, hasBit, idsOf, remapKeys } from './fog-cells.ts';
import type { FromCells, ToCells } from './fog-cells.ts';
import { unpackKeys } from './fog-keys.ts';
import { twoRooms } from './fog-testkit.ts';

const DOOR: SightBox = { id: 'door', center: [5, 1.1, 2.5], half: [0.05, 1.1, 0.5] };

function run(engine: ReturnType<typeof createCellEngine>, m: ToCells): FromCells {
  const out = engine.handle(m);
  assert.equal(out.length, 1, JSON.stringify(out.map((x) => x.t)));
  if (out[0].t === 'error') assert.fail(out[0].msg);
  return out[0];
}

const eye = (x: number, z: number): Vec3 => [x, 1.6, z];

describe('the cell engine of the fog', () => {
  const tris = twoRooms();

  test('builds a table, sees cells and keeps what a character explored', () => {
    const engine = createCellEngine();
    const ready = run(engine, { t: 'build', cellsId: 'a', hash: 'h', triangles: tris, occluders: [], splitters: [], parts: [] });
    assert.equal(ready.t, 'ready');
    if (ready.t !== 'ready') return;
    assert.ok(ready.count > 100);
    assert.equal(ready.keys.length, ready.count);
    assert.equal(ready.centres.length, ready.count * 3);
    const ref = createSight(tris);

    const a = run(engine, { t: 'see', char: 'c1', seq: 1, eyes: [eye(1, 1)], passed: [] });
    assert.equal(a.t, 'seen');
    if (a.t !== 'seen') return;
    assert.deepEqual([...a.visible], [...ref.visibleCells(eye(1, 1))]);
    assert.deepEqual([...a.added], [...a.visible], 'all of it is new');

    // the corner of room B behind the wall is hidden from the corner of room A
    const far = ref.cellOf([5.6, 0, 4.6], [0, 1, 0]);
    assert.ok(!a.visible.includes(far));

    const b = run(engine, { t: 'see', char: 'c1', seq: 2, eyes: [eye(9, 4)], passed: [] });
    if (b.t !== 'seen') return;
    assert.ok(b.visible.includes(far));
    assert.ok(b.added.length > 0 && b.added.length < b.visible.length, 'the doorway band was seen before');
    for (const i of b.added) assert.ok(!a.visible.includes(i));

    // another character explored nothing
    const c = run(engine, { t: 'see', char: 'c2', seq: 1, eyes: [], passed: [eye(9, 4)] });
    if (c.t !== 'seen') return;
    assert.equal(c.visible.length, 0, 'a passed eye adds to explored space only');
    assert.deepEqual([...c.added], [...b.visible]);
  });

  test('explored space put in the place of another: what is not in it is forgotten, and every character named gets its copy', () => {
    const engine = createCellEngine();
    const chars = [{ id: 'c1', keys: new Float64Array(0) }];
    assert.deepEqual(engine.handle({ t: 'load', cellsId: 'a', chars }), [], 'without a table its build brings them');
    const ready = run(engine, { t: 'build', cellsId: 'a', hash: 'h', triangles: tris, occluders: [], splitters: [], parts: [] });
    if (ready.t !== 'ready') return;
    const seen = run(engine, { t: 'see', char: 'c1', seq: 1, eyes: [eye(1, 1)], passed: [] });
    if (seen.t !== 'seen') return;
    const keys = Float64Array.from(seen.visible, (i) => ready.keys[i]);
    run(engine, { t: 'see', char: 'c1', seq: 2, eyes: [eye(9, 4)], passed: [] });
    run(engine, { t: 'see', char: 'c3', seq: 1, eyes: [eye(9, 4)], passed: [] });
    const out = engine.handle({ t: 'load', cellsId: 'a', chars: [{ id: 'c1', keys }, { id: 'c2', keys: new Float64Array(0) }] });
    assert.deepEqual(out.map((m) => (m.t === 'copied' ? [m.as, m.cellsId, idsOf(m.bits)] : m.t)), [['c1', 'a', seen.visible], ['c2', 'a', new Uint32Array(0)]]);
    const packed = run(engine, { t: 'pack', seq: 1 });
    assert.deepEqual(packed.t === 'packed' ? packed.chars.map((c) => [c.id, c.n]) : null, [['c1', keys.length], ['c2', 0]], 'the third has nothing any more');
  });

  test('a new table (a door that splits cells) carries explored space over by the cells’ centres', () => {
    const engine = createCellEngine();
    run(engine, { t: 'build', cellsId: 'a', hash: 'h', triangles: tris, occluders: [], splitters: [], parts: [] });
    const seenA = run(engine, { t: 'see', char: 'c1', seq: 1, eyes: [eye(1, 1)], passed: [] });
    if (seenA.t !== 'seen') return;
    // the door is in the splitters, open (no occluder): the rooms stay seen through it
    const ready = run(engine, { t: 'build', cellsId: 'b', hash: 'h', occluders: [], splitters: [DOOR], parts: [] });
    if (ready.t !== 'ready') return;
    const c1 = ready.explored.find((e) => e.id === 'c1');
    assert.ok(c1);
    const next = createSight(tris, { splitters: [DOOR] });
    const old = createSight(tris);
    // every explored centre of the old table lands on an explored cell of the new one, unless it is inside the door
    let checked = 0;
    for (const i of seenA.visible) {
      const p: Vec3 = [old.cells.surface[i * 3], old.cells.surface[i * 3 + 1], old.cells.surface[i * 3 + 2]];
      const n: Vec3 = [old.cells.normal[i * 3], old.cells.normal[i * 3 + 1], old.cells.normal[i * 3 + 2]];
      const j = next.cellOf(p, n);
      if (j < 0) continue;
      assert.ok(hasBit(c1.bits, j), `cell at ${p} lost`);
      checked++;
    }
    assert.ok(checked > 50);
    assert.equal(ready.kept + ready.dropped, seenA.visible.length);
    assert.ok(ready.dropped <= 4, `dropped ${ready.dropped}`);
  });

  test('after a restart explored space comes back by keys: exactly for the same table, by voxel otherwise', () => {
    const engine = createCellEngine();
    const r1 = run(engine, { t: 'build', cellsId: 'a', hash: 'h', triangles: tris, occluders: [], splitters: [], parts: [] });
    const s = run(engine, { t: 'see', char: 'c1', seq: 1, eyes: [eye(1, 1), eye(9, 4)], passed: [] });
    if (r1.t !== 'ready' || s.t !== 'seen') return;
    const keys = Float64Array.from(s.visible, (i) => r1.keys[i]);

    const same = createCellEngine();
    const r2 = run(same, { t: 'build', cellsId: 'a', hash: 'h', triangles: tris, occluders: [], splitters: [], parts: [], load: { cellsId: 'a', chars: [{ id: 'c1', keys }] } });
    if (r2.t !== 'ready') return;
    assert.deepEqual([...idsOf(r2.explored[0].bits)], [...s.visible]);
    assert.equal(r2.dropped, 0);

    // another table (the door splits the doorway): keys whose voxel now holds several cells are dropped
    const other = createCellEngine();
    const r3 = run(other, { t: 'build', cellsId: 'b', hash: 'h', triangles: tris, occluders: [], splitters: [DOOR], parts: [], load: { cellsId: 'a', chars: [{ id: 'c1', keys }] } });
    if (r3.t !== 'ready') return;
    assert.equal(r3.kept + r3.dropped, keys.length);
    assert.ok(r3.kept > keys.length * 0.9, `kept ${r3.kept} of ${keys.length}`);
    assert.equal(bitCount(r3.explored[0].bits), r3.kept);

    // what the old table was built of is at hand: as exactly as from a table held
    const from = createCellEngine();
    const r4 = run(from, { t: 'build', cellsId: 'b', hash: 'h', triangles: tris, occluders: [], splitters: [DOOR], parts: [], load: { cellsId: 'a', chars: [{ id: 'c1', keys }], from: { triangles: tris, splitters: [], rules: CELL_RULES } } });
    const held = run(engine, { t: 'build', cellsId: 'b', hash: 'h', occluders: [], splitters: [DOOR], parts: [] });
    assert.ok(r4.t === 'ready' && held.t === 'ready');
    assert.deepEqual(r4.explored, held.explored);
    assert.ok(r4.dropped < r3.dropped, `${r4.dropped} of ${r3.dropped}`);
  });

  test('what was explored under the rules of an older version comes over from the table they gave', () => {
    // a wall with a board 10 cm before a part of it: the first rules had cells on the wall behind the board as well
    const kit = sceneKit();
    kit.box([0, -0.2, 0], [6, 0, 4]);
    kit.box([0, 0, 0], [6, 3, 0.2]);
    kit.box([1.3, 0.8, 0.3], [2.7, 1.9, 0.32]);
    const triangles = kit.triangles();
    const old = createSight(triangles, { splitters: [], rules: 1 }).cells, now = createSight(triangles, { splitters: [] }).cells;
    assert.ok(old.count > now.count);
    const load = { cellsId: 'a', chars: [{ id: 'c1', keys: old.keys.slice() }] };
    const build = { t: 'build', cellsId: 'b', hash: 'h', triangles, occluders: [], splitters: [], parts: [] } as const;
    const blind = run(createCellEngine(), { ...build, occluders: [], splitters: [], parts: [], load });
    const told = run(createCellEngine(), { ...build, occluders: [], splitters: [], parts: [], load: { ...load, from: { triangles, splitters: [], rules: 1 } } });
    assert.ok(blind.t === 'ready' && told.t === 'ready');
    // all there is now was explored, and all of it still is
    assert.equal(bitCount(told.explored[0].bits), now.count);
    assert.ok(bitCount(blind.explored[0].bits) < now.count, 'the keys alone lose some');
  });

  test('remapKeys takes the one cell of a voxel and facing and drops a voxel with several', () => {
    const table = { count: 3, keys: Float64Array.from([32, 48, 49]) } as Parameters<typeof remapKeys>[0];
    const r = remapKeys(table, Float64Array.from([33, 50, 64]), false);
    assert.deepEqual([...idsOf(r.bits)], [0]);
    assert.equal(r.dropped, 2);
    const exact = remapKeys(table, Float64Array.from([49, 50]), true);
    assert.deepEqual([...idsOf(exact.bits)], [2]);
  });

  test('closed occluders, a reset and a drop', () => {
    const engine = createCellEngine();
    run(engine, { t: 'build', cellsId: 'a', hash: 'h', triangles: tris, occluders: [], splitters: [DOOR], parts: [] });
    const open = run(engine, { t: 'see', char: 'c1', seq: 1, eyes: [eye(1, 2.5)], passed: [] });
    assert.deepEqual(engine.handle({ t: 'occluders', boxes: [DOOR] }), []);
    const shut = run(engine, { t: 'see', char: 'c1', seq: 2, eyes: [eye(1, 2.5)], passed: [] });
    if (open.t !== 'seen' || shut.t !== 'seen') return;
    assert.ok(shut.visible.length < open.visible.length - 20, `${shut.visible.length} vs ${open.visible.length}`);
    assert.equal(shut.added.length, 0);
    engine.handle({ t: 'reset', chars: ['c1'] });
    const again = run(engine, { t: 'see', char: 'c1', seq: 3, eyes: [eye(1, 2.5)], passed: [] });
    if (again.t !== 'seen') return;
    assert.equal(again.added.length, again.visible.length);
    engine.handle({ t: 'drop' });
    const none = run(engine, { t: 'see', char: 'c1', seq: 4, eyes: [eye(1, 2.5)], passed: [] });
    if (none.t !== 'seen') return;
    assert.equal(none.cellsId, '');
    assert.equal(none.visible.length, 0);
  });

  test('pack gives every character’s explored keys for the memory file; a failed «see» names its character', () => {
    const engine = createCellEngine();
    const ready = run(engine, { t: 'build', cellsId: 'a', hash: 'h', triangles: tris, occluders: [], splitters: [], parts: [] });
    const seen = run(engine, { t: 'see', char: 'c1', seq: 1, eyes: [eye(1, 1)], passed: [] });
    if (ready.t !== 'ready' || seen.t !== 'seen') return;
    const packed = run(engine, { t: 'pack', seq: 7 });
    assert.equal(packed.t, 'packed');
    if (packed.t !== 'packed') return;
    assert.equal(packed.seq, 7);
    assert.equal(packed.cellsId, 'a');
    assert.equal(packed.chars.length, 1);
    assert.equal(packed.chars[0].n, seen.visible.length);
    assert.deepEqual([...unpackKeys(packed.chars[0].bytes, packed.chars[0].n)], [...seen.visible].map((i) => ready.keys[i]));
    // a «see» with a bad eye fails as an answer that names it
    const bad = engine.handle({ t: 'see', char: 'c1', seq: 2, eyes: [null as unknown as Vec3], passed: [] });
    assert.equal(bad[0].t, 'error');
    if (bad[0].t === 'error') assert.deepEqual([bad[0].op, bad[0].char, bad[0].seq], ['see', 'c1', 2]);
  });

  test('a build without the triangles of its geometry is an error, not a crash', () => {
    const engine = createCellEngine();
    const out = engine.handle({ t: 'build', cellsId: 'a', hash: 'zz', occluders: [], splitters: [], parts: [] });
    assert.equal(out[0].t, 'error');
  });
});

describe('the cells in the dark', () => {
  const RANGE = 3;
  const start = (occluders: SightBox[] = []) => {
    const engine = createCellEngine();
    run(engine, { t: 'build', cellsId: 'a', hash: 'h', triangles: twoRooms(), occluders, splitters: [], parts: [] });
    let seq = 0;
    const see = (x: number, z: number, range?: number) => {
      const r = run(engine, { t: 'see', char: 'c', seq: ++seq, eyes: [range === undefined ? eye(x, z) : [x, 1.6, z, range]], passed: [] });
      return r.t === 'seen' ? new Set(r.visible) : assert.fail();
    };
    return { engine, see };
  };
  const ref = createSight(twoRooms());
  const floor = (x: number, z: number) => ref.cellOf([x, 0, z], [0, 1, 0]);
  const lamp = { id: 'l', at: [8, 1, 2.5] as Vec3, r: 2 };

  test('an eye with a range sees that far, and past it what a lamp lights; an eye without one sees all', () => {
    const { engine, see } = start();
    const all = see(1, 2.5);
    const near = see(1, 2.5, RANGE);
    assert.ok(near.size > 0 && near.size < all.size);
    for (const i of near) assert.ok(all.has(i) && Math.hypot(ref.cells.point[i * 3] - 1, ref.cells.point[i * 3 + 1] - 1.6, ref.cells.point[i * 3 + 2] - 2.5) <= RANGE);
    assert.ok(all.has(floor(8, 2.5)) && !near.has(floor(8, 2.5)));
    assert.deepEqual(engine.handle({ t: 'lamps', list: [lamp] }), []);
    const lit = see(1, 2.5, RANGE);
    assert.ok(lit.has(floor(8, 2.5)));
    assert.ok(!lit.has(floor(4.4, 2.5)), 'neither near nor lit');
    for (const i of near) assert.ok(lit.has(i));
    for (const i of lit) assert.ok(all.has(i), 'a lamp shows nothing past a wall');
    assert.equal(see(1, 2.5).size, all.size, 'by day the lamps are not asked');
    engine.handle({ t: 'lamps', list: [] });
    assert.deepEqual(see(1, 2.5, RANGE), near);
  });

  test('a box that comes before a lamp or goes counts its light anew, the lamp’s own box does not shade it', () => {
    const { engine, see } = start();
    const wall: SightBox = { id: 'wall', center: [7.4, 1.5, 2.5], half: [0.05, 1.5, 2.5] };
    engine.handle({ t: 'lamps', list: [lamp] });
    assert.ok(see(6, 2.5, 0.5).has(floor(6.6, 2.5)));
    engine.handle({ t: 'occluders', boxes: [wall] });
    assert.ok(!see(6, 2.5, 0.5).has(floor(6.6, 2.5)));
    engine.handle({ t: 'occluders', boxes: [] });
    assert.ok(see(6, 2.5, 0.5).has(floor(6.6, 2.5)));
    engine.handle({ t: 'occluders', boxes: [{ id: 'lantern', center: [8, 1, 2.5], half: [0.2, 0.2, 0.2] }] });
    assert.ok(!see(6, 2.5, 0.5).has(floor(6.6, 2.5)));
    engine.handle({ t: 'lamps', list: [{ ...lamp, of: 'lantern' }] });
    assert.ok(see(6, 2.5, 0.5).has(floor(6.6, 2.5)));
  });
});
