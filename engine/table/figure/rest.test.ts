// A skin laid where the bones hold it: every vertex and normal where the shader would put it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { layToRest } from './rest.ts';

/** An arm of two bones under a scaled, turned node: the lower half is bent, the seam is held by both. */
function arm() {
  const scene = new THREE.Group();
  const holder = new THREE.Group();
  holder.scale.setScalar(0.01);
  holder.rotation.x = 0.4;
  scene.add(holder);
  const upper = new THREE.Bone();
  const lower = new THREE.Bone();
  lower.position.y = 100;
  upper.add(lower);
  holder.add(upper);
  const g = new THREE.CylinderGeometry(10, 10, 200, 8, 4).translate(0, 100, 0);
  const n = g.attributes.position!.count;
  const index = new Uint16Array(n * 4);
  const weight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const k = Math.min(1, Math.max(0, (g.attributes.position!.getY(i) - 50) / 100));
    index.set([0, 1, 0, 0], i * 4);
    weight.set([1 - k, k, 0, 0], i * 4);
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  const material = new THREE.MeshStandardMaterial();
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.name = 'arm';
  mesh.position.set(3, 1, 2);
  scene.add(mesh);
  scene.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([upper, lower]));
  lower.rotation.z = 1;
  scene.updateMatrixWorld(true);
  return { scene, holder, lower, mesh, material, g };
}

/** The vertices as three places them, in the world. */
function vertices(m: THREE.Mesh): number[][] {
  const v = new THREE.Vector3();
  return Array.from({ length: m.geometry.attributes.position!.count }, (_, i) => m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).toArray());
}

test('the vertices stay where the skeleton held them, the normals stand off the bent skin, the rest of the geometry is shared', () => {
  const { scene, mesh, material, g } = arm();
  const before = vertices(mesh);
  layToRest(scene);
  assert.deepEqual(scene.children.map((o) => o.name), ['arm'], 'the bones and what held them are gone');
  const plain = scene.children[0] as THREE.Mesh;
  assert.equal((plain as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh, undefined);
  assert.equal(plain.material, material);
  assert.deepEqual([plain.geometry.index, plain.geometry.attributes.uv], [g.index, g.attributes.uv]);
  vertices(plain).forEach((p, i) => p.forEach((x, k) => assert.ok(Math.abs(x - before[i]![k]!) < 1e-5, `vertex ${i}`)));
  // the top cap looked up before the bend of one radian
  const normals = plain.geometry.attributes.normal!;
  const top = Array.from({ length: normals.count }, (_, i) => i).filter((i) => g.attributes.normal!.getY(i) > 0.99);
  assert.ok(top.length > 0);
  const x = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3(0, 1, 0).applyAxisAngle(x, -0.4).applyAxisAngle(new THREE.Vector3(0, 0, 1), 1).applyAxisAngle(x, 0.4);
  for (const i of top) assert.ok(new THREE.Vector3().fromBufferAttribute(normals, i).distanceTo(up) < 1e-5);
});

test('what hangs on a bone stays there; a mesh a morph target pulls at keeps its skeleton and its bones', () => {
  const held = arm();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), held.material);
  held.lower.add(blade);
  held.scene.updateMatrixWorld(true);
  const at = blade.getWorldPosition(new THREE.Vector3());
  layToRest(held.scene);
  assert.ok(blade.getWorldPosition(new THREE.Vector3()).distanceTo(at) < 1e-9);
  assert.equal(blade.parent, held.lower);

  const face = arm();
  face.mesh.morphTargetInfluences = [0.5];
  layToRest(face.scene);
  assert.equal(face.mesh.parent, face.scene);
  assert.equal(face.holder.children.length, 1);
});
