// A pistol in the hand of a figurine: it appears at the hip, comes up to the aim, fires one to three shots — a star of
// light at the muzzle, a tracer that runs to the target, sparks where it hits, a kick of recoil in the pistol and the
// figurine — then goes down and away. A function of t alone; the pistol is three boxes in the figurine's colour of
// metal, sized up (`size`) so that it reads at the scale of the table.
import * as THREE from 'three';
import type { CodeFx } from './api.ts';

/** The pistol in metres before `size`: slide, barrel and grip, the hand at the origin, the muzzle along +Z. */
const SLIDE = { w: 0.035, h: 0.045, l: 0.2, y: 0.035, z: 0.07 };
const GRIP = { w: 0.03, h: 0.11, l: 0.045, tilt: 0.3 };
const MUZZLE = new THREE.Vector3(0, SLIDE.y, SLIDE.z + SLIDE.l / 2 + 0.01);
/** Seconds: appear, the muzzle flash, the tracer's run, the recoil, the sparks, lowering and vanishing. */
const APPEAR = 0.15;
const FLASH = 0.07;
const TRAVEL = 0.06;
const TRACE = 0.1;
const KICK = 0.12;
const SPARK = 0.3;
const LOWER = 0.25;
/** How long the tracer's bright streak is at most, metres. */
const STREAK = 1.6;
const SPARKS = 10;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (k: number): number => k * k * (3 - 2 * k);
const UP = new THREE.Vector3(0, 1, 0);

/** A flat star of eight points in the XY plane: the muzzle flash. */
function starGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const r = i % 2 === 0 ? 1 : 0.38;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return new THREE.ShapeGeometry(shape);
}

