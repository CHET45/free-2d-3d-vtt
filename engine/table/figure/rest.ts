// A model with bones and no clip never moves within itself: its skin is laid once where the bones hold it, and it is drawn
// as a plain mesh, without a skeleton to pass to the graphics card with every frame and with bounds the camera can cull by.

import * as THREE from 'three';

/** Whether a morph target pulls at the mesh as it stands. */
const morphed = (m: THREE.Mesh): boolean => m.morphTargetInfluences?.some((k) => k !== 0) === true;

/** The geometry of a skinned mesh as its bones hold it now, in the space of the mesh; what is not bent is shared. */
function posed(m: THREE.SkinnedMesh): THREE.BufferGeometry {
  const { position, normal, tangent, skinIndex, skinWeight, ...rest } = m.geometry.attributes;
  const g = new THREE.BufferGeometry();
  g.name = m.geometry.name;
  g.setIndex(m.geometry.index);
  for (const group of m.geometry.groups) g.addGroup(group.start, group.count, group.materialIndex);
  g.setDrawRange(m.geometry.drawRange.start, m.geometry.drawRange.count);
  for (const [name, attribute] of Object.entries(rest)) g.setAttribute(name, attribute);

  const bones = m.skeleton.bones.map((bone, i) => new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, m.skeleton.boneInverses[i]));
  const skin = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const p = new Float32Array(position.count * 3);
  const n = normal ? new Float32Array(position.count * 3) : null;
  const t = tangent ? new Float32Array(position.count * 4) : null;
  for (let i = 0; i < position.count; i++) {
    // the sum the vertex shader makes of the bones
    const sum = skin.elements.fill(0);
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      const bone = w === 0 ? undefined : bones[skinIndex.getComponent(i, k)];
      if (bone !== undefined) for (let e = 0; e < 16; e++) sum[e] += bone.elements[e] * w;
    }
    skin.premultiply(m.bindMatrixInverse).multiply(m.bindMatrix);
    // a skin whose weights do not add up to one: the shader drops the fourth coordinate as well
    const e = skin.elements;
    v.fromBufferAttribute(position, i);
    p[i * 3] = e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12];
    p[i * 3 + 1] = e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13];
    p[i * 3 + 2] = e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14];
    if (n !== null) v.fromBufferAttribute(normal, i).transformDirection(skin).toArray(n, i * 3);
    if (t !== null) {
      v.fromBufferAttribute(tangent, i).transformDirection(skin).toArray(t, i * 4);
      t[i * 4 + 3] = tangent.getW(i);
    }
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  if (n !== null) g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  if (t !== null) g.setAttribute('tangent', new THREE.BufferAttribute(t, 4));
  return g;
}

/** Nodes that draw nothing and carry nothing drawn, the bones first of all, are only walked through in every frame. */
function prune(o: THREE.Object3D): void {
  for (const child of [...o.children]) {
    prune(child);
    const drawn = child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points;
    if (!drawn && child.children.length === 0) o.remove(child);
  }
}

/**
 * Puts plain meshes in place of the skinned ones of a parsed model, posed as the bones are now, and takes away the nodes
 * nobody needs any more. World matrices must be up to date. A mesh a morph target pulls at keeps its skeleton, and the
 * nodes stay with it.
 */
export function layToRest(scene: THREE.Object3D): void {
  const skinned: THREE.SkinnedMesh[] = [];
  let kept = false;
  scene.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    if (morphed(o)) kept = true;
    else skinned.push(o);
  });
  if (skinned.length === 0) return;
  for (const m of skinned) {
    const plain = new THREE.Mesh(posed(m), m.material);
    plain.name = m.name;
    plain.userData = m.userData;
    plain.visible = m.visible;
    plain.castShadow = m.castShadow;
    plain.receiveShadow = m.receiveShadow;
    plain.renderOrder = m.renderOrder;
    plain.position.copy(m.position);
    plain.quaternion.copy(m.quaternion);
    plain.scale.copy(m.scale);
    for (const child of [...m.children]) plain.add(child);
    const parent = m.parent ?? scene;
    m.removeFromParent();
    parent.add(plain);
  }
  if (!kept) prune(scene);
  scene.updateMatrixWorld(true);
}
