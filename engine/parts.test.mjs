// engine/parts.test.mjs
// Parts of the map: their boxes (one list for the engine and the sight file), what joins a part, which parts a view
// draws (in the view, within its distance; hidden from the camera by a layer), and the mode of a decorative loop by distance.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { DECOR_FAR_M, PART_HIDDEN, PART_HIDDEN_LAYER, PART_MIN_PX, SLOW_BAND, createParts, decorMode, decorPlace, mapParts } from './parts.ts';

const mat = new THREE.MeshStandardMaterial();

function box(x, z, w = 2, h = 2, d = 2, y = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}

/** Three zones along x on one level (west, mid, east), 20 m apart, each 10 × 10 m; things inside and across. */
function map() {
  const scene = new THREE.Scene();
  const level = new THREE.Group();
  level.name = 'level-floor';
  scene.add(level);
  const zone = (id, x) => {
    const g = new THREE.Group();
    g.add(box(x - 4, -4, 2, 4, 2), box(x + 4, 4, 2, 4, 2));
    g.userData = { part: id, level: 'floor' };
    level.add(g);
    return g;
  };
  const west = zone('west', -20);
  const mid = zone('mid', 0);
  const east = zone('east', 20);
  // a crate inside the mid zone's box, a beam across two zones, a tiny crate inside the west zone
  const crate = box(0, 0, 1, 1, 1);
  const beam = box(-10, 0, 22, 1, 1);
  const tiny = box(-20, 0, 0.5, 0.5, 0.5);
  level.add(crate, beam, tiny);
  scene.updateMatrixWorld(true);
  return { scene, level, west, mid, east, crate, beam, tiny };
}

function camera(pos, target, fov = 50) {
  const c = new THREE.PerspectiveCamera(fov, 16 / 9, 0.1, 500);
  c.position.set(...pos);
  c.lookAt(...target);
  c.updateMatrixWorld();
  return c;
}

/** Whether the main camera (layer 0) draws it. */
const drawn = (o) => o.layers.isEnabled(0);

test('mapParts: every tagged object gives its world box, one per id joined across levels, rounded out to the mm, sorted', () => {
  const t = map();
  const upper = new THREE.Group();
  upper.position.set(0, 4, 0);
  t.scene.add(upper);
  const deck = new THREE.Group();
  deck.add(box(1.2345, 0, 1, 1, 1));
  deck.userData = { part: 'mid', level: 'gallery' };
  upper.add(deck);
  t.scene.updateMatrixWorld(true);
  const parts = mapParts(t.scene);
  assert.deepEqual(parts.map((p) => p.id), ['east', 'mid', 'west']);
  const mid = parts.find((p) => p.id === 'mid');
  assert.deepEqual(mid.min, [-5, 0, -5]);
  assert.deepEqual(mid.max, [5, 5, 5], 'the deck on the gallery joins the mid part');
  const odd = new THREE.Group();
  odd.add(box(0.00049, 0, 1, 1, 1));
  odd.userData = { part: 'odd' };
  t.scene.add(odd);
  const o = mapParts(t.scene).find((p) => p.id === 'odd');
  assert.equal(o.min[0], -0.5, 'down to the mm');
  assert.equal(o.max[0], 0.501, 'up to the mm');
});

test('mapParts: a bad id, an empty group and a tagged object inside a tagged one are not parts of their own', () => {
  const t = map();
  const bad = new THREE.Group();
  bad.add(box(50, 50));
  bad.userData = { part: 'Не id' };
  const empty = new THREE.Group();
  empty.userData = { part: 'empty' };
  const inner = box(0, 0);
  inner.userData = { part: 'inner' };
  t.mid.add(inner);
  t.scene.add(bad, empty);
  t.scene.updateMatrixWorld(true);
  assert.deepEqual(mapParts(t.scene).map((p) => p.id), ['east', 'mid', 'west']);
});

