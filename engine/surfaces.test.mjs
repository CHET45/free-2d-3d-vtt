// Where a figurine can be put and what covers one, by real rays through a built scene: a hall with a gallery over its back,
// a stair up to it, a cutaway, a roof and things of the scene file.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { room } from './room.ts';
import { createBuilder } from './scene.ts';
import { createScenePieces } from './scene-pieces.ts';
import { stairs } from './stairs.ts';
import { createSurfaces, LOOSE, WALKED, WALL_FOOT } from './surfaces.ts';
import { pickToken } from './table/tokens/pick.ts';

const RECT = { left: 40, top: 30, width: 1600, height: 900 };
const UP = 3.2;

function hall() {
  const made = {};
  const m = new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
  m.glass.transparent = true;
  const scene = new THREE.Scene();
  const def = {
    title: 't', build() {}, views: [{ id: 'v', label: 'v', position: [7, 14, 22], target: [7, 0, 4] }],
    levels: [{ id: 'ground', name: 'Зал', y: 0 }, { id: 'gallery', name: 'Галерея', y: UP }],
  };
  const { builder: b, finish } = createBuilder(def, scene, m);
  room(b, {
    outline: [[0, 0], [14, 0], [14, 10], [0, 10]], height: 6, cut: 1.2, outer: m.siding, inner: m.plaster, trim: m.darkWood, floor: m.floor,
    // the door in the front wall: x from 9 to 11
    openings: [{ wall: 2, at: 4, width: 2, height: 2.4 }],
  });
  const up = b.kit('gallery');
  const low = b.kit();
  up.span(0, UP - 0.2, 0, 14, UP, 3.5, m.deck);
  up.span(0, UP + 0.95, 3.38, 12, UP + 1.02, 3.5, m.darkWood);
  stairs(b, { from: [13.1, 9], to: [13.1, 3.5], width: 1.4, y1: UP, steps: 16, material: m.darkWood });
  // the yard
  low.span(-20, -0.4, -20, 28, -0.35, 34, m.dirt);
  low.span(5.5, 0, 6.8, 5.6, 2, 7.8, m.glass);
  low.block(0.8, 0.8, 0.8, m.lightWood, 3, 0, 8.5);
  // a pit with a beam over it and nothing else, far from the house
  low.span(29.9, -0.1, 0, 30.1, 0.1, 6, m.beam);
  b.object({ id: 'table', name: 'Стол' }, (k) => k.block(1.6, 0.8, 1, m.lightWood, 8, 0, 6.5));
  b.object({ id: 'dais', name: 'Помост', walk: true }, (k) => k.block(0.4, 0.8, 1.4, m.lightWood, 2, 0, 6));
  b.object({ id: 'raft', name: 'Плот' }, (k) => k.block(3, 0.4, 3, m.lightWood, 34, 0, 3));
  b.roof.span(-0.5, 7, -0.5, 14.5, 7.2, 10.5, m.roof);
  const built = finish();
  const pieces = createScenePieces(built);
  const camera = new THREE.PerspectiveCamera(40, RECT.width / RECT.height, 0.1, 500);
  const standOn = [...built.levels.map((l) => l.group), built.scenery];
  const s = createSurfaces({ camera, canvas: { getBoundingClientRect: () => RECT }, standOn, built, pieces });
  const look = (from, to = [7, 0, 4]) => {
    camera.position.set(...from);
    camera.lookAt(...to);
    camera.updateMatrixWorld();
    // the cutaway of app.ts
    for (const w of built.walls) w.upper.visible = camera.position.clone().sub(w.point).dot(w.outward) <= 0;
    scene.updateMatrixWorld(true);
  };
  const at = (x, y, z) => {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return [RECT.left + (v.x * 0.5 + 0.5) * RECT.width, RECT.top + (-v.y * 0.5 + 0.5) * RECT.height];
  };
  built.roof.visible = false;
  look([7, 14, 22]);
  return { b, built, pieces, camera, standOn, s, look, at, gallery: built.levels[1].group, scene };
}
const FEET = { feet: true };
const level = (p, y, text) => assert.ok(p && Math.abs(p.y - y) < 1e-5, `${text ?? ''} ${p?.y}`);
const near = (p, [x, y, z], text) => assert.ok(p && Math.hypot(p.x - x, p.y - y, p.z - z) < 0.02, `${text ?? ''} ${p && p.toArray().map((n) => n.toFixed(2))}`);
const figure = (id, x, y, z, over = {}) => ({ id, feet: new THREE.Vector3(x, y, z), height: 1.75, radius: 0.3, plate: null, own: false, selected: false, ...over });

