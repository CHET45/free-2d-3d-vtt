// The hole before a figurine, without a video card: what the shader is given to count with, whom the rays pass, and that the
// materials of the level are left as they were when it closes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { WALKED } from '../surfaces.ts';
import { createHole } from './hole.ts';

const [WIDTH, HEIGHT] = [1200, 800];
const eyeAt = (from: number[], to: number[]): THREE.PerspectiveCamera => {
  const camera = new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.1, 300);
  camera.position.set(from[0], from[1], from[2]);
  camera.lookAt(to[0], to[1], to[2]);
  camera.updateMatrixWorld();
  return camera;
};
const at = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
/** A figure 1.8 m high in the middle of a floor: the stub is 0.99 m, the hole is 1.8 m round 0.9 m over the floor. */
const him = (lid = Infinity) => ({ feet: at(0, 0, 0), height: 1.8, lid });
type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
const compile = (m: THREE.Material): { uniforms: Record<string, { value: THREE.Vector4 }>; fragmentShader: string } => {
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: 'uniform vec3 diffuse;\nvoid main() {\n}' };
  m.onBeforeCompile(shader as unknown as Shader, null as unknown as THREE.WebGLRenderer);
  return shader;
};
/** A block of a wall, by its middle: a metre and a half before the figure when nothing else is said. */
const cube = (m: THREE.Material | THREE.Material[], [x, y, z] = [0, 1.5, 1.5]): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(x, y, z), m);
  mesh.updateMatrixWorld();
  return mesh;
};
/** Open for him, seen from the front. */
const opened = (): ReturnType<typeof createHole> => {
  const hole = createHole();
  hole.aim(eyeAt([0, 4, 10], [0, 0.9, 0]), WIDTH, HEIGHT, him(), 1);
  return hole;
};

test('what a pixel is multiplied by gives its height over the stub and how far before the figure it is', () => {
  const hole = createHole();
  const mesh = cube(new THREE.MeshStandardMaterial());
  for (const from of [[2, 5, 9], [-7, 3, 1], [0.5, 1.4, -6]]) {
    const camera = eyeAt(from, [0.6, 0.9, 0]);
    // as with a part of a wider picture: the middle of the view is not the middle of the picture
    camera.setViewOffset(WIDTH, HEIGHT, 130, -40, WIDTH, HEIGHT);
    hole.aim(camera, WIDTH, HEIGHT, him(3), 1);
    hole.open([mesh]);
    const { seeAt, seeUp, seeBack } = compile(mesh.material as THREE.Material).uniforms;
    const way = Math.hypot(from[0], from[2]);
    for (const p of [at(0, 1.6, 0.5), at(1, 0.2, -1), at(-0.7, 2.5, 1.2)]) {
      const ndc = p.clone().project(camera);
      const depth = -p.clone().applyMatrix4(camera.matrixWorldInverse).z;
      const pixel = new THREE.Vector4((ndc.x + 1) * WIDTH / 2, (ndc.y + 1) * HEIGHT / 2, 1, 1 / depth);
      const near = (is: number, be: number): void => assert.ok(Math.abs(is - be) < 1e-6, `${is} is not ${be}`);
      near(seeUp.value.dot(pixel) * depth, p.y - 0.99);
      near(seeBack.value.dot(pixel) * depth, (p.x * from[0] + p.z * from[2]) / way - 0.2);
    }
    assert.ok(Math.abs(seeAt.value.w - (3 - 0.99)) < 1e-9, 'the lid is told from the stub');
  }
});

test('a wall is cut before the figure, over the stub, under the lid and within the circle, and nowhere else', () => {
  const hole = createHole();
  const camera = eyeAt([0, 4, 10], [0, 0.9, 0]);
  hole.aim(camera, WIDTH, HEIGHT, him(), 0.1);
  assert.equal(hole.cuts(at(0, 1.5, 1)), true, 'the measure of a pointer is the hole full open');
  assert.equal(hole.cuts(at(0, 0.95, 1)), false, 'the stub stays');
  assert.equal(hole.cuts(at(0, 1.2, 0.1)), false, 'he stands at it');
  assert.equal(hole.cuts(at(0, 1.2, -1)), false, 'it is behind him');
  assert.equal(hole.cuts(at(1.6, 1.3, 1)), true);
  assert.equal(hole.cuts(at(2.4, 1.3, 1)), false, 'it is beside him');
  assert.equal(hole.cuts(at(0, 1.5, 11)), false, 'it is behind the eye');
  hole.aim(camera, WIDTH, HEIGHT, him(1.4), 1);
  assert.deepEqual([1.3, 1.5].map((y) => hole.cuts(at(0, y, 1))), [true, false], 'a floor over him stays whole');
  hole.aim(eyeAt([0.1, 9, 0.1], [0, 0, 0]), WIDTH, HEIGHT, him(), 1);
  assert.equal(hole.cuts(at(0.08, 3, 0.08)), false, 'from right over him no wall is before him');
});