export const handgun: CodeFx<'handgun'> = {
  create(env, p) {
    const who = env.figure(p.on);
    const height = who?.height ?? 1.7;
    const glow = (color: string) => env.own(new THREE.MeshBasicMaterial({
      color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));

    // the pistol
    const metal = env.own(new THREE.MeshStandardMaterial({ color: p.body, metalness: 0.6, roughness: 0.45 }));
    const gun = new THREE.Group();
    const slide = new THREE.Mesh(env.own(new THREE.BoxGeometry(SLIDE.w, SLIDE.h, SLIDE.l)), metal);
    slide.position.set(0, SLIDE.y, SLIDE.z);
    const grip = new THREE.Mesh(env.own(new THREE.BoxGeometry(GRIP.w, GRIP.h, GRIP.l)), metal);
    grip.position.set(0, -GRIP.h / 2 + 0.02, 0);
    grip.rotation.x = GRIP.tilt;
    gun.add(slide, grip);
    gun.visible = false;
    env.root.add(gun);

    // the muzzle flash, the tracer and the sparks
    const flash = new THREE.Mesh(env.own(starGeometry()), glow(p.color));
    flash.visible = false;
    const trace = new THREE.Mesh(env.own(new THREE.CylinderGeometry(0.018, 0.018, 1, 6, 1, true).translate(0, 0.5, 0)), glow(p.color));
    trace.visible = false;
    const sparkMat = glow(p.color);
    const sparks = new THREE.InstancedMesh(env.own(new THREE.CircleGeometry(0.05, 4)), sparkMat, SPARKS * p.shots);
    sparks.visible = false;
    for (const m of [flash, trace, sparks]) {
      m.frustumCulled = false;
      env.root.add(m);
    }
    // where each spark flies, drawn once from the seed: a direction and a pace per spark of each shot
    const flights = Array.from({ length: SPARKS * p.shots }, () => {
      const a = env.rand() * Math.PI * 2;
      const up = env.rand() * 0.8 + 0.1;
      return { dir: new THREE.Vector3(Math.cos(a) * (1 - up), up, Math.sin(a) * (1 - up)).normalize(), speed: 2 + env.rand() * 3 };
    });

    const feet = new THREE.Vector3();
    const target = new THREE.Vector3();
    const forward = new THREE.Vector3();
    const right = new THREE.Vector3();
    const low = new THREE.Vector3();
    const high = new THREE.Vector3();
    const hand = new THREE.Vector3();
    const dirLow = new THREE.Vector3();
    const dirAim = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const muzzle = new THREE.Vector3();
    const at = new THREE.Vector3();
    const look = new THREE.Vector3();
    const m4 = new THREE.Matrix4();
    const scale = new THREE.Vector3();
    const shotTimes = Array.from({ length: p.shots }, (_, i) => p.fire + i * p.every);
    const last = shotTimes[shotTimes.length - 1];

    return {
      update(t) {
        const life = env.life;
        env.place(p.on, feet);
        env.place(p.to, target);
        const ry = who?.actor ? who.actor.facing() : 0;
        forward.set(Math.sin(ry), 0, Math.cos(ry));
        right.set(Math.cos(ry), 0, -Math.sin(ry)).multiplyScalar(-1);
        // at the hip, pointing down and ahead; up at the shoulder, pointing at the target
        low.copy(feet).addScaledVector(UP, height * 0.5).addScaledVector(right, 0.22).addScaledVector(forward, 0.12);
        high.copy(feet).addScaledVector(UP, height * 0.74).addScaledVector(right, 0.12).addScaledVector(forward, 0.42);
        dirLow.copy(forward).addScaledVector(UP, -1.4).normalize();
        dirAim.copy(target).sub(high);
        if (dirAim.lengthSq() < 1e-6) dirAim.copy(forward);
        dirAim.normalize();
        const up = smooth(clamp01((t - 0.05) / Math.max(0.05, p.fire - 0.1)));
        const down = smooth(clamp01((t - last - 0.25) / LOWER));
        const k = up * (1 - down);
        hand.lerpVectors(low, high, k);
        dir.lerpVectors(dirLow, dirAim, k).normalize();
        const appear = smooth(clamp01(t / APPEAR)) * smooth(clamp01((life - t) / APPEAR));

        // the recoil of the shot now, 0..1
        let kick = 0;
        for (const ts of shotTimes) {
          const dt = t - ts;
          if (dt >= 0 && dt <= KICK) kick = Math.max(kick, Math.sin((Math.PI * dt) / KICK));
        }
        gun.position.copy(hand);
        look.copy(hand).add(dir);
        gun.lookAt(look);
        gun.rotateX(-0.45 * kick);
        gun.translateZ(-0.05 * kick * p.size);
        gun.scale.setScalar(p.size * appear + 1e-4);
        gun.visible = appear > 0.001;
        if (who?.actor && kick > 0) who.actor.pose().turn(0, -0.06 * kick, 0);

        // the muzzle in the world, and the flash, the tracer and the sparks of the shot under way
        gun.updateMatrixWorld();
        muzzle.copy(MUZZLE).applyMatrix4(gun.matrixWorld);
        flash.visible = false;
        trace.visible = false;
        let anySpark = false;
        shotTimes.forEach((ts, s) => {
          const dt = t - ts;
          if (dt >= 0 && dt <= FLASH) {
            flash.visible = true;
            flash.position.copy(muzzle);
            flash.quaternion.copy(env.camera.quaternion);
            flash.rotateZ(s * 0.7);
            flash.scale.setScalar(0.22 * p.size * (1 - (0.6 * dt) / FLASH));
          }
          if (dt >= 0 && dt <= TRACE) {
            const dist = muzzle.distanceTo(target);
            const head = Math.min(dist, (dist * dt) / TRAVEL);
            const tail = Math.max(0, head - STREAK);
            if (head - tail > 1e-3) {
              dir.copy(target).sub(muzzle).normalize();
              trace.visible = true;
              trace.position.copy(muzzle).addScaledVector(dir, tail);
              trace.quaternion.setFromUnitVectors(UP, dir);
              trace.scale.set(1, head - tail, 1);
              (trace.material as THREE.MeshBasicMaterial).opacity = 1 - clamp01((dt - TRAVEL) / (TRACE - TRAVEL));
            }
          }
          const ds = dt - TRAVEL;
          for (let i = 0; i < SPARKS; i++) {
            const n = s * SPARKS + i;
            const f = flights[n];
            const live = ds >= 0 && ds <= SPARK;
            const k2 = live ? ds / SPARK : 1;
            at.copy(target).addScaledVector(f.dir, f.speed * ds * (1 - k2 * 0.5));
            scale.setScalar(live ? 1 - k2 : 1e-4);
            m4.compose(at, env.camera.quaternion, scale);
            sparks.setMatrixAt(n, m4);
            anySpark ||= live;
          }
        });
        sparks.instanceMatrix.needsUpdate = true;
        sparks.visible = anySpark;
        env.root.visible = env.host.shownAt(feet.y);
      },
    };
  },
};