test('a figurine lands on floors, stairs, the gallery and a thing one walks on, as before', () => {
  const { s, at } = hall();
  for (const p of [[7, 0, 8.8], [5, UP, 2], [13.1, 1.6, 6.3], [3, 0.8, 8.5], [2, 0.8, 6], [7, -0.35, 14]]) {
    near(s.pickGround(...at(...p), FEET), p);
    near(s.groundBelow(new THREE.Vector3(...p), 1.2, FEET), p, 'from above');
  }
});

test('a press on the riser of a step is a press on that step, all the way up the flight and from every row of pixels', () => {
  const { s, at } = hall();
  const [run, rise] = [5.5 / 16, UP / 16];
  for (let i = 0; i < 16; i++) {
    const p = s.pickGround(...at(13.1, (i + 0.5) * rise, 9 - i * run), FEET);
    level(p, (i + 1) * rise, `riser ${i + 1}`);
    assert.ok(p.z < 9 - i * run && p.z > 9 - (i + 1) * run, `on its tread: ${p.z}`);
  }
  const [x0, y0] = at(13.1, 0, 9);
  const [x1, y1] = at(13.1, UP, 3.5);
  for (let y = 0; y <= 300; y++) {
    const p = s.pickGround(x0 + (x1 - x0) * y / 300, y0 + (y1 - y0) * y / 300, FEET);
    const tread = Math.ceil((9 - p.z) / run) * rise;
    assert.ok(Math.abs(p.y - Math.min(tread, UP)) < 1e-3, `row ${y}: ${p.toArray().map((n) => n.toFixed(2))}`);
  }
});

test('the side of a flight and of a crate puts one before it, never inside; under a gallery one stands as before', () => {
  const { s, at, look } = hall();
  // from the left the flight shows its side
  look([2, 9, 7], [13, 0, 6]);
  const beside = s.pickGround(...at(12.4, 0.9, 5.5), FEET);
  level(beside, 0, 'the floor before the flight');
  assert.ok(beside.x < 12.4 && beside.x > 11.8, String(beside.x));
  level(s.pickGround(...at(12.4, 0.1, 8.9), FEET), UP / 16, 'its first step one steps on from the side too');
  look([7, 14, 22]);
  const crate = s.pickGround(...at(3, 0.4, 8.9), FEET);
  level(crate, 0);
  assert.ok(crate.z > 8.9, `before the crate: ${crate.z}`);
  // under the deck, seen from low before the house: the ray passes under its edge or through a post
  look([5, 2.4, 16], [5, 0.5, 0]);
  near(s.pickGround(...at(5, 0, 2), FEET), [5, 0, 2]);
});

test('not on the cut edge of a wall, nor on a lintel or the top of a wall that stands', () => {
  const { s, at, look } = hall();
  const edge = at(7, 1.24, 10.1);
  near(s.pickGround(...edge), [7, 1.24, 10.1], 'a thing may lie there');
  const p = s.pickGround(...edge, FEET);
  level(p, 0, 'the floor behind it');
  assert.ok(p.z < 10);
  near(s.groundBelow(new THREE.Vector3(7, 0.3, 10.1), 1.2, FEET), [7, -0.35, 10.1]);
  // from the back the front wall stands: what is behind it is out of sight, so the hand waits
  look([10, 16, -6], [10, 0, 10]);
  const [top, lintel] = [at(7, 6, 10.1), at(10, 2.52, 10.05)];
  near(s.pickGround(...top), [7, 6, 10.1]);
  near(s.pickGround(...lintel), [10, 2.52, 10.05]);
  level(s.pickGround(...top, FEET), -0.35, 'far enough behind it for the head to show');
  assert.equal(s.pickGround(...lintel, FEET), null);
  assert.equal(s.pickGround(...at(5, 1, 9.99), FEET), null, 'nor through its side');
  level(s.pickGround(...at(10, 0.02, 9), FEET), 0);
});

