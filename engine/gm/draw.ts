import * as THREE from 'three';

/** Overlay colours for GM markers; pass any hex instead if you like. */
export const GM_COLORS = {
  trap: 0xff3b5c,
  fall: 0x4fc3f7,
  loot: 0xffc83d,
  right: 0x3ddc84,
  dud: 0x9a9a9a,
};

/** Unlit material that reads at a glance and ignores scene lighting. */
export const glow = (color: number, opacity = 0.9) =>
  new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, toneMapped: false });

/** Flat ring lying on the floor. */
export function ring(parent: THREE.Object3D, r: number, color: number, x: number, y: number, z: number, tube = 0.025): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 48), glow(color));
  m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

/** Translucent floor rectangle with an outline. */
export function patch(parent: THREE.Object3D, w: number, d: number, color: number, x: number, y: number, z: number, opacity = 0.35): void {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), glow(color, opacity));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  m.renderOrder = 4;
  parent.add(m);
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, d)), new THREE.LineBasicMaterial({ color, toneMapped: false }));
  edge.rotation.x = -Math.PI / 2;
  edge.position.set(x, y + 0.005, z);
  parent.add(edge);
}

export function dashed(parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, color: number): void {
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([a, b]),
    new THREE.LineDashedMaterial({ color, dashSize: 0.18, gapSize: 0.12, toneMapped: false }),
  );
  line.computeLineDistances();
  parent.add(line);
}

export function rod(parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, r: number, color: number): void {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 8), glow(color, 1));
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  parent.add(m);
}

/** Floating gem with a ring under it: "something is here". */
export function pin(parent: THREE.Object3D, color: number, x: number, y: number, z: number): void {
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), glow(color, 1));
  gem.position.set(x, y + 0.42, z);
  parent.add(gem);
  ring(parent, 0.15, color, x, y + 0.3, z, 0.014);
}