test('a level\'s loose thing joins the smallest part whose box holds it; one across parts, a ceiling or a hidden thing never does', () => {
  const t = map();
  const hidden = box(20, 0, 1, 1, 1);
  hidden.visible = false;
  const ceiling = box(20, 1, 1, 1, 1);
  t.level.add(hidden, ceiling);
  t.scene.updateMatrixWorld(true);
  const parts = createParts(t.scene, [t.level], { exclude: [ceiling] });
  assert.deepEqual(parts.members('mid'), [t.mid, t.crate]);
  assert.deepEqual(parts.members('west'), [t.west, t.tiny]);
  assert.deepEqual(parts.members('east'), [t.east], 'hidden and excluded things stay out');
  assert.ok(![...parts.members('west'), ...parts.members('mid')].includes(t.beam), 'the beam across two parts stays drawn always');
});

test('a view draws the parts in it and hides the rest whole from the camera; a hidden part is marked so floors under it still count', () => {
  const t = map();
  const parts = createParts(t.scene, [t.level], {});
  // a close view of the east zone, looking down at it from the south
  const cam = camera([20, 8, 9], [20, 0, 0]);
  assert.equal(parts.update(cam, 900), true, 'something changed');
  assert.equal(parts.shown('east'), true);
  assert.equal(parts.shown('west'), false);
  assert.equal(drawn(t.west), false);
  assert.ok(t.west.children.every((m) => !drawn(m) && m.layers.isEnabled(PART_HIDDEN_LAYER)), 'every object of the part leaves layer 0 for the hidden layer');
  assert.equal(drawn(t.tiny), false, 'a member hides with its part');
  assert.equal(t.west.visible, true, 'visible is never the part\'s to write');
  assert.equal(t.west.userData[PART_HIDDEN], true);
  assert.equal(drawn(t.beam), true, 'a thing of no part is never hidden');
  assert.equal(parts.update(cam, 900), false, 'the same view changes nothing');
  // the overview: everything back
  const over = camera([0, 60, 40], [0, 0, 0]);
  assert.equal(parts.update(over, 900), true);
  assert.ok([t.west, ...t.west.children, t.tiny].every((o) => drawn(o) && !o.layers.isEnabled(PART_HIDDEN_LAYER)));
  assert.equal(t.west.userData[PART_HIDDEN], undefined);
  assert.deepEqual(parts.shownIds(), ['east', 'mid', 'west']);
});

test('the part gives back only what it took off layer 0, and never writes visible: what another layer hid stays hidden', () => {
  const t = map();
  const lamp = box(20, 0, 1, 1, 1);
  const marker = box(20, 3, 1, 1, 1);
  marker.layers.set(5); // drawn by another camera only
  t.level.add(lamp, marker);
  t.scene.updateMatrixWorld(true);
  const parts = createParts(t.scene, [t.level], {});
  parts.update(camera([20, 8, 9], [20, 0, 0]), 900);
  assert.equal(drawn(lamp), true, 'the east part is in the view');
  // another layer hides the lamp; then the view goes west and comes back to the overview
  lamp.visible = false;
  parts.update(camera([-20, 8, 9], [-20, 0, 0]), 900);
  assert.equal(parts.shown('east'), false);
  assert.equal(drawn(lamp), false);
  assert.equal(marker.layers.isEnabled(PART_HIDDEN_LAYER), false, 'a thing off layer 0 is not the part\'s to move');
  lamp.visible = true; // another layer shows it while the part is hidden: still not drawn
  assert.equal(drawn(lamp), false);
  lamp.visible = false;
  parts.update(camera([0, 60, 40], [0, 0, 0]), 900);
  assert.equal(drawn(t.east), true);
  assert.equal(lamp.visible, false, 'not the part\'s to show');
  assert.equal(lamp.layers.isEnabled(0), true, 'its layer is given back');
  assert.equal(marker.layers.mask, 1 << 5, 'the other thing\'s layers are as they were');
});