test('the rim is about as far from the middle of the figure as the hole reaches, across the look, and still within it', () => {
  const hole = createHole();
  const camera = eyeAt([3, 6, 8], [0, 0.9, 0]);
  hole.aim(camera, WIDTH, HEIGHT, him(), 1);
  const look = camera.getWorldDirection(at(0, 0, 0));
  // half the way to the eye: there the lower ones are over the stub too
  for (let i = 0; i < 8; i++) assert.equal(hole.cuts(hole.rim(at(0, 0, 0), i * Math.PI / 4).lerp(camera.position, 0.5)), true, String(i));
  for (let i = 0; i < 8; i++) {
    const p = hole.rim(at(0, 0, 0), i * Math.PI / 4).sub(at(0, 0.9, 0));
    assert.ok(Math.abs(p.length() - 1.8) < 0.05 && Math.abs(p.dot(look)) < 1e-9);
  }
});

test('the materials leave pixels out only while a hole is open, with their own hook and key kept', () => {
  const hole = opened();
  const own = new THREE.MeshStandardMaterial();
  let hooked = 0;
  own.onBeforeCompile = () => void hooked++;
  const key = own.customProgramCacheKey();
  const plain = new THREE.MeshStandardMaterial();
  const model = new THREE.Group().add(cube(own), cube([own, plain]));
  const [ownVersion, plainVersion] = [own.version, plain.version];

  hole.open([model]);
  assert.ok(own.version > ownVersion && plain.version > plainVersion, 'they are compiled anew');
  const open = compile(own);
  assert.equal(hooked, 1);
  assert.equal(open.fragmentShader.split('discard').length, 2, 'taught once, however many meshes wear it');
  assert.ok(['seeAt', 'seeUp', 'seeBack'].every((k) => k in open.uniforms && open.fragmentShader.includes(k)));
  assert.notEqual(own.customProgramCacheKey(), key);

  hole.open(null);
  assert.equal(own.customProgramCacheKey(), key, 'the program it had serves again');
  const closed = compile(own);
  assert.ok(!closed.fragmentShader.includes('discard'));
  assert.ok('seeAt' in closed.uniforms, 'both programs of a material share one set of uniforms');

  hole.open([model]);
  assert.equal(compile(own).fragmentShader.split('discard').length, 2, 'and is not taught twice');
});

test('the inside of a cut wall is drawn while the hole is open, but for glass, and no ray meets it', () => {
  const hole = opened();
  const wall = cube(new THREE.MeshStandardMaterial());
  const glass = cube(new THREE.MeshStandardMaterial({ transparent: true }));
  const many = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial(), 2);
  const model = new THREE.Group().add(wall, glass, many);
  hole.open([model]);
  assert.deepEqual([wall, glass, many].map((m) => m.children.length), [1, 0, 0]);
  const lining = wall.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  assert.equal(lining.geometry, wall.geometry, 'nothing is copied');
  assert.equal(lining.material.side, THREE.BackSide);
  assert.ok(compile(lining.material).fragmentShader.includes('discard'), 'only within the hole');
  const drawn: unknown[] = [];
  const state = { setScissorTest: (on: boolean) => void drawn.push(on), scissor: (v: THREE.Vector4) => void drawn.push(...v.toArray()) };
  const [before, after] = [lining.onBeforeRender, lining.onAfterRender].map((fn) => fn as unknown as (r: object) => void);
  before({ state });
  const [on, x, y, wide, tall] = drawn as [boolean, number, number, number, number];
  assert.ok(on && x < WIDTH / 2 && y < HEIGHT / 2 && x + wide > WIDTH / 2 && y + tall > HEIGHT / 2 && wide < HEIGHT, 'and the rest of the picture is not asked');
  after({ state });
  assert.equal(drawn.at(-1), false);
  model.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(at(0, 0, 5), at(0, 0, -1));
  assert.ok(ray.intersectObject(model, true).every((h) => h.object !== lining));
  hole.open([model]);
  assert.equal(wall.children.length, 1);
  hole.open(null);
  assert.equal(wall.children.length, 0);
});

