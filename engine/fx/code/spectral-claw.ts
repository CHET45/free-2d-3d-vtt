// A small drawn clawed paw: it rises out of a little rift beside the target, rakes across it once — three glowing
// scratches stay on the air for a moment — and sinks back. Flat shapes facing the camera, like ink on the scene:
// a dark fill, an outline in the energy colour, pale hooked claws. Five draws, no lights or particles.
import * as THREE from 'three';
import type { CodeFx } from './api.ts';

const clamp = (n: number): number => Math.min(1, Math.max(0, n));
const smooth = (n: number): number => { const k = clamp(n); return k * k * (3 - 2 * k); };
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

type P2 = [number, number];

/**
 * A tapered stroke along a quadratic curve a → c → b, width w0 at a and w1 at b, with round ends: one closed
 * outline. `grow` widens it on every side (the outline layer is the same stroke grown).
 */
function stroke(a: P2, c: P2, b: P2, w0: number, w1: number, grow = 0): THREE.Shape {
  const n = 12;
  const left: P2[] = [];
  const right: P2[] = [];
  const pts: P2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  const half = (i: number): number => mix(w0, w1, i / n) / 2 + grow;
  for (let i = 0; i <= n; i++) {
    const p = pts[i];
    const q = pts[Math.min(n, i + 1)];
    const o = pts[Math.max(0, i - 1)];
    let dx = q[0] - o[0];
    let dy = q[1] - o[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const h = half(i);
    left.push([p[0] - dy * h, p[1] + dx * h]);
    right.push([p[0] + dy * h, p[1] - dx * h]);
  }
  const shape = new THREE.Shape();
  shape.moveTo(left[0][0], left[0][1]);
  for (const p of left) shape.lineTo(p[0], p[1]);
  const cap = (centre: P2, from: P2, h: number) => {
    const a0 = Math.atan2(from[1] - centre[1], from[0] - centre[0]);
    for (let k = 1; k < 6; k++) {
      const ang = a0 - (k / 6) * Math.PI;
      shape.lineTo(centre[0] + Math.cos(ang) * h, centre[1] + Math.sin(ang) * h);
    }
  };
  if (half(n) > 0.004) cap(pts[n], left[n], half(n));
  for (let i = n; i >= 0; i--) shape.lineTo(right[i][0], right[i][1]);
  if (half(0) > 0.004) cap(pts[0], right[0], half(0));
  shape.closePath();
  return shape;
}

/**
 * The paw in metres before `size`, wrist at the origin, fingers up (+Y), claws hooking to +X (the way it rakes).
 * Flesh strokes are the fill and its outline; claws are their own layer.
 */
const FLESH: Array<[P2, P2, P2, number, number]> = [
  [[0.02, -0.34], [0.0, -0.2], [0, -0.04], 0.1, 0.13], // forearm, out of the rift
  [[0, -0.05], [0.0, 0.02], [0.01, 0.08], 0.19, 0.17], // palm
  [[-0.06, 0.08], [-0.1, 0.15], [-0.08, 0.21], 0.06, 0.045], // fingers, fanned
  [[-0.02, 0.1], [-0.03, 0.19], [0.0, 0.25], 0.06, 0.045],
  [[0.03, 0.1], [0.05, 0.18], [0.08, 0.23], 0.06, 0.045],
  [[0.07, 0.07], [0.12, 0.12], [0.15, 0.16], 0.055, 0.04],
  [[-0.08, -0.03], [-0.15, 0.02], [-0.15, 0.08], 0.055, 0.04], // thumb
];
const CLAWS: Array<[P2, P2, P2, number]> = [
  [[-0.08, 0.21], [-0.08, 0.31], [0.0, 0.33], 0.035],
  [[0.0, 0.25], [0.03, 0.35], [0.11, 0.35], 0.035],
  [[0.08, 0.23], [0.13, 0.31], [0.2, 0.29], 0.035],
  [[0.15, 0.16], [0.21, 0.22], [0.26, 0.18], 0.03],
  [[-0.15, 0.08], [-0.17, 0.16], [-0.11, 0.19], 0.028],
];
/** Lift of each layer off the one behind it, toward the camera: no two faces share a plane. */
const LIFT = 0.004;

export const spectralClaw: CodeFx<'spectral-claw'> = {
  create(env, p) {
    const flat = (color: string, additive: boolean) => env.own(new THREE.MeshBasicMaterial({
      color, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    const glowMat = flat(p.color, true);
    const inkMat = flat(p.body, false);
    const hornMat = flat('#f3e7d3', false);
    const riftMat = flat(p.color, true);
    const scratchMat = flat(p.color, true);

    // the paw: outline behind, ink fill, claws (with their own outline grown into the glow layer)
    const glowShapes = [
      ...FLESH.map(([a, c, b, w0, w1]) => stroke(a, c, b, w0, w1, 0.018)),
      ...CLAWS.map(([a, c, b, w]) => stroke(a, c, b, w, 0, 0.012)),
    ];
    const glow = new THREE.Mesh(env.own(new THREE.ShapeGeometry(glowShapes, 3)), glowMat);
    const ink = new THREE.Mesh(env.own(new THREE.ShapeGeometry(FLESH.map(([a, c, b, w0, w1]) => stroke(a, c, b, w0, w1)), 3)), inkMat);
    const talons = new THREE.Mesh(env.own(new THREE.ShapeGeometry(CLAWS.map(([a, c, b, w]) => stroke(a, c, b, w, 0)), 3)), hornMat);
    talons.name = 'spectral-talons';
    ink.position.z = LIFT;
    talons.position.z = LIFT * 2;
    glow.renderOrder = 1;
    ink.renderOrder = 2;
    talons.renderOrder = 3;
    const paw = new THREE.Group();
    paw.add(glow, ink, talons);

    // the rift it comes out of: a thin glowing slit at the wrist's start
    const rift = new THREE.Mesh(env.own(new THREE.ShapeGeometry(stroke([-0.17, 0], [0, 0.02], [0.17, 0], 0.012, 0.012, 0.012), 3)), riftMat);
    rift.renderOrder = 4;

    // the pivot of the swing sits in the rift; the paw stands on it
    const hand = new THREE.Group();
    hand.name = 'spectral-hand';
    const swing = new THREE.Group();
    paw.position.y = 0.34;
    // drawn hooking to +X; the rake runs to -X (toward the target), and the claw tips lead it
    paw.scale.x = -1;
    swing.add(paw);
    hand.add(swing, rift);
    rift.position.z = LIFT * 3;

    // three scratches over the target, drawn left to right as the claws pass
    const scratchShapes = [-1, 0, 1].map((i) => stroke([0, i * 0.09], [0.28, i * 0.09 + 0.05], [0.56, i * 0.09 - 0.03], 0.035, 0.0));
    const scratch = new THREE.Mesh(env.own(new THREE.ShapeGeometry(scratchShapes, 3)), scratchMat);
    scratch.renderOrder = 5;
    // drawn from the start: the reveal group scales from the scratches' left end
    const reveal = new THREE.Group();
    reveal.position.x = 0.28;
    reveal.scale.x = -1;
    reveal.add(scratch);
    const scratches = new THREE.Group();
    scratches.add(reveal);

    env.root.add(hand, scratches);
    for (const m of [glow, ink, talons, rift, scratch]) m.frustumCulled = false;

    const target = new THREE.Vector3();
    const caster = new THREE.Vector3();
    const right = new THREE.Vector3();
    const toCam = new THREE.Vector3();
    const camQ = new THREE.Quaternion();
    return {
      update(t) {
        env.place(p.on, target);
        env.place(p.from, caster);
        env.camera.getWorldQuaternion(camQ);
        right.set(1, 0, 0).applyQuaternion(camQ).setY(0);
        if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
        right.normalize();
        toCam.set(0, 0, 1).applyQuaternion(camQ);
        // the paw comes from the caster's side of the target, as the camera sees it
        const s = caster.clone().sub(target).dot(right) < 0 ? -1 : 1;
        const size = p.size;

        const rise = smooth(t / 0.25);
        const strikeIn = smooth((t - (p.strike - 0.09)) / 0.11);
        const sink = smooth((t - p.strike - 0.2) / 0.3);
        const life = smooth(t / 0.12) * smooth((env.life - t) / 0.2);

        // the rift beside the target, a little low and in front of it
        hand.position.copy(target)
          .addScaledVector(right, s * 0.42 * size)
          .addScaledVector(toCam, 0.65)
          .y -= 0.35 * size;
        hand.quaternion.copy(camQ);
        hand.scale.set(s * size, size, size);
        // out of the rift, cocked back, a fast rake across the target, down again
        swing.position.y = (-0.45 + 0.45 * rise) - 0.5 * sink;
        const windUp = smooth((t - 0.2) / Math.max(0.05, p.strike - 0.29));
        swing.rotation.z = mix(-0.45 * windUp, 1.1, strikeIn);
        swing.scale.setScalar(Math.max(1e-5, 0.6 + 0.4 * rise));
        // the paw clips at the rift: hidden while below it
        paw.visible = swing.position.y > -0.42;
        const open = smooth(t / 0.15) * (1 - smooth((t - p.strike - 0.35) / 0.2));
        rift.scale.set(Math.max(1e-5, open), Math.max(1e-5, 0.5 + 0.5 * open), 1);
        glowMat.opacity = 0.9 * life;
        inkMat.opacity = 0.95 * life;
        hornMat.opacity = life;
        riftMat.opacity = 0.9 * open * life;

        // scratches over the target: drawn as the claws pass, then fade
        const draw = smooth((t - (p.strike - 0.05)) / 0.1);
        const fade = 1 - smooth((t - p.strike - 0.15) / 0.4);
        scratches.position.copy(target).addScaledVector(toCam, 0.7).y -= 0.05 * size;
        scratches.quaternion.copy(camQ);
        scratches.rotateZ(s * -0.6);
        scratches.scale.set(s * size, size, size);
        reveal.scale.x = -Math.max(1e-5, draw);
        scratchMat.opacity = draw * fade;
        scratch.visible = draw > 0.001 && fade > 0.001;

        hand.updateMatrix();
        env.root.visible = life > 0.001 && env.host.shownAt(target.y);
      },
    };
  },
};