test('a child added under a hidden part hides with it; a mask set while hidden is kept when the part shows', () => {
  const t = map();
  const parts = createParts(t.scene, [t.level], {});
  parts.update(camera([-20, 8, 9], [-20, 0, 0]), 900);
  assert.equal(parts.shown('east'), false);
  const late = box(20, 0, 1, 1, 1);
  const deeper = box(0, 0, 0.5, 0.5, 0.5);
  late.add(deeper);
  t.east.add(late);
  assert.equal(drawn(late), false, 'added while hidden: not drawn');
  assert.equal(drawn(deeper), false);
  const member = t.east.children[0];
  member.layers.set(4); // another layer's choice while the part is hidden
  parts.update(camera([0, 60, 40], [0, 0, 0]), 900);
  assert.equal(parts.shown('east'), true);
  assert.ok(drawn(late) && drawn(deeper), 'shown with the part');
  assert.equal(member.layers.mask, 1 << 4, 'the mask set while hidden stays, layer 0 is not added over it');
  // shown: a child added now is not the part's business
  const after = box(20, 0, 1, 1, 1);
  t.east.add(after);
  assert.equal(after.layers.isEnabled(PART_HIDDEN_LAYER), false);
});

test('the lamps of a hidden part go on burning: the room in view keeps their light, and their number never changes', () => {
  const t = map();
  const lamp = new THREE.PointLight(0xffffff, 3, 12);
  const bulb = box(0, 0, 0.1, 0.1, 0.1);
  lamp.add(bulb);
  t.east.add(lamp);
  const eye = camera([-20, 8, 9], [-20, 0, 0]);
  /** The lights three.js would light with: `WebGLRenderer` asks each for the camera's layers. */
  const lit = () => {
    let n = 0;
    t.scene.traverseVisible((o) => (n += o.isLight && o.layers.test(eye.layers) ? 1 : 0));
    return n;
  };
  const parts = createParts(t.scene, [t.level], {});
  assert.equal(lit(), 1);
  parts.update(eye, 900);
  assert.equal(parts.shown('east'), false);
  assert.equal(lit(), 1);
  assert.equal(drawn(bulb), false, 'its bulb is hidden with the room');
  t.east.add(new THREE.SpotLight());
  assert.equal(lit(), 2, 'one added meanwhile burns too');
  parts.update(camera([0, 60, 40], [0, 0, 0]), 900);
  assert.equal(lit(), 2);
  assert.ok(drawn(bulb));
});

test('a part out of the view hides whatever its shadow: its casters stay on the scene\'s shadow layer', () => {
  const t = map();
  // a tall tower in the west zone whose shadow a low sun would throw over the mid zone
  const tower = box(-16, 0, 2, 12, 2);
  tower.castShadow = true;
  tower.layers.enable(30);
  t.west.add(tower);
  t.scene.updateMatrixWorld(true);
  const parts = createParts(t.scene, [t.level], {});
  // a narrow view of the mid zone's floor only, from straight above
  parts.update(camera([4, 10, 0.001], [4, 0, 0], 30), 900);
  assert.equal(parts.shown('west'), false);
  assert.equal(drawn(tower), false);
  assert.equal(tower.layers.isEnabled(30), true, 'the scene\'s map still draws it');
  assert.equal(tower.visible, true);
  assert.equal(tower.castShadow, true);
});

/** A long hall along -z: five zones 40 m apart, each 10 m deep, the first at the camera. */
function hall() {
  const scene = new THREE.Scene();
  const level = new THREE.Group();
  scene.add(level);
  const zones = [];
  for (let i = 0; i < 5; i++) {
    const g = new THREE.Group();
    g.add(box(0, -40 * i, 10, 4, 10));
    g.userData = { part: `z${i}` };
    level.add(g);
    zones.push(g);
  }
  scene.updateMatrixWorld(true);
  return { scene, level, zones };
}

/** A camera ridden low over the floor at the hall's near end, looking along it; `target` close in front (CAM2). */
function lowCamera() {
  return camera([0, 0.5, 4], [0, 0.6, -1], 60);
}