test('a thing of the table in the group of its level is never cut', () => {
  const hole = opened();
  const [wall, thing] = [cube(new THREE.MeshStandardMaterial()), cube(new THREE.MeshStandardMaterial())];
  const things = Object.assign(new THREE.Group(), { userData: { [WALKED]: true } });
  hole.open([new THREE.Group().add(wall, things.add(thing))]);
  assert.deepEqual([wall, thing].map((m) => m.children.length), [1, 0]);
  assert.deepEqual([wall, thing].map((m) => (m.material as THREE.Material).customProgramCacheKey().endsWith('|hole')), [true, false]);
});

test('what is under the stub, beside the way of the look or behind the figure costs nothing', () => {
  const hole = opened();
  const at4 = (...places: number[][]): THREE.Mesh[] => places.map((p) => cube(new THREE.MeshStandardMaterial(), p));
  const [wall, wide, low, beside, behind] = at4([0, 1.5, 5], [2, 1.5, 3], [0, -0.1, 1.5], [7, 1.5, 3], [0, 1.5, -5]);
  const model = new THREE.Group().add(wall, wide, low, beside, behind);
  const ready = (): number[] => [wall, wide, low, beside, behind].map((m) => m.children.length);
  hole.open([model]);
  assert.deepEqual(ready(), [1, 1, 0, 0, 0]);
  const programs = (): boolean[] => [wall, beside].map((m) => (m.material as THREE.Material).customProgramCacheKey().endsWith('|hole'));
  assert.deepEqual(programs(), [true, false]);

  // the eye went round to the side
  hole.aim(eyeAt([12, 4, 5], [0, 0.9, 0]), WIDTH, HEIGHT, him(), 1);
  const version = (wall.material as THREE.Material).version;
  hole.open([model]);
  assert.deepEqual(ready(), [0, 1, 0, 1, 0]);
  assert.deepEqual(programs(), [true, true], 'the program of what was before him stays till the hole closes');
  assert.equal((wall.material as THREE.Material).version, version, 'and is not made again');
  hole.open(null);
  assert.deepEqual([...ready(), ...programs()], [0, 0, 0, 0, 0, false, false]);
});

test('what one walks on is cut neither for the eye nor for the pointer, by one grid', () => {
  const hole = opened();
  const step = at(0.05, 1.3, 1.05);
  assert.equal(hole.cuts(step), true);
  // four places of half a metre from (-0.5, 0.5): the one at (0…0.5, 1…1.5) is walked on at 1.4 m, under a landing at 5.2
  const climb = { x: -0.5, z: 0.5, cell: 0.5, nx: 2, nz: 2, spans: new Float32Array([...Array.from({ length: 6 }, () => [1e4, -1e4]).flat(), 5, 5.2, 0, 1.4]) };
  const camera = eyeAt([0, 4, 10], [0, 0.9, 0]);
  hole.walk(climb);
  hole.aim(camera, WIDTH, HEIGHT, him(), 1);
  assert.deepEqual([step, at(0.05, 1.5, 1.05), at(-0.05, 1.3, 1.05), at(0.05, 1.3, 0.95), at(0.6, 1.3, 1.05)].map(hole.cuts), [false, true, true, true, true]);
  const mesh = cube(new THREE.MeshStandardMaterial());
  hole.open([mesh]);
  const { uniforms, fragmentShader } = compile(mesh.material as THREE.Material);
  const ndc = step.clone().project(camera);
  const depth = -step.clone().applyMatrix4(camera.matrixWorldInverse).z;
  const pixel = new THREE.Vector4((ndc.x + 1) * WIDTH / 2, (ndc.y + 1) * HEIGHT / 2, 1, 1 / depth);
  const { seeX, seeZ, seeWalk, seeUp, seeLow } = uniforms as unknown as { seeX: { value: THREE.Vector4 }; seeZ: { value: THREE.Vector4 }; seeWalk: { value: THREE.DataTexture }; seeUp: { value: THREE.Vector4 }; seeLow: { value: number } };
  assert.ok(Math.abs(seeX.value.dot(pixel) * depth - 0.55) < 1e-6);
  assert.ok(Math.abs(seeZ.value.dot(pixel) * depth - 0.55) < 1e-6);
  assert.ok(Math.abs(seeUp.value.dot(pixel) * depth + seeLow.value - 1.3) < 1e-6);
  assert.deepEqual([seeWalk.value.image.data, seeWalk.value.image.width, seeWalk.value.image.height], [climb.spans, 2, 2]);
  assert.match(fragmentShader, /texture2D\( seeWalk/);
  hole.walk(null);
  hole.aim(camera, WIDTH, HEIGHT, him(), 1);
  assert.equal(hole.cuts(step), true, 'where nobody knows what is stairs');
});
