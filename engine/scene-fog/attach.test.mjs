// The fog of war on a page, played from the server's events: covered while the shape is on its way, dark by the shape,
// whole again when the server says so, whatever the page held before its link broke.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock, test } from 'node:test';
import * as THREE from 'three';
import { encodeIds } from '../../shared/sight/codec.ts';
import { gridId } from '../../shared/sight/grid.ts';
import '../table/ui/page-timers.mjs';

const traces = (globalThis.__traces = { shown: [] });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== './traces.ts') return next(specifier, context);
    const source = 'export const createTraces = () => ({ show(l) { globalThis.__traces.shown = l; }, dispose() {} });';
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, format: 'module', shortCircuit: true };
  },
});
const { attachSceneFog } = await import('./attach.ts');

const GRID = { size: 0.5, shift: 0, min: [0, 0, 0], dims: [20, 10, 20] };
const side = (ix, iz) => gridId(GRID, ix, 0, iz, 2);
const bytes = (...ids) => encodeIds(Uint32Array.from(ids).sort());
const shape = (cellsId = 'a') => ({ cellsId, grid: GRID, cells: bytes(side(2, 2), side(15, 15)) });
const seen = (over = {}) => ({ cellsId: 'a', explored: { whole: true, ids: bytes(side(2, 2)) }, visible: bytes(side(2, 2)), parts: ['hall'], ...over });
const HERE = { x: 1.1, y: 0.2, z: 1.1 }, THERE = { x: 7.6, y: 0.2, z: 7.6 }, HILL = { x: 50, y: 0, z: 0 };

function page() {
  const on = new Map();
  const group = new THREE.Group(), own = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  group.add(wall);
  const known = [];
  const ctx = {
    built: { levels: [{ group }], scenery: new THREE.Group(), roof: new THREE.Group(), own: [own] },
    parts: { setKnown: (ids) => known.push(ids === null ? null : [...ids]) },
    renderer: { getContext: () => ({ getParameter: () => 2048 }), copyTextureToTexture() {} }, device: { weak: false }, redraw() {},
  };
  const fog = attachSceneFog({ ctx, store: { wire: { on: (e, fn) => on.set(e, fn) } } });
  /** Whether the shader of a mesh draws all of the scene dark. */
  const dark = (mesh = wall) => {
    const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
    const s = { vertexShader, fragmentShader, uniforms: {} };
    mesh.material.onBeforeCompile(s, null);
    return s.uniforms.sightNone?.value ?? null;
  };
  return { fog, known, dark, own, send: (e, x) => on.get(e)(x) };
}

test('a scene the server says nothing to darken in is never touched', () => {
  const p = page();
  p.send('fog:grid', null);
  assert.equal(p.fog.on(), false);
  assert.equal(p.dark(), null, 'its materials are as they were');
  assert.deepEqual(p.known, [null]);
});

test('covered while the shape is on its way; then by the shape, and what was seen under another shape is let go by', () => {
  const p = page();
  p.send('fog:grid', 'wait');
  assert.deepEqual([p.fog.on(), p.fog.unexplored(HERE), p.dark(), p.dark(p.own)], [true, true, true, true]);
  assert.deepEqual(p.known, [[]], 'no part of the map is drawn');
  p.send('fog:grid', shape());
  p.send('fog:seen', seen({ ghosts: [{ key: 't:x' }] }));
  assert.deepEqual([p.fog.unexplored(HERE), p.fog.unexplored(THERE), p.fog.unexplored(HILL), p.dark()], [false, true, false, false]);
  assert.deepEqual([p.known.at(-1), traces.shown.length], [['hall'], 1]);
  p.send('fog:seen', seen({ cellsId: 'old', explored: { whole: true, ids: bytes(side(15, 15)) } }));
  assert.equal(p.fog.unexplored(THERE), true);
  // what comes later adds to what is explored
  p.send('fog:seen', seen({ explored: { whole: false, ids: bytes(side(15, 15)) } }));
  assert.deepEqual([p.fog.unexplored(HERE), p.fog.unexplored(THERE)], [false, false]);
});

test('the link broke under the fog and the fog is off when it is back: the scene is whole, the traces are gone', () => {
  const p = page();
  let told = 0;
  p.fog.onChange(() => told++);
  p.send('fog:grid', shape());
  p.send('fog:seen', seen({ ghosts: [{ key: 't:x' }] }));
  p.send('fog:grid', null);
  assert.deepEqual([p.fog.on(), p.fog.unexplored(THERE), p.known.at(-1), traces.shown.length, told], [false, false, null, 0, 2]);
});

test('without geometry the scene stays covered as long as it takes, and the page can say why', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const p = page();
    p.send('fog:grid', 'wait');
    p.send('fog:grid', 'blind');
    mock.timers.tick(60_000);
    assert.deepEqual([p.fog.on(), p.fog.cover(), p.dark(), p.known.at(-1)], [true, 'blind', true, []]);
    p.send('fog:grid', 'failed');
    assert.deepEqual([p.fog.on(), p.fog.cover(), p.dark(), p.known.at(-1)], [true, 'failed', true, []]);
    p.send('fog:grid', shape());
    assert.deepEqual([p.fog.cover(), p.dark()], [null, false]);
  } finally {
    mock.timers.reset();
  }
});

test('a long count never uncovers the scene; after a moment the page says what it waits for', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const p = page();
    let told = 0;
    p.fog.onChange(() => told++);
    p.send('fog:grid', 'wait');
    assert.deepEqual([p.fog.cover(), told], [null, 1], 'a short count is not worth a word');
    mock.timers.tick(2000);
    assert.deepEqual([p.fog.cover(), told], ['wait', 2]);
    mock.timers.tick(3_600_000);
    assert.deepEqual([p.fog.on(), p.fog.cover(), p.dark(), p.known], [true, 'wait', true, [[]]]);
    p.send('fog:grid', shape());
    assert.deepEqual([p.fog.cover(), p.dark()], [null, false]);
    // a short one: nothing was said, and nothing is said later
    p.send('fog:grid', 'wait');
    p.send('fog:grid', null);
    told = 0;
    mock.timers.tick(5000);
    assert.deepEqual([p.fog.cover(), told], [null, 0]);
  } finally {
    mock.timers.reset();
  }
});

test('a word of the server this page does not know covers the scene too', () => {
  const p = page();
  p.send('fog:grid', 'something new');
  assert.deepEqual([p.fog.on(), p.dark(), p.known.at(-1)], [true, true, []]);
});

test('the light a page adds over the scene goes out in the dark, whether it was there before the fog or came after', () => {
  const p = page();
  const pool = () => new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending }));
  const lights = new THREE.Group();
  const early = pool(), late = pool();
  lights.add(early);
  p.fog.dims(lights);
  assert.equal(p.dark(early), null, 'untouched without a fog');
  p.send('fog:grid', shape());
  lights.add(late);
  p.fog.dims(lights);
  for (const m of [early.material, late.material]) {
    const { vertexShader, fragmentShader } = THREE.ShaderLib.basic;
    const s = { vertexShader, fragmentShader, uniforms: {} };
    m.onBeforeCompile(s, null);
    assert.match(s.fragmentShader, /sightIs == 1 \) outgoingLight = vec3\( 0\.0 \)/);
  }
});