test('a part in the view is never hidden by distance unless the scene opts in: a low camera along a long hall keeps every zone', () => {
  const t = hall();
  const parts = createParts(t.scene, [t.level], {});
  parts.update(lowCamera(), 900);
  assert.deepEqual(parts.shownIds(), ['z0', 'z1', 'z2', 'z3', 'z4'], 'the far end, 160 m off, stays drawn');
});

test('a part\'s own distance hides it in the view past that distance from the camera, wherever the target is', () => {
  const t = hall();
  const parts = createParts(t.scene, [t.level], { far: new Map([['z3', 50], ['z1', 50]]) });
  parts.update(lowCamera(), 900);
  assert.equal(parts.shown('z3'), false, 'z3 is about 130 m off, past its 50 m');
  assert.equal(parts.shown('z1'), true, 'z1 is about 40 m off, within its 50 m');
  // the same camera with its target moved to the far end (a grab there): the same answer
  const c = lowCamera();
  const moved = camera([0, 0.5, 4], [0, 0.5, -150], 60);
  parts.update(moved, 900);
  assert.equal(parts.shown('z3'), false);
  assert.equal(parts.shown('z1'), true);
  assert.deepEqual(c.position.toArray(), moved.position.toArray(), 'measured from the camera position alone');
});

test('the far end of the scene\'s fog hides parts in the view beyond it, where the fog already hides them', () => {
  const t = hall();
  const parts = createParts(t.scene, [t.level], { fogFar: 100 });
  parts.update(lowCamera(), 900);
  assert.deepEqual(parts.shownIds(), ['z0', 'z1', 'z2'], 'z3 and z4 lie past 100 m');
});

test('a part in the view that covers under a few pixels is hidden', () => {
  const t = hall();
  const speck = new THREE.Group();
  speck.add(box(0, -300, 0.05, 0.05, 0.05, 0.5));
  speck.userData = { part: 'speck' };
  t.level.add(speck);
  t.scene.updateMatrixWorld(true);
  const parts = createParts(t.scene, [t.level], {});
  parts.update(lowCamera(), 900);
  assert.equal(parts.shown('speck'), false, `a 5 cm box 300 m off is under ${PART_MIN_PX} px`);
  assert.equal(parts.shown('z4'), true);
});

test('parts answer which part holds a point and how far a point is from a part', () => {
  const t = map();
  const parts = createParts(t.scene, [t.level], {});
  assert.equal(parts.at(new THREE.Vector3(-20, 1, 0)), 'west');
  assert.equal(parts.at(new THREE.Vector3(-10, 1, 0)), null);
  assert.equal(parts.distance('mid', new THREE.Vector3(10, 0, 0)), 5);
  assert.equal(parts.distance('nope', new THREE.Vector3(10, 0, 0)), Infinity);
  assert.deepEqual(parts.list(), mapParts(t.scene), 'one list for the engine and the sight file');
});

test('onChange hears each change of the shown parts once', () => {
  const t = map();
  const parts = createParts(t.scene, [t.level], {});
  const heard = [];
  const off = parts.onChange((ids) => heard.push(ids));
  parts.update(camera([20, 8, 9], [20, 0, 0]), 900);
  parts.update(camera([20, 8, 9], [20, 0, 0]), 900);
  off();
  parts.update(camera([0, 60, 40], [0, 0, 0]), 900);
  assert.equal(heard.length, 1);
  assert.ok(heard[0].includes('east') && !heard[0].includes('west'));
});

test('under the fog of war only the known parts are drawn, whatever the view', () => {
  const t = map();
  const parts = createParts(t.scene, [t.level], {});
  const cam = camera([0, 60, 40], [0, 0, 0]);
  parts.update(cam, 900);
  const all = parts.shownIds();
  parts.setKnown(new Set(['east']));
  assert.equal(parts.update(cam, 900), true, 'the same view is decided again');
  assert.deepEqual(parts.shownIds(), ['east']);
  assert.equal(parts.update(cam, 900), false);
  parts.setKnown(null);
  parts.update(cam, 900);
  assert.deepEqual(parts.shownIds(), all);
});