test('not on a rail, but a beam over nothing is a bridge', () => {
  const { s, at, look } = hall();
  near(s.pickGround(...at(5, UP + 1.02, 3.45)), [5, UP + 1.02, 3.45]);
  level(s.pickGround(...at(5, UP + 1.02, 3.45), FEET), UP, 'the deck behind it');
  look([35, 9, 12], [30, 0, 3]);
  near(s.pickGround(...at(30, 0.1, 3), FEET), [30, 0.1, 3]);
});

test('not on a thing the scene lets nobody stand on, unless the table does or nothing else is there', () => {
  const { s, at, look } = hall();
  const top = at(8, 0.8, 6.5);
  near(s.pickGround(...top), [8, 0.8, 6.5]);
  level(s.pickGround(...top, FEET), 0);
  s.setWalk((key) => key === 'table');
  near(s.pickGround(...top, FEET), [8, 0.8, 6.5]);
  s.setWalk(() => null);
  level(s.pickGround(...top, FEET), 0);
  look([38, 9, 12], [34, 0, 3]);
  near(s.pickGround(...at(34, 0.4, 3), FEET), [34, 0.4, 3], 'the only thing there is');
});

test('a lifted wall and a lifted thing are what they were', () => {
  const { s, at, pieces, scene } = hall();
  pieces.lift('room-wall-2');
  pieces.lift('table');
  scene.updateMatrixWorld(true);
  near(s.pickGround(...at(7, 1.24, 10.1)), [7, 1.24, 10.1]);
  level(s.pickGround(...at(7, 1.24, 10.1), FEET), 0);
  level(s.pickGround(...at(8, 0.8, 6.5), FEET), 0);
});

test('under a hidden level the spot is on the floor seen there', () => {
  const { s, at, gallery } = hall();
  gallery.visible = false;
  const p = s.pickGround(...at(5, 0, 2), FEET);
  near(p, [5, 0, 2]);
  const over = new THREE.Vector3(5, 3, 2);
  level(s.groundBelow(over), UP, 'who stands on it keeps standing');
  level(s.groundBelow(over, 1.2, { feet: true, shown: true }), 0);
});

test('a wall of an upper floor does not let a figurine down to the storey below', () => {
  const { s, at, gallery, scene } = hall();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 1.2, 0.25), new THREE.MeshStandardMaterial());
  wall.position.set(5, UP + 0.6, 0.2);
  wall.userData[WALL_FOOT] = UP;
  gallery.add(wall);
  scene.updateMatrixWorld(true);
  const top = at(5, UP + 1.2, 0.2);
  near(s.pickGround(...top), [5, UP + 1.2, 0.2]);
  assert.equal(s.pickGround(...top, FEET), null);
  near(s.pickGround(...at(5, UP, 1.5), FEET), [5, UP, 1.5]);
});

test('a drawn roof lets nobody through; the table\'s own narrow plank is stood on', () => {
  const { s, at, built, scene } = hall();
  const plank = new THREE.Group();
  plank.userData[WALKED] = true;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 2), new THREE.MeshStandardMaterial());
  mesh.position.set(10, 1, 7);
  plank.add(mesh);
  built.levels[0].group.add(plank);
  scene.updateMatrixWorld(true);
  near(s.pickGround(...at(10, 1.05, 7), FEET), [10, 1.05, 7]);
  built.roof.visible = true;
  assert.equal(s.pickGround(...at(7, 7.2, 5), FEET), null);
});

test('the ruler and a mark take the floor where a figurine would, and a wall or a table as themselves', () => {
  const { s, at, gallery, built, scene } = hall();
  const edge = at(7, 1.24, 10.1);
  assert.deepEqual(s.pickSpot(...edge), s.pickGround(...edge, FEET));
  near(s.pickSpot(...at(5, UP, 2)), [5, UP, 2]);
  near(s.pickSpot(...at(8, 0.8, 6.5)), [8, 0.8, 6.5]);
  near(s.pickSpot(...at(5, 5, 0.02)), [5, 5, 0.02], 'the side of the back wall');
  // a wall of a raised map is looked over, as on the flat page
  const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 1.2, 0.25), new THREE.MeshStandardMaterial());
  wall.position.set(5, UP + 0.6, 2.5);
  wall.userData[WALL_FOOT] = UP;
  gallery.add(wall);
  scene.updateMatrixWorld(true);
  assert.ok(Math.abs(s.pickSpot(...at(5, UP + 0.6, 2.62)).y - UP) < 1e-6);
  built.roof.visible = true;
  near(s.pickSpot(...at(7, 7.2, 5)), [7, 7.2, 5]);
});

