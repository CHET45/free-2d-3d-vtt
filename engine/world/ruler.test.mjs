// The path ruler on stand-ins for the page. What it answers to a key decides whether one Escape clears
// the path or ends the tool, so that a single press never does both.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { reachFt } from '../../shared/fx/geometry.ts';
import { createRuler } from './ruler.ts';

/** Just enough of an element for the read-out: classes, children, a transform. */
function element() {
  const classes = new Set();
  return {
    className: '',
    textContent: '',
    children: [],
    style: {},
    classList: { add: (name) => void classes.add(name), remove: (name) => void classes.delete(name) },
    get childElementCount() {
      return this.children.length;
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    appendChild(node) {
      this.children.push(node);
      return node;
    },
  };
}

/** A canvas the dot texture can be painted on: every drawing call does nothing. */
function paper() {
  return { width: 0, height: 0, getContext: () => ({ beginPath() {}, arc() {}, fill() {} }) };
}

const START_HINT = 'Линейка: щёлкните, откуда идёт персонаж';
const SECOND_HINT = 'Щёлкните следующую точку пути';
const NEXT_HINT = 'Следующая точка; двойной щелчок — конец пути';

/** A ruler over a flat floor seen from above on a 1000 × 1000 canvas: a click picks the floor point under it. */
function stage(figureAt) {
  globalThis.document = { createElement: (tag) => (tag === 'canvas' ? paper() : element()) };
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 20, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const ray = new THREE.Raycaster();
  const readout = element();
  const ruler = createRuler({
    canvas: { addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 1000 }) },
    rig: { camera },
    figureAt,
    labelLayer: readout,
    pick(x, y) {
      ray.setFromCamera(new THREE.Vector2(x / 500 - 1, 1 - y / 500), camera);
      return ray.ray.intersectPlane(floor, new THREE.Vector3());
    },
  });
  /** The lines of the distance read-out. */
  const lines = () => readout.children[0].children.map((line) => line.textContent);
  return { ruler, lines };
}

test('while the ruler is off, no key is its business', () => {
  const { ruler } = stage();

  assert.equal(ruler.key('Escape'), false);
  assert.equal(ruler.key('Backspace'), false);
});

test('with nothing measured, Escape and Backspace are left unused, so the arbiter ends the tool', () => {
  const { ruler } = stage();
  ruler.setActive(true);

  assert.equal(ruler.key('Escape'), false);
  assert.equal(ruler.key('Backspace'), false);
});

test('Escape clears the path and is used; the next Escape finds nothing to clear', () => {
  const { ruler } = stage();
  ruler.setActive(true);
  ruler.click(300, 300);
  ruler.click(700, 700);
  assert.equal(ruler.hint(), NEXT_HINT);

  assert.equal(ruler.key('Escape'), true);
  assert.equal(ruler.hint(), START_HINT);
  assert.equal(ruler.group.visible, false);
  assert.equal(ruler.key('Escape'), false);
});

test('Backspace drops the last point, and is unused once no point is left', () => {
  const { ruler } = stage();
  ruler.setActive(true);
  ruler.click(300, 300);
  ruler.click(700, 700);

  assert.equal(ruler.key('Backspace'), true);
  assert.equal(ruler.hint(), SECOND_HINT);
  assert.equal(ruler.key('Backspace'), true);
  assert.equal(ruler.hint(), START_HINT);
  assert.equal(ruler.key('Backspace'), false);
});

test('Backspace on a finished path opens it again: the next click goes on from there', () => {
  const { ruler, lines } = stage();
  ruler.setActive(true);
  ruler.click(300, 300);
  ruler.click(700, 300);
  ruler.click(700, 700);
  // A click on the last point ends the path
  ruler.click(700, 700);
  assert.equal(ruler.hint(), START_HINT);
  assert.match(lines()[0], /^Путь: /);

  assert.equal(ruler.key('Backspace'), true);
  assert.equal(ruler.hint(), NEXT_HINT);
  ruler.click(300, 700);
  assert.equal(ruler.hint(), NEXT_HINT);
  assert.equal(lines().length, 2, 'two legs again: the total and the last leg');
});