test('a scene without parts hides nothing', () => {
  const scene = new THREE.Scene();
  const level = new THREE.Group();
  const crate = box(0, 0);
  level.add(crate);
  scene.add(level);
  scene.updateMatrixWorld(true);
  const parts = createParts(scene, [level], {});
  assert.deepEqual(parts.list(), []);
  assert.equal(parts.update(camera([0, 5, -50], [0, 0, -100]), 900), false);
  assert.equal(drawn(crate), true);
});

test('decorMode: a loop with no place goes along; one in a hidden part rests; by distance it runs, slows, rests', () => {
  const t = map();
  const parts = createParts(t.scene, [t.level], {});
  parts.update(camera([20, 8, 9], [20, 0, 0]), 900);
  const cam = new THREE.Vector3(20, 2, 0);
  assert.equal(decorMode({ part: null, at: null, far: null }, cam, parts, 1), 'lazy', 'never the page at full rate');
  assert.equal(decorMode({ part: 'west', at: null, far: null }, cam, parts, 1), 'rest', 'its part is hidden');
  assert.equal(decorMode({ part: 'east', at: null, far: null }, cam, parts, 1), 'run', 'inside its part');
  const at = (d) => new THREE.Vector3(20, 2, d);
  assert.equal(decorMode({ part: null, at: at(DECOR_FAR_M - 1), far: null }, cam, parts, 1), 'run');
  assert.equal(decorMode({ part: null, at: at(DECOR_FAR_M + 1), far: null }, cam, parts, 1), 'slow');
  assert.equal(decorMode({ part: null, at: at(DECOR_FAR_M * SLOW_BAND + 1), far: null }, cam, parts, 1), 'rest');
  assert.equal(decorMode({ part: null, at: at(9), far: 8 }, cam, parts, 1), 'slow', 'its own distance');
  assert.equal(decorMode({ part: null, at: at(DECOR_FAR_M - 1), far: null }, cam, parts, 0.5), 'slow', 'a lower detail scale');
  assert.equal(decorMode({ part: 'east', at: at(DECOR_FAR_M * SLOW_BAND + 1), far: null }, cam, parts, 1), 'rest', 'far from its point though its part shows');
  assert.equal(decorMode({ part: 'nope', at: null, far: null }, cam, parts, 1), 'lazy', 'an unknown part is no place');
});

test('decorPlace: only an explicit part rests a loop with its zone; a loop placed by its point follows distance alone', () => {
  const t = map();
  const parts = createParts(t.scene, [t.level], {});
  parts.update(camera([-10, 3, 12], [-10, 0, 30]), 900);
  assert.equal(parts.shown('west'), false, 'looking away from the west zone');
  // a lamp of the west zone 6 m behind the camera: its light reaches the floor in front of the camera
  const lamp = new THREE.Object3D();
  lamp.position.set(-15, 3, 10);
  t.scene.add(lamp);
  t.scene.updateMatrixWorld(true);
  const cam = new THREE.Vector3(-10, 3, 12);
  const byPoint = decorPlace({ part: null, at: lamp, far: null }, parts);
  assert.equal(byPoint.part, null, 'no part is derived from the point');
  assert.equal(decorMode(byPoint, cam, parts, 1), 'run');
  const byPart = decorPlace({ part: 'west', at: lamp, far: null }, parts);
  assert.equal(decorMode(byPart, cam, parts, 1), 'rest', 'an explicit part rests it with its zone');
  assert.equal(decorPlace({ part: 'nope', at: null, far: null }, parts).part, null, 'an unknown part is none');
  assert.deepEqual(decorPlace({ part: null, at: [1, 2, 3], far: 5 }, parts).at.toArray(), [1, 2, 3]);
  // an object is measured where it is now
  lamp.position.set(-15, 3, 10 + DECOR_FAR_M * SLOW_BAND + 20);
  lamp.updateMatrixWorld();
  assert.equal(decorMode(byPoint, cam, parts, 1), 'rest', 'it moved far away');
});