/** The figurine at a world point of the screen, 8 px of slack. */
const pickOn = ({ s, camera, at }, items, p, slack = 8) => pickToken(items, camera, RECT, ...at(...p), slack, s.depthAt)?.id ?? null;

test('nobody is picked through the floor of the gallery; with the gallery hidden he is', () => {
  const h = hall();
  h.look([7, 24, 14]);
  const below = figure('below', 5, 0, 1.2);
  assert.equal(pickToken([below], h.camera, RECT, ...h.at(5, 0.9, 1.2), 8)?.id, 'below', 'without the ray it is in reach');
  assert.equal(pickOn(h, [below], [5, 0.9, 1.2]), null);
  // over one's own figurine up there the other one, nearer to the pointer, does not take the click
  const mine = figure('mine', 5.25, UP, 1.5);
  assert.equal(pickOn(h, [below, mine], [5.25, UP + 0.3, 1.5]), 'mine');
  h.gallery.visible = false;
  assert.equal(pickOn(h, [below], [5, 0.9, 1.2]), 'below');
});

test('behind a wall that stands he is out of reach, behind one cut down he is not', () => {
  const h = hall();
  const inside = figure('in', 7, 0, 8.5);
  assert.equal(pickOn(h, [inside], [7, 1, 8.5]), 'in');
  for (const w of h.built.walls) w.upper.visible = true;
  h.camera.position.set(7, 4, 24);
  h.camera.lookAt(7, 1, 4);
  h.camera.updateMatrixWorld();
  assert.equal(pickOn(h, [inside], [7, 1, 8.5]), null);
  // the plate over the wall is drawn: a click on it is meant
  const [x, y] = h.at(7, 1.8, 8.5);
  const plate = { x: x - 40, y: y - 30, w: 80, h: 24 };
  const labelled = figure('in', 7, 0, 8.5, { plate });
  assert.equal(pickToken([labelled], h.camera, RECT, x, y - 20, 8, h.s.depthAt)?.id, 'in');
  // someone seen under the pointer comes before the plate of one who is not
  const before = figure('out', 7, -0.35, 12);
  const [bx, by] = h.at(7, 1, 12);
  const over = figure('in', 7, 0, 8.5, { plate: { x: bx - 40, y: by - 12, w: 80, h: 24 }, own: true });
  assert.equal(pickToken([over, before], h.camera, RECT, bx, by, 8, h.s.depthAt)?.id, 'out');
});

test('any part that shows over or beside a table picks, the table itself does not', () => {
  const h = hall();
  h.look([8, 5, 17], [8, 0, 6]);
  const guest = figure('guest', 8, 0, 5.6);
  assert.equal(pickOn(h, [guest], [8, 1.5, 5.6], 0), 'guest');
  assert.equal(pickOn(h, [guest], [8, 0.3, 5.6], 0), null);
  // half behind the side of the table: the half that shows
  const side = figure('side', 8.85, 0, 5.6);
  assert.equal(pickOn(h, [side], [9.05, 0.5, 5.6], 0), 'side');
});

test('the floor before the feet and glass cover nobody, a near miss still counts', () => {
  const h = hall();
  h.look([7, 2.2, 22], [7, 0.5, 8]);
  for (const w of h.built.walls) w.upper.visible = false;
  const yard = figure('yard', 7, -0.35, 13);
  const [x, y] = h.at(7, -0.35, 13);
  assert.equal(pickToken([yard], h.camera, RECT, x, y + 20, 18, h.s.depthAt)?.id, 'yard', 'a finger under the feet');
  h.look([5.55, 6, 16], [5.55, 0, 6]);
  assert.equal(pickOn(h, [figure('g', 5.55, 0, 6)], [5.55, 1.2, 6]), 'g');
});

