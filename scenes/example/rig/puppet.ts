// The example scene's rig: a wooden puppet made in code, small enough to read whole. It walks a path of any kind (legs
// and arms swing with the metres covered; a climb or a ladder reaches up hand over hand; a ceiling hangs it upside down;
// a leap or a drop tucks the legs; a swing raises both arms), breathes while it stands, raises its arms while `held`,
// lights its visor by `glow` 1–3, strikes at its target (`strike`) and waves (`wave`). Like any rig it lives in world
// space: `root` undoes whatever transform the owner gives `object`.

import * as THREE from 'three';
import type { Rig, RigFactory, RigFrame, Vec3 } from '../../../engine/table/figure/rig-contract.ts';
import type { Skin, VisualEnv, VisualStats } from '../../../engine/table/figure/types.ts';

const WOOD = 0xc9a273;
const JOINT = 0x6b4a2b;
const VISOR = 0x3fd0ff;

/** Heights over the feet, metres. */
const PELVIS = 0.82;
const SHOULDER = 0.62;
const HEAD = 0.78;
const LEG = 0.78;
const ARM = 0.6;
/** Metres one full swing of the legs covers; the swing follows the metres covered on the segment, so every page shows the same step. */
const STRIDE = 1.3;
/** How long the one-shots play, seconds. */
const STRIKE_S = 0.7;
const WAVE_S = 2;

const tmp = new THREE.Vector3();
const left = new THREE.Vector3();
const basis = new THREE.Matrix4();

function capsule(radius: number, length: number, mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.CapsuleGeometry(radius, length, 4, 10);
  // hang from the top: the pivot sits at the upper end
  geo.translate(0, -length / 2 - radius, 0);
  return new THREE.Mesh(geo, mat);
}

const triangles = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;

/** -1..1 eased in and out over 0..1. */
const pulse = (k: number) => Math.sin(Math.PI * Math.min(1, Math.max(0, k)));