test('other keys are left to the rest of the page', () => {
  const { ruler } = stage();
  ruler.setActive(true);
  ruler.click(300, 300);

  for (const code of ['KeyR', 'Enter', 'Delete', 'Space']) assert.equal(ruler.key(code), false);
  assert.equal(ruler.hint(), SECOND_HINT);
});

test('switched off, the ruler forgets its path, and a key finds nothing to do', () => {
  const { ruler } = stage();
  ruler.setActive(true);
  ruler.click(300, 300);
  ruler.click(700, 700);

  ruler.setActive(false);
  assert.equal(ruler.key('Escape'), false);
  ruler.setActive(true);
  assert.equal(ruler.hint(), START_HINT);
});

test('a double click on the last point ends the path and leaves it on the scene; a later click starts anew', (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const { ruler, lines } = stage();
  ruler.setActive(true);
  ruler.click(300, 300);
  ruler.click(700, 300);
  now += 3000;
  ruler.click(702, 300);
  now += 200;
  assert.equal(ruler.click(698, 301), true);
  assert.match(lines()[0], /^Путь: /, 'the second press of the double click wiped the path');
  now += 3000;
  ruler.click(700, 300);
  assert.equal(ruler.hint(), SECOND_HINT, 'a click there later on is the start of a new path');
});

test('a finger ends the path from farther off than a mouse', () => {
  const { ruler } = stage();
  ruler.setActive(true);
  ruler.click(300, 300);
  ruler.click(700, 300);
  ruler.click(718, 300);
  assert.equal(ruler.hint(), NEXT_HINT, 'a mouse there puts one more point');
  ruler.click(736, 300, true);
  assert.equal(ruler.hint(), START_HINT);
});

test('a path ends on a figurine where it is seen, and its height counts as on the flat map', () => {
  const near = (x, y, at) => Math.hypot(x - at[0], y - at[1]) < 20;
  const { ruler, lines } = stage((x, y) => (near(x, y, [300, 300]) ? { id: 'low', p: new THREE.Vector3(0, 0, 0), lift: 0 }
    : near(x, y, [700, 300]) ? { id: 'high', p: new THREE.Vector3(12, 0, 0), lift: 9 } : null));
  ruler.setActive(true);
  ruler.click(310, 300);
  ruler.click(710, 300);
  assert.deepEqual(lines(), ['15,0 м (49,2 фт)', 'с разницей высот 9,0 м (29,5 фт)']);
  // anywhere on the same figurine is its last point again
  assert.equal(ruler.click(685, 305), true);
  assert.equal(lines()[0], 'Путь: 15,0 м (49,2 фт)');
});

test('the ends on different floors, one of them flying: the line through the air, as the range of an ability counts it', () => {
  const near = (x, y, at) => Math.hypot(x - at[0], y - at[1]) < 20;
  const FT = 0.3048;
  const flyer = { p: [0, 0, 0], lift: 30 * FT };
  const upper = { p: [3, 10 * FT, 0], lift: 0 };
  const { ruler, lines } = stage((x, y) => (near(x, y, [300, 300]) ? { id: 'flyer', p: new THREE.Vector3(...flyer.p), lift: flyer.lift }
    : near(x, y, [700, 300]) ? { id: 'upper', p: new THREE.Vector3(...upper.p), lift: 0 }
      : near(x, y, [700, 700]) ? { id: 'level', p: new THREE.Vector3(3, 0, 0), lift: 10 * FT } : null));
  ruler.setActive(true);
  ruler.click(300, 300);
  ruler.click(700, 300);
  const range = reachFt({ kind: 'token' }, flyer, upper.p, upper);
  assert.ok(Math.abs(range - Math.hypot(3 / FT, 20)) < 0.01);
  assert.deepEqual(lines(), ['6,8 м (22,3 фт)', 'с разницей высот 6,1 м (20,0 фт)'], `the range says ${range.toFixed(1)} ft`);
  // one on the floor above and one as high over the floor below stand level
  ruler.key('Escape');
  ruler.click(700, 300);
  ruler.click(700, 700);
  assert.equal(lines()[0], '0,0 м (0,0 фт)');
});
