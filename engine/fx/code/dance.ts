// A figurine that dances to a beat in a loop: it bobs on every beat, sways from side to side once every two beats and
// spins round over the last two beats of each phrase; a ring pulses on the ground at its feet and sparks rise around it.
// The motion is the figurine's own pose for the frame (TokenActor.pose, which other effects add to); the ring and the
// sparks are drawn under env.root. Everything is a function of t alone, so a late screen joins the same step; it can
// last on a figurine (engine/fx/lasting.ts), where env.life is Infinity until it is taken off.
import * as THREE from 'three';
import type { CodeFx } from './api.ts';

/** How high the sparks rise, metres, and how long one takes, seconds. */
const SPARK_RISE = 2.2;
const SPARK_TIME = 1.6;
/** The ring's band, as a share of its radius. */
const BAND = 0.12;
/** The forward nod on a beat, radians. */
const NOD = 0.06;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (k: number): number => k * k * (3 - 2 * k);

export const dance: CodeFx<'dance'> = {
  create(env, p) {
    const who = env.figure(p.on);
    const feet = new THREE.Vector3();
    const color = new THREE.Color(p.color);
    const spark = new THREE.Color(p.color2 ?? p.color).lerp(new THREE.Color('#ffffff'), p.color2 === null ? 0.45 : 0);

    const ringMat = env.own(new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    const ringGeo = env.own(new THREE.RingGeometry(p.ring * (1 - BAND), p.ring, 48).rotateX(-Math.PI / 2));
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.frustumCulled = false;
    env.root.add(ring);

    const count = env.quality === 'low' ? Math.ceil(p.sparks / 2) : p.sparks;
    const sparkMat = env.own(new THREE.MeshBasicMaterial({
      color: spark, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    const sparkGeo = env.own(new THREE.CircleGeometry(0.08, 4));
    const sparks = count > 0 ? new THREE.InstancedMesh(sparkGeo, sparkMat, count) : null;
    if (sparks) {
      sparks.frustumCulled = false;
      env.root.add(sparks);
    }
    // each spark's own circle round the figurine, start and pace, drawn once from the seed
    const seeds = Array.from({ length: count }, () => ({ a: env.rand() * Math.PI * 2, r: 0.35 + env.rand() * 0.5, off: env.rand(), pace: 0.8 + env.rand() * 0.5 }));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const at = new THREE.Vector3();

    return {
      update(t) {
        const life = env.life;
        const rise = p.in > 0 ? clamp01(t / p.in) : 1;
        const fade = Number.isFinite(life) ? (p.out > 0 ? clamp01((life - t) / p.out) : t < life ? 1 : 0) : 1;
        const amp = smooth(rise) * smooth(fade);
        const beat = t * p.tempo;
        const f = beat - Math.floor(beat);
        env.place(p.on, feet);

        // the figurine: a bob on the beat, a lean from side to side, a nod, and a spin over the end of each phrase
        const actor = who?.actor ?? null;
        if (actor && amp > 0) {
          const bob = Math.abs(Math.sin(Math.PI * beat)) * p.bounce * 0.3048 * amp;
          const roll = Math.sin(Math.PI * beat) * THREE.MathUtils.degToRad(p.sway) * amp;
          const nod = Math.sin(Math.PI * 2 * beat) * NOD * amp;
          let yaw = 0;
          if (p.spin >= 2) {
            const phrase = beat % p.spin;
            const k = clamp01((phrase - (p.spin - 2)) / 2);
            yaw = smooth(k) * Math.PI * 2 * amp;
          }
          const pose = actor.pose();
          pose.move(0, bob, 0);
          pose.turn(yaw, nod, roll);
        }

        // the ring: brightest on the beat, a breath wider
        const pulse = (1 - f) * (1 - f);
        ringMat.opacity = (0.18 + 0.55 * pulse) * amp;
        ring.position.set(feet.x, feet.y + 0.03, feet.z);
        ring.scale.setScalar(1 + 0.08 * pulse);
        ring.visible = amp > 0.001;

        if (sparks) {
          q.copy(env.camera.quaternion);
          seeds.forEach((sd, i) => {
            const u = ((t / SPARK_TIME) * sd.pace + sd.off) % 1;
            const a = sd.a + t * 0.7 * sd.pace;
            const r = p.ring * sd.r;
            at.set(feet.x + Math.cos(a) * r, feet.y + u * SPARK_RISE, feet.z + Math.sin(a) * r);
            s.setScalar(Math.sin(Math.PI * u) * amp + 1e-4);
            m.compose(at, q, s);
            sparks.setMatrixAt(i, m);
          });
          sparks.instanceMatrix.needsUpdate = true;
          sparks.visible = amp > 0.001;
        }
        env.root.visible = env.host.shownAt(feet.y);
      },
    };
  },
};