test('what the table adds covers too, until it is taken away', () => {
  const h = hall();
  const guest = figure('guest', 11, 0, 5);
  const crate = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 0.4), new THREE.MeshStandardMaterial());
  crate.position.set(11, 1.5, 6);
  h.scene.add(crate);
  h.scene.updateMatrixWorld(true);
  assert.equal(pickOn(h, [guest], [11, 1, 5]), 'guest');
  const off = h.s.addScreens(() => [crate]);
  assert.equal(pickOn(h, [guest], [11, 1, 5]), null);
  // the game master sees through a hidden thing
  crate.material.transparent = true;
  assert.equal(pickOn(h, [guest], [11, 1, 5]), 'guest');
  crate.material.transparent = false;
  off();
  assert.equal(pickOn(h, [guest], [11, 1, 5]), 'guest');
});

test('no ray is cast while the pointer is at no figurine, and at most two for one', () => {
  const h = hall();
  h.look([7, 24, 14]);
  let rays = 0;
  const depthAt = (x, y) => (rays++, h.s.depthAt(x, y));
  const items = [figure('a', 5, 0, 1.2), figure('b', 7, 0, 8.5)];
  pickToken(items, h.camera, RECT, ...h.at(11, 0, 8), 8, depthAt);
  assert.equal(rays, 0);
  pickToken(items, h.camera, RECT, ...h.at(7, 1, 8.5), 8, depthAt);
  assert.equal(rays, 1);
  rays = 0;
  pickToken(items, h.camera, RECT, ...h.at(5, 1, 1.2), 8, depthAt);
  assert.equal(rays, 2);
});

/** Boxes of one group nobody took apart, as a level out of a file has them; the cutaway leaves 3 metres of it. */
function loose(blocks) {
  const scene = new THREE.Scene();
  const { builder: b, finish } = createBuilder({ title: 't', build() {}, views: [] }, scene, {});
  const model = new THREE.Group();
  for (const [min, max] of blocks) {
    const size = max.map((v, k) => v - min[k]);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size).translate(...min.map((v, k) => v + size[k] / 2)), new THREE.MeshStandardMaterial());
    model.add(mesh);
  }
  b.kit().model(model, 0, 0, 0);
  b.level().userData[LOOSE] = 3;
  const built = finish();
  scene.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera(40, RECT.width / RECT.height, 0.1, 500);
  const s = createSurfaces({ camera, canvas: { getBoundingClientRect: () => RECT }, standOn: [...built.levels.map((l) => l.group), built.scenery], built, pieces: createScenePieces(built) });
  const press = (from, [x, y, z]) => {
    camera.position.set(...from);
    camera.lookAt(6, 0, 3);
    camera.updateMatrixWorld();
    const v = new THREE.Vector3(x, y, z).project(camera);
    return s.pickGround(RECT.left + (v.x * 0.5 + 0.5) * RECT.width, RECT.top + (-v.y * 0.5 + 0.5) * RECT.height, FEET);
  };
  return { s, press };
}

test('a level out of a file: no place on its walls, its rails and its low walls, however thick, nor inside of them', () => {
  const { s, press } = loose([
    [[0, -0.2, 0], [12, 0, 6]], [[0, 0, -0.8], [12, 3, 0]], [[5.9, 0, 0], [6.1, 3, 4]], [[2, 0, 3], [2.1, 1, 5]], [[9, 0, 1], [9.4, 2, 4]],
    [[7, 0, 4.5], [8, 0.8, 5.5]], [[12, -0.2, 2.8], [16, 0, 3.2]],
  ]);
  for (const from of [[6, 14, 20], [16, 16, 10], [3, 22, 4]]) {
    for (const on of [[4, 3, -0.4], [6, 3, 2], [2.05, 1, 4], [9.2, 2, 2.5]]) {
      const p = press(from, on);
      assert.ok(p === null || p.y < 0.01, `${on} from ${from}: ${p?.toArray()}`);
      assert.ok(!p || !(p.z < 0 || (p.x > 5.9 && p.x < 6.1 && p.z < 4) || (p.x > 9 && p.x < 9.4 && p.z > 1 && p.z < 4)), `inside of a wall: ${p?.toArray()}`);
      assert.equal(s.groundBelow(new THREE.Vector3(...on), 1.2, FEET), null, 'straight down there is only the wall');
    }
    for (const on of [[4, 0, 2], [3, 0, 0.15], [7.5, 0.8, 5], [14, 0, 3]]) near(press(from, on), on, `${on} from ${from}`);
  }
});
