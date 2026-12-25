// The sight geometry of the example scene, built in Node as the GM page builds it, against the scene's own room data:
// every solid closed and outward wound, each side of the room made of boxes inside its slab with its openings free,
// the floor under the outline, and segments the core cuts where the drawn walls, deck, stairs and floor stand and
// passes where the door and the windows are.

import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { decodeSight, sightHash } from '../shared/sight/file.ts';
import { buildSolids, solidCheck, trianglesOf } from '../shared/sight/solids.ts';
import { indexTriangles, segmentBlocker } from '../shared/sight/tris.ts';
import { sceneSightInNode } from '../tools/scene-node.mjs';

// the scene's numbers, as its file declares them (its engine imports resolve only once scene-node has hooked in)
const { D, DOOR, GALLERY_D, GALLERY_Y, STAIRS, W } = await (async () => {
  await sceneSightInNode('example');
  return import('../scenes/example/scene.ts');
})();

/** @type {Awaited<ReturnType<typeof sceneSightInNode>>} */
let s;
/** @type {ReturnType<typeof indexTriangles>} */
let index;
/** The example's origin: local (0, 0, 0) is world (-7, 0, -5). */
const O = [-W / 2, 0, -D / 2];

before(async () => {
  s = await sceneSightInNode('example');
  index = indexTriangles(trianglesOf(s.geometry.mesh));
});

/** Whether the segment between two local points of the scene is cut by the sight triangles. */
function blocked(a, b) {
  return segmentBlocker(index, a[0] + O[0], a[1] + O[1], a[2] + O[2], b[0] + O[0], b[1] + O[1], b[2] + O[2], -1) >= 0;
}

/** World box of nine-number triangles. */
function boundsOf(vertices) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], vertices[i + k]);
      max[k] = Math.max(max[k], vertices[i + k]);
    }
  }
  return { min, max };
}

test('every solid is closed and wound outward; only the ground plane had to be thickened; nothing was dropped', () => {
  const { mesh } = s.geometry;
  const n = mesh.solids.length - 1;
  assert.ok(n > 100, `${n} solids`);
  for (let i = 0; i < n; i++) {
    const c = solidCheck(mesh, i);
    assert.equal(c.closed, true, `solid ${i} is open`);
    assert.ok(c.volume > 0, `solid ${i} is inside out (${c.volume})`);
  }
  assert.equal(s.report.parts, s.parts.length);
  assert.equal(s.report.thickened, 1);
  assert.equal(s.report.closed, s.parts.length - 1);
  assert.equal(s.report.flipped, 0);
  assert.equal(s.report.dropped, 0);
});

test('the bytes hold the same geometry, and a second build gives the same bytes and hash', async () => {
  const back = decodeSight(s.bytes);
  assert.deepEqual([...back.mesh.indices], [...s.geometry.mesh.indices]);
  assert.equal(sightHash(s.bytes), s.hash);
  const again = await sceneSightInNode('example');
  assert.equal(again.hash, s.hash);
  assert.deepEqual(again.bytes, s.bytes);
});

