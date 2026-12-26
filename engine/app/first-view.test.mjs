// The first look at a scene on a screen of any shape: a computer's stays as it is composed, a phone held upright sees
// the whole of a level and of a raised map.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { sceneSightInNode } from '../../tools/scene-node.mjs';
import { viewsOver } from '../map3d/scene.ts';
import { setupCamera } from '../world/camera.ts';
import { toView } from './camera.ts';

// the engine imports of a scene's file resolve only once scene-node has hooked in
await sceneSightInNode('example');
const { default: example } = await import('../../scenes/example/scene.ts');

const noop = () => {};
const canvas = () => {
  const doc = { addEventListener: noop, removeEventListener: noop };
  return { ...doc, style: {}, ownerDocument: doc, getRootNode: () => doc, clientWidth: 800, clientHeight: 600,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), setPointerCapture: noop, releasePointerCapture: noop };
};
const over = (w, d, h) => ({ views: viewsOver(w, d, h), bounds: { min: [0, -0.5, 0], max: [w, h + 1, d] } });
const SCENES = {
  example,
  'a large level': over(60, 40, 12),
  'a level of one storey': over(12.4, 6.4, 3.4),
  'a long level': over(50, 6, 4),
  'a deep level': over(8, 50, 4),
  'a very long level': over(300, 6, 4),
  'a very deep level': over(6, 300, 4),
  'a raised map': over(24, 16, 0),
};
const COMPUTER = [[1920, 1080], [1366, 768], [1440, 900], [1280, 1024], [1024, 768]];
const UPRIGHT = [[390, 844], [360, 640], [412, 915], [320, 700], [768, 1024], [820, 1180], [960, 1080], [1000, 1000]];

function rigOf(def, [w, h]) {
  const box = new THREE.Box3(new THREE.Vector3(...def.bounds.min), new THREE.Vector3(...def.bounds.max));
  const rig = setupCamera(canvas(), toView(def.views[0]), box);
  rig.resize(w, h);
  return rig;
}
/** How the first view was fitted before a view could name what it holds. */
function composed({ position, target }, aspect) {
  const k = Math.min(1.7, Math.max(1, 1.5 / aspect));
  if (k === 1) return position;
  const offset = position.clone().sub(target);
  const dist = offset.length() * k;
  const steep = Math.min(0.35, Math.max(0, (1 - aspect) * 0.6));
  return offset.normalize().lerp(new THREE.Vector3(0, 1, 0), steep).normalize().multiplyScalar(dist * (1 - steep * 0.5)).add(target);
}
/** How far to the edge of the frame the farthest corner of the box lies: 1 is the edge itself. */
function reach(rig, { min, max }) {
  rig.camera.updateMatrixWorld(true);
  let most = 0;
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) {
    const at = new THREE.Vector3(x, y, z).project(rig.camera);
    most = Math.max(most, Math.abs(at.x), Math.abs(at.y));
  }
  return most;
}

for (const [name, def] of Object.entries(SCENES)) {
  test(`${name}: on a computer no view has moved`, () => {
    for (const size of COMPUTER) {
      const rig = rigOf(def, size);
      const first = toView(def.views[0]);
      const fitted = rig.fit(first);
      assert.deepEqual(fitted.position.toArray(), composed(first, size[0] / size[1]).toArray(), `${size}`);
      rig.flyTo(fitted, true);
      rig.update(1 / 60);
      assert.ok(rig.camera.position.distanceTo(fitted.position) < 1e-6, `${size}: the camera stands where it was sent`);
      for (const v of def.views.slice(1).map(toView)) assert.equal(rig.hold(v), v, `${size}`);
    }
  });
}

test('a phone held upright sees the whole level, from the front and from above, and the whole tavern of the example', () => {
  for (const [name, def] of Object.entries(SCENES)) {
    for (const size of UPRIGHT) {
      const rig = rigOf(def, size);
      for (const [i, v] of def.views.entries()) {
        if (!v.holds) continue;
        rig.flyTo(i === 0 ? rig.fit(toView(v)) : rig.hold(toView(v)), true);
        rig.update(1 / 60);
        const most = reach(rig, v.holds);
        assert.ok(most <= 1, `${name}, ${v.id}, ${size}: ${most}`);
      }
    }
  }
});

test('a phone turned upright keeps the whole level in sight until a hand moves the view; the keyboard of a phone moves nothing', () => {
  const def = SCENES['a large level'];
  const rig = rigOf(def, [844, 390]);
  const settle = () => { for (let i = 0; i < 5; i++) rig.update(1 / 60); };
  // the page of a storey looks at it from as much higher
  const pose = rig.fit(toView(def.views[0]));
  for (const p of [pose.position, pose.target]) p.y += 3;
  const wide = pose.position.clone();
  rig.flyTo(pose, true);
  settle();
  rig.resize(390, 844);
  settle();
  const { holds } = def.views[0];
  assert.ok(reach(rig, { min: [holds.min[0], 3, holds.min[2]], max: [holds.max[0], holds.max[1] + 3, holds.max[2]] }) <= 1);
  const upright = rig.camera.position.clone();
  rig.resize(390, 500);
  settle();
  assert.ok(rig.camera.position.distanceTo(upright) < 1e-6, 'the keyboard');
  rig.resize(390, 844);
  rig.resize(844, 390);
  settle();
  assert.ok(rig.camera.position.distanceTo(wide) < 1e-6, 'and back');
  rig.nudge(200, 0, true);
  settle();
  const own = rig.camera.position.clone();
  rig.resize(390, 844);
  settle();
  assert.ok(rig.camera.position.distanceTo(own) < 1e-6, 'his own look is left to him');
});

test('what fits already is not moved farther, a view that names nothing to hold keeps its own framing on a phone too', () => {
  for (const size of UPRIGHT) {
    const deep = rigOf(SCENES['a deep level'], size);
    const above = toView(SCENES['a deep level'].views[1]);
    assert.equal(deep.hold(above), above, `${size}`);
    const { holds: _, ...first } = toView(example.views[0]);
    assert.deepEqual(rigOf(example, size).fit(first).position.toArray(), composed(first, size[0] / size[1]).toArray(), `${size}`);
  }
});
