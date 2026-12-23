import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createPawn } from './pawn.ts';

// The pawn is drawn again with the figure builder's pen in stage B: these cases hold for any drawing
// that keeps S2's rules for the pawn, so they read it through its meshes and never through how it is laid out.

function env(over = {}) {
  return {
    assetUrl: (id) => '/media/' + id, quality: true, weak: false, lighting: 'day', anisotropy: 4,
    viewport: new THREE.Vector2(1280, 720), invalidate() {}, ...over,
  };
}

const skin = (opacity, tintAmount = 0) => ({ opacity, tint: new THREE.Color(1, 0, 0), tintAmount });

/** Wherever they hang: a pawn may be one mesh, or a body with an outline beside it. */
function meshes(pawn) {
  const found = [];
  pawn.object.traverse((o) => {
    if (o.isMesh) found.push(o);
  });
  return found;
}

const isFigureMaterial = (m) => m.isMeshToonMaterial === true;
/** The body carries the colours and takes the light; an outline is drawn in a material of its own. */
const bodies = (pawn) => meshes(pawn).filter((m) => [m.material].flat().some(isFigureMaterial));
const casts = (pawn) => meshes(pawn).some((m) => m.castShadow);
const receives = (pawn) => meshes(pawn).some((m) => m.receiveShadow);

function geometryOf(pawn) {
  const found = new Set(bodies(pawn).map((m) => m.geometry));
  assert.equal(found.size, 1, 'one geometry for the body');
  return [...found][0];
}

function materialOf(pawn) {
  const found = new Set(bodies(pawn).flatMap((m) => [m.material].flat()).filter(isFigureMaterial));
  assert.equal(found.size, 1, 'one figure material');
  return [...found][0];
}

/** Every vertex of the body in the frame of the pawn; `paint` is true where it has the colour of the pawn. */
function vertices(pawn, hex) {
  const paint = new THREE.Color(hex);
  pawn.object.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  const list = [];
  for (const mesh of bodies(pawn)) {
    const { position, color } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      const d = [color.getX(i) - paint.r, color.getY(i) - paint.g, color.getZ(i) - paint.b];
      list.push({ x: p.x, y: p.y, z: p.z, paint: d.every((v) => Math.abs(v) < 1e-4) });
    }
  }
  return list;
}

test('a pawn stands on the origin, turns with its token and is measured as it is drawn', () => {
  const pawn = createPawn('#3f7d4e', env());
  assert.equal(pawn.kind, 'pawn');
  assert.equal(pawn.billboard, false);

  const box = new THREE.Box3().setFromObject(pawn.object);
  const m = pawn.metrics;
  assert.ok(Math.abs(box.min.y) < 1e-3, `feet at ${box.min.y}`);
  assert.ok(Math.abs(box.max.y - m.height) < 0.01, `top at ${box.max.y}, height ${m.height}`);
  assert.ok(Math.abs(box.min.x + box.max.x) < 0.04 && Math.abs(box.min.z + box.max.z) < 0.04, 'on the axis of its base');
  assert.ok(m.chest > 0 && m.chest < m.head && m.head < m.height, `chest ${m.chest}, head ${m.head}, height ${m.height}`);
  // the right side of a figurine that faces +Z is −X
  assert.ok(m.hand[0] < 0 && m.hand[0] >= box.min.x - 1e-3, `hand at ${m.hand[0]}, arm ends at ${box.min.x}`);
  assert.ok(m.hand[1] > 0 && m.hand[1] < m.height, `hand at height ${m.hand[1]}`);
  assert.ok(m.radius > 0);
  pawn.dispose();
});

test('the body has a normal and a colour at every vertex, which the figure material reads', () => {
  const pawn = createPawn('#3f7d4e', env());
  const g = geometryOf(pawn);
  const { position, normal, color } = g.attributes;
  assert.ok(position && normal && color, Object.keys(g.attributes).join(', '));
  assert.equal(normal.count, position.count);
  assert.equal(color.count, position.count);
  assert.equal(color.itemSize, 3);
  for (const attribute of [position, normal, color]) {
    assert.ok(attribute.array.every((v) => Number.isFinite(v)));
  }
  if (g.index) assert.ok(g.index.array.every((i) => i < position.count));
  pawn.dispose();
});