test('each side of the room: its parts are closed boxes inside the side\'s slab, as many solids as parts, openings free', () => {
  const [room] = s.built.rooms;
  assert.equal(room.sides.length, 4);
  for (const side of room.sides) {
    const parts = s.parts.filter((p) => p.tag === side.key || p.tag?.startsWith(`${side.key}#f`));
    assert.ok(parts.length >= 7, `${side.key}: ${parts.length} parts`);
    const { mesh, report } = buildSolids(parts.map((p) => p.tris));
    assert.equal(mesh.solids.length - 1, parts.length, `${side.key}: one solid per part`);
    assert.equal(report.closed, parts.length);
    // into the side's frame: s along it, y up from its floor, z out of the room's inside face
    const c = Math.cos(side.ry), sn = Math.sin(side.ry);
    const local = (x, y, z) => {
      const dx = x - side.origin.x, dz = z - side.origin.z;
      return [dx * c - dz * sn, y - side.origin.y, dx * sn + dz * c];
    };
    for (let i = 0; i < parts.length; i++) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let t = mesh.solids[i] * 3; t < mesh.solids[i + 1] * 3; t++) {
        const v = mesh.indices[t] * 3;
        const p = local(mesh.vertices[v], mesh.vertices[v + 1], mesh.vertices[v + 2]);
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], p[k]);
          max[k] = Math.max(max[k], p[k]);
        }
      }
      const e = 2e-3;
      assert.ok(min[0] >= -0.11 - e && max[0] <= side.len + 0.11 + e, `${side.key} solid ${i} along: ${min[0]}..${max[0]}`);
      assert.ok(min[1] >= -e && max[1] <= side.height + e, `${side.key} solid ${i} height: ${min[1]}..${max[1]}`);
      assert.ok(min[2] >= -side.t - 0.1 - e && max[2] <= 0.1 + e, `${side.key} solid ${i} across: ${min[2]}..${max[2]}`);
      for (const o of side.openings) {
        // the cap trim of the cut line runs 1 cm past the ends of its span, into an opening beside it, as drawn
        const es = 0.011 + e;
        const inside = max[0] > o.s0 + es && min[0] < o.s1 - es &&max[1] > o.sill + e && min[1] < o.top - e && max[2] > -side.t + e && min[2] < -e;
        assert.ok(!inside, `${side.key} solid ${i} fills an opening at ${o.s0}..${o.s1}: ${min} .. ${max}`);
      }
    }
  }
});

test('the floor is one closed slab under the outline, 30 cm deep', () => {
  const parts = s.parts.filter((p) => p.tag === 'room-floor');
  assert.equal(parts.length, 1);
  const { min, max } = boundsOf(parts[0].tris);
  const near = (a, b) => Math.abs(a - b) < 1e-3;
  assert.ok(near(min[0], O[0]) && near(max[0], O[0] + W) && near(min[2], O[2]) && near(max[2], O[2] + D), JSON.stringify({ min, max }));
  assert.ok(near(min[1], -0.3) && near(max[1], 0));
});

test('the walls block outside their openings, below and above them; the door and the windows let the view through', () => {
  // back wall, low and high; front wall beside the door; right wall above the stairs; left wall away from its window
  assert.ok(blocked([11, 1.5, 5], [11, 1.5, -1]));
  assert.ok(blocked([11, 4.5, 2], [11, 4.5, -1]));
  assert.ok(blocked([6, 1.5, D - 1], [6, 1.5, D + 1]));
  assert.ok(blocked([12, 4.5, 6], [W + 1, 4.5, 6]));
  assert.ok(blocked([1, 1.5, 8], [-1, 1.5, 8]));
  // under the sill and over the lintel of the front window, over the door
  assert.ok(blocked([4, 0.5, D - 1], [4, 0.5, D + 1]));
  assert.ok(blocked([4, 2.6, D - 1], [4, 2.6, D + 1]));
  assert.ok(blocked([DOOR.x, DOOR.height + 0.5, D - 1], [DOOR.x, DOOR.height + 0.5, D + 1]));
  // through the openings
  assert.ok(!blocked([DOOR.x, 1.2, D - 1], [DOOR.x, 1.2, D + 1]), 'the door');
  assert.ok(!blocked([4, 1.5, D - 1], [4, 1.5, D + 1]), 'the front window');
  assert.ok(!blocked([1, 1.5, 2], [-1, 1.5, 2]), 'the left window');
  assert.ok(!blocked([W - 1, 1.5, 1.8], [W + 1, 1.5, 1.8]), 'the right window');
});