export const createPuppet: RigFactory = (env: VisualEnv): Rig => {
  const object = new THREE.Group();
  object.name = 'puppet';
  const root = new THREE.Group();
  root.matrixAutoUpdate = false;
  object.add(root);

  const wood = new THREE.MeshStandardMaterial({ color: WOOD, roughness: 0.75 });
  const joint = new THREE.MeshStandardMaterial({ color: JOINT, roughness: 0.6 });
  const visor = new THREE.MeshStandardMaterial({ color: 0x10202a, emissive: VISOR, emissiveIntensity: 0.3, roughness: 0.3 });
  const materials = [wood, joint, visor];
  const colors = materials.map((m) => m.color.clone());

  // the body frame: x to its left, y along the normal, z forward
  const body = new THREE.Group();
  root.add(body);
  const pelvis = new THREE.Group();
  body.add(pelvis);
  const torso = capsule(0.19, 0.36, wood);
  torso.position.y = SHOULDER + 0.12;
  pelvis.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), wood);
  head.position.y = HEAD;
  pelvis.add(head);
  const eye = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.08), visor);
  eye.position.set(0, HEAD + 0.02, 0.13);
  pelvis.add(eye);

  const limb = (x: number, y: number, radius: number, length: number): { pivot: THREE.Group; mesh: THREE.Mesh } => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    const mesh = capsule(radius, length - 2 * radius, wood);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.25, 10, 8), joint);
    pivot.add(mesh, knob);
    pelvis.add(pivot);
    return { pivot, mesh };
  };
  const armL = limb(0.27, SHOULDER, 0.06, ARM);
  const armR = limb(-0.27, SHOULDER, 0.06, ARM);
  const legL = limb(0.11, 0, 0.075, LEG);
  const legR = limb(-0.11, 0, 0.075, LEG);
  const hand = new THREE.Object3D();
  hand.position.y = -ARM;
  armR.pivot.add(hand);

  const meshes: THREE.Mesh[] = [];
  object.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });

  const up = new THREE.Vector3(0, 1, 0);
  const fwd = new THREE.Vector3(0, 0, 1);
  const goalFwd = new THREE.Vector3();
  let lastNow = Number.NaN;
  let quality = env.quality;
  let disposed = false;

  const setShadows = () => {
    for (const m of meshes) m.castShadow = quality;
  };
  setShadows();

  function update(frame: RigFrame): void {
    object.updateWorldMatrix(true, false);
    root.matrix.copy(object.matrixWorld).invert();
    root.matrixWorldNeedsUpdate = true;
    // a gap in time (first frame, a reload, a page that was away): take the pose at once
    const jumped = !(Math.abs(frame.now - lastNow) < 0.5);
    lastNow = frame.now;
    const dt = jumped ? 0 : Math.min(0.1, Math.max(0, frame.dt));
    const k = jumped ? 1 : 1 - Math.exp(-14 * dt);

    up.set(frame.up[0], frame.up[1], frame.up[2]).normalize();
    goalFwd.set(frame.forward[0], frame.forward[1], frame.forward[2]);
    const act = frame.act;
    const since = act ? frame.now - act.started : Infinity;
    // a strike turns it to its target, in the plane of its surface
    if (act?.id === 'strike' && act.target && since < STRIKE_S + 0.4) {
      tmp.set(act.target[0] - frame.feet[0], act.target[1] - frame.feet[1], act.target[2] - frame.feet[2]);
      tmp.addScaledVector(up, -tmp.dot(up));
      if (tmp.lengthSq() > 1e-6) goalFwd.copy(tmp.normalize());
    }
    goalFwd.addScaledVector(up, -goalFwd.dot(up));
    if (goalFwd.lengthSq() < 1e-8) goalFwd.copy(fwd);
    goalFwd.normalize();
    fwd.lerp(goalFwd, k).addScaledVector(up, -fwd.dot(up));
    if (fwd.lengthSq() < 1e-8) fwd.copy(goalFwd);
    fwd.normalize();
    left.crossVectors(up, fwd).normalize();
    basis.makeBasis(left, up, fwd);
    body.quaternion.setFromRotationMatrix(basis);
    body.position.set(frame.feet[0], frame.feet[1], frame.feet[2]);

    const t = frame.travel;
    const held = (frame.states.held ?? 0) > 0;
    let bob = 0;
    let legSwing = 0;
    let armLx = 0;
    let armRx = 0;
    let armRz = 0;
    let tuck = 0;
    if (t) {
      // a function of where it is on the segment, not of the frames a page drew: the same step on every page
      const s = Math.sin((t.distance / STRIDE) * Math.PI * 2);
      if (t.kind === 'climb' || t.kind === 'ladder') {
        armLx = -2.7 + 0.45 * s;
        armRx = -2.7 - 0.45 * s;
        legSwing = 0.35 * s;
      } else if (t.kind === 'swing') {
        armLx = armRx = -3;
        legSwing = 0.25 * s;
      } else if (t.kind === 'leap' || t.kind === 'drop') {
        tuck = 0.9;
        armLx = armRx = -1.2;
      } else {
        legSwing = 0.6 * s;
        armLx = -0.5 * s;
        armRx = 0.5 * s;
        bob = 0.03 * Math.abs(s);
      }
    } else {
      bob = 0.015 * Math.sin(frame.now * 2.2);
      armLx = 0.06 * Math.sin(frame.now * 1.1);
      armRx = -armLx;
    }
    if (held) {
      armLx = armRx = -2.9;
      armRz = 0;
    }
    if (act?.id === 'strike' && since >= 0 && since < STRIKE_S) {
      armRx = -1.65 * pulse(since / STRIKE_S) + armRx * (1 - pulse(since / STRIKE_S));
    } else if (act?.id === 'wave' && since >= 0 && since < WAVE_S) {
      const w = pulse(since / WAVE_S);
      armRx = -2.8 * Math.min(1, w * 3);
      armRz = 0.45 * Math.sin(since * 12) * w;
    }
    pelvis.position.y = PELVIS + bob - tuck * 0.2;
    legL.pivot.rotation.x = legSwing - tuck;
    legR.pivot.rotation.x = -legSwing - tuck;
    armL.pivot.rotation.x = armLx;
    armR.pivot.rotation.set(armRx, 0, armRz);
    const glow = frame.states.glow ?? 0;
    visor.emissiveIntensity = 0.3 + 0.7 * Math.max(0, Math.min(3, glow));
  }

  void env.warm?.(object);

  return {
    object,
    metrics: { height: PELVIS + HEAD + 0.16, chest: PELVIS + SHOULDER, head: PELVIS + HEAD, hand: [-0.27, PELVIS + SHOULDER - ARM, 0], radius: 0.35 },
    update,
    handPoint(): Vec3 {
      hand.updateWorldMatrix(true, false);
      const p = hand.getWorldPosition(tmp);
      return [p.x, p.y, p.z];
    },
    setSkin(skin: Skin): void {
      materials.forEach((m, i) => {
        m.transparent = skin.opacity < 1;
        m.opacity = skin.opacity;
        m.depthWrite = skin.opacity >= 1;
        m.color.copy(colors[i]).lerp(skin.tint, skin.tintAmount);
      });
    },
    setQuality(high: boolean): void {
      quality = high;
      setShadows();
    },
    stats(): VisualStats {
      return { triangles: meshes.reduce((n, m) => n + triangles(m.geometry), 0), drawCalls: meshes.length, textureBytes: 0 };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const m of meshes) m.geometry.dispose();
      for (const m of materials) m.dispose();
      object.removeFromParent();
    },
  };
};