test('the colour of the pawn reads from every side, and neither its head nor its feet carry it', () => {
  const pawn = createPawn('#3f7d4e', env());
  const all = vertices(pawn, '#3f7d4e');
  const painted = all.filter((v) => v.paint);
  assert.ok(painted.length > 0, 'the colour is on the doll');
  const sides = { front: (v) => v.z > 0.1, back: (v) => v.z < -0.1, left: (v) => v.x > 0.1, right: (v) => v.x < -0.1 };
  for (const [side, on] of Object.entries(sides)) assert.ok(painted.some(on), side);
  const height = pawn.metrics.height;
  for (const v of painted) assert.ok(v.y > 0.1 * height && v.y < 0.85 * height, `paint at height ${v.y}`);
  assert.ok(all.some((v) => !v.paint && v.y > 0.9 * height), 'a head of its own');
  assert.ok(all.some((v) => !v.paint && v.y < 0.1 * height), 'feet of their own');
  pawn.dispose();
});

test('pawns of one colour share a geometry; it goes with the last of them and is made again', () => {
  // colours no other test uses: a pawn left behind by a failed test must not hold this geometry
  const a = createPawn('#51627a', env());
  const b = createPawn('#51627a', env());
  const other = createPawn('#51627b', env());
  const geometry = geometryOf(a);
  assert.equal(geometryOf(b), geometry);
  assert.notEqual(geometryOf(other), geometry);
  let disposed = 0;
  geometry.addEventListener('dispose', () => disposed++);
  a.dispose();
  a.dispose();
  other.dispose();
  assert.equal(disposed, 0, 'the second pawn still draws it');
  b.dispose();
  assert.equal(disposed, 1);

  const c = createPawn('#51627a', env());
  const again = geometryOf(c);
  assert.notEqual(again, geometry);
  assert.deepEqual([...again.attributes.position.array], [...geometry.attributes.position.array]);
  c.dispose();
});

test('every pawn owns its figure material: a skin on one leaves the other alone', () => {
  const a = createPawn('#3f7d4e', env());
  const b = createPawn('#3f7d4e', env());
  const m = materialOf(a);
  const n = materialOf(b);
  assert.equal(m.vertexColors, true);
  assert.ok(m.gradientMap);
  assert.notEqual(n, m);
  assert.equal(n.customProgramCacheKey(), m.customProgramCacheKey(), 'one program for both');

  a.setSkin(skin(0.45));
  assert.deepEqual([m.transparent, m.depthWrite, m.opacity], [true, false, 0.45]);
  assert.deepEqual([n.transparent, n.opacity], [false, 1]);
  a.setSkin(skin(1));
  assert.deepEqual([m.transparent, m.depthWrite, m.opacity], [false, true, 1]);

  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.toon.vertexShader, fragmentShader: THREE.ShaderLib.toon.fragmentShader };
  m.onBeforeCompile(shader, null);
  a.setSkin(skin(1, 0.5));
  assert.deepEqual(shader.uniforms.uTint.value.toArray(), [1, 0, 0, 0.5]);
  a.dispose();
  b.dispose();
});

test('the body casts a shadow while quality is on, and nothing of a pawn receives one', () => {
  const fine = createPawn('#3f7d4e', env({ quality: true }));
  assert.equal(casts(fine), true);
  assert.equal(receives(fine), false);
  fine.setQuality(false);
  assert.equal(casts(fine), false);
  fine.setQuality(true);
  assert.equal(casts(fine), true);

  const plain = createPawn('#3f7d4e', env({ quality: false }));
  assert.equal(casts(plain), false);
  assert.equal(receives(plain), false);
  fine.dispose();
  plain.dispose();
});

test('stats: no texture; without quality the body alone, with it the shadow pass as well', () => {
  const pawn = createPawn('#3f7d4e', env({ quality: true }));
  const g = geometryOf(pawn);
  const triangles = (g.index ? g.index.count : g.attributes.position.count) / 3;
  pawn.setQuality(false);
  assert.deepEqual(pawn.stats(), { triangles, drawCalls: 1, textureBytes: 0 });
  pawn.setQuality(true);
  const fine = pawn.stats();
  assert.ok(fine.drawCalls > 1 && fine.triangles > triangles, JSON.stringify(fine));
  assert.equal(fine.textureBytes, 0);
  pawn.dispose();
});

test('dispose releases the figure material once, however often it is called', () => {
  const pawn = createPawn('#3f7d4e', env());
  let disposed = 0;
  materialOf(pawn).addEventListener('dispose', () => disposed++);
  pawn.dispose();
  pawn.dispose();
  assert.equal(disposed, 1);
});

test('a colour written in capitals is the same pawn', () => {
  const lower = createPawn('#a1b2c3', env());
  const upper = createPawn('#A1B2C3', env());
  assert.equal(geometryOf(upper), geometryOf(lower));
  lower.dispose();
  upper.dispose();
});