test('the deck between the levels, the stairs and the floors block; the objects (tables, bar) do not', () => {
  // from the gallery down through the deck, and up from the hall
  assert.ok(blocked([7, GALLERY_Y + 1.6, 1.5], [7, 1, 1.5]));
  assert.ok(blocked([7, 1.6, 2], [7, GALLERY_Y + 1, 2]));
  // the edge of the gallery is open: from the gallery down into the hall beyond it
  assert.ok(!blocked([7, GALLERY_Y + 1.6, GALLERY_D - 0.5], [7, 1, GALLERY_D + 3]));
  // across the flight of stairs, low down
  assert.ok(blocked([STAIRS.x0 - 0.5, 0.5, 8], [STAIRS.x1 + 0.05, 0.5, 8]));
  // the hall floor and the yard's ground
  assert.ok(blocked([5, 1, 5], [5, -1, 5]));
  assert.ok(blocked([5, 1, D + 5], [5, -1, D + 5]));
  // the round tables and the bar are objects: their states hide, not their triangles
  assert.ok(!blocked([4, 0.9, 6.4], [6.5, 0.9, 6.4]), 'a table');
  assert.ok(!blocked([1, 0.6, 5.7], [3, 0.6, 5.7]), 'the bar');
});

test('the frames of the things of the scene file go with the geometry, pivot and box as built', () => {
  const keys = s.geometry.frames.map((f) => f.key);
  assert.deepEqual(keys, ['bar', 'chest', 'table-1', 'table-2', 'table-3', 'well']);
  const bar = s.geometry.frames.find((f) => f.key === 'bar');
  const piece = s.pieces.get('bar');
  assert.ok(Math.abs(bar.origin[0] - piece.pivot.x) < 1e-3 && Math.abs(bar.origin[1] - piece.pivot.y) < 1e-3);
  assert.ok(Math.abs(bar.max[1] - (piece.box.max.y - piece.pivot.y)) < 1e-3);
  assert.deepEqual(s.geometry.origin, O);
});

test('kit geometry blocks unless the scene says otherwise: the crates and the beds block; the railing, the bottles, the stools and the fence do not', () => {
  // a crate and a bed on the gallery, built with no word about sight
  assert.ok(blocked([0.5, GALLERY_Y + 0.4, 0.8], [2.0, GALLERY_Y + 0.4, 0.8]), 'a crate');
  assert.ok(blocked([7.4, GALLERY_Y + 0.3, 1.1], [9.0, GALLERY_Y + 0.3, 1.1]), 'a bed');
  // through a bar and through the top rail of the railing, opted out
  assert.ok(!blocked([0.75, GALLERY_Y + 0.5, GALLERY_D - 1], [0.75, GALLERY_Y + 0.5, GALLERY_D + 1]), 'a railing bar');
  assert.ok(!blocked([0.45, GALLERY_Y + 0.98, GALLERY_D - 1], [0.45, GALLERY_Y + 0.98, GALLERY_D + 1]), 'the top rail');
  // down through a bottle shelf behind the bar, across a stool, across a fence post
  assert.ok(!blocked([0.2, 1.0, 4.9], [0.2, 1.6, 4.9]), 'a shelf with bottles');
  assert.ok(!blocked([2.7, 0.77, 3.9], [2.7, 0.77, 4.5]), 'a stool');
  assert.ok(!blocked([0, 0.5, D + 7], [0, 0.5, D + 9]), 'a fence post');
});

test('the hole under the trapdoor is drawn only while the lid is off it: from afar it showed through the shut lid', () => {
  const [hole] = s.built.levels.flatMap((l) => l.group.children).filter((o) => o.material?.color?.getHex() === 0x141414 && o.geometry.type === 'PlaneGeometry');
  const lid = s.built.actions.find((a) => a.id === 'trapdoor');
  assert.equal(hole.visible, false);
  lid.start();
  const drawn = [];
  for (let t = 0; t < 70; t++) if (lid.update(0.1)) drawn.push(hole.visible);
  assert.ok(drawn.length > 50 && drawn.every(Boolean));
  assert.equal(hole.visible, false);
});
