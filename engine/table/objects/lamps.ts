// The light of things («Свет»: a torch, a lamp, a campfire) and of the lamps the scene declares (`b.lamp` with a look), in
// one pool. Every lamp has a glow at its flame and a pool of light on its floor, which cost next to nothing; with
// «Дополнительный свет» LIGHTS of them, the nearest to the middle of the view and the brightest, shine for real, on walls and
// figurines too. A real light is dear for every pixel of every material, so there are never more; which lamp has one changes
// by a short fade, and a lamp that comes or goes fades too. A flickering one asks for a few frames a second while it is in
// the view and near; nothing else here asks for frames while nothing changes.

import * as THREE from 'three';
import type { Id, LightTone, Vec3 } from '../../../shared/model.ts';
import { DECOR_FAR_M, SLOW_BAND } from '../../parts.ts';
import { mixed, type LightPreset, type TimeMix } from '../../world/time.ts';

/** Lamps that shine for real at once. */
export const LIGHTS = 4;
/** Lamps drawn at all, the nearest first. */
export const GLOWS = 24;
/** Seconds a lamp takes to pass between the pool of light and the real one. */
const FADE_S = 0.35;
/** The lamps are ranked anew when the middle of the view has moved this far, metres. */
const RANK_STEP = 0.5;
/** A lamp that shines keeps its real light until another is nearer by this, metres. */
const KEEP = 1;
/** The pool of light over its floor, metres: over a rug (pictures.ts), under nothing that reads. */
const POOL_Y = 0.035;
/** Before the fog of war of a raised map (engine/map3d/fog.ts), which covers it. */
const POOL_ORDER = 1;
/** Metres nearer a lamp counts for every metre it lights: a hearth keeps its real light before a candle beside. */
const BRIGHT = 0.5;
/** Steps a second of a flicker, and past DECOR_FAR_M from the camera; past SLOW_BAND times that it rests. */
const FLICKER_HZ = 20;
const FLICKER_FAR_HZ = 8;
/** How far a flicker of 1 goes to either side of the steady light. */
const FLICKER_DEPTH = 0.28;
/** What is left of the pool under a real light, which a flame near the floor sends mostly along it. */
const POOL_LEFT = 0.3;

const TONES: Record<LightTone, number> = { fire: 0xff9a45, lamp: 0xffd9a0, pale: 0xe6eeff, blue: 0x6fb0ff, green: 0x7dff9a, violet: 0xb98aff };
/** How much of a lamp the time of day leaves. */
const BY_TIME: Record<LightPreset, number> = { day: 0.2, dusk: 0.65, night: 1 };

/** A burning lamp of the page; world metres. */
export interface Lamp {
  id: Id;
  /** Where its flame is. */
  at: Vec3;
  /** The floor its pool of light lies on. */
  floor: number;
  r: number;
  tone: LightTone;
  /** Instead of the tone's. */
  color?: number;
  /** 1 when absent. */
  power?: number;
  /** 0 to 1; a steady light when absent. */
  flicker?: number;
  /** The walls round it, [x, z] in world metres: its pool of light ends there. */
  room?: ReadonlyArray<readonly [number, number]>;
}

/** The light of a flickering lamp at a moment, 1 being steady; `at` keeps two flames beside each other apart. Pure. */
export function flickerOf(amount: number, t: number, at: Vec3): number {
  const s = at[0] * 12.9 + at[2] * 78.2;
  return 1 + amount * FLICKER_DEPTH * (0.4 * Math.sin(9.1 * t + s) + 0.3 * Math.sin(23.7 * t + 2 * s) + 0.3 * Math.sin(3.3 * t + 3 * s));
}

/**
 * Which lamps are drawn, by the distance on the ground from the middle of the view, and which of them shine: by the same
 * distance less BRIGHT for what they light; one that shines already stays while it is not farther by KEEP. Pure.
 */
export function rankLamps(lamps: readonly Lamp[], x: number, z: number, shining: ReadonlySet<Id>, lights: number): { drawn: Lamp[]; shine: Set<Id> } {
  const far = (l: Lamp) => Math.hypot(l.at[0] - x, l.at[2] - z);
  const byId = (a: Lamp, b: Lamp) => (a.id < b.id ? -1 : 1);
  const drawn = [...lamps].sort((a, b) => far(a) - far(b) || byId(a, b)).slice(0, GLOWS);
  const held = (l: Lamp) => far(l) - BRIGHT * l.r * (l.power ?? 1) - (shining.has(l.id) ? KEEP : 0);
  const shine = new Set([...drawn].sort((a, b) => held(a) - held(b) || byId(a, b)).slice(0, lights).map((l) => l.id));
  return { drawn, shine };
}

interface Drawn {
  lamp: Lamp;
  glow: THREE.Sprite;
  pool: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  light: THREE.PointLight | null;
  /** 0: the pool of light alone, 1: the real light. */
  k: number;
  /** 0: not there yet or gone, 1: there. */
  here: number;
  /** No lamp any more, or too far: it fades out and goes. */
  leaving: boolean;
  /** The flicker now, 1 being steady. */
  f: number;
  /** What the pool of a lamp in a room was cut for. */
  cut: string;
}

/** A soft round spot, white on black for additive drawing. */
function spotTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.min(1, Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2));
      const v = Math.round(255 * (1 - d) ** 2 * (1 + 2 * d));
      data.set([v, v, v, 255], (y * n + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, n, n);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Added light fades out in the haze; three's own text would add the colour of the haze to it. */
function thinInHaze(m: THREE.Material): void {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', THREE.ShaderChunk.fog_fragment.replace('mix( gl_FragColor.rgb, fogColor, fogFactor )', 'gl_FragColor.rgb * ( 1.0 - fogFactor )'));
  };
}

/** The floor of a room in the texture of a spot round the lamp: the light ends at the walls. */
function roomFloor(l: Lamp): THREE.BufferGeometry {
  const ring = l.room!.map(([x, z]) => new THREE.Vector2(x, z));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(ring.flatMap((p) => [p.x - l.at[0], 0, p.y - l.at[2]]), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(ring.flatMap((p) => [0.5 + (p.x - l.at[0]) / (2 * l.r), 0.5 + (p.y - l.at[2]) / (2 * l.r)]), 2));
  // a ring may run either way: the material draws both sides
  g.setIndex(THREE.ShapeUtils.triangulateShape(ring, []).flat());
  return g;
}

export interface Lamps {
  /** What it draws. */
  readonly root: THREE.Object3D;
  /** The burning lamps now, in any order. */
  set(lamps: readonly Lamp[]): void;
  /** «Дополнительный свет» of this page. */
  setLights(on: boolean): void;
  setTime(mix: TimeMix): void;
  /** Whether decorative animation runs: without it every flame is steady. */
  setMotion(on: boolean): void;
  /**
   * One frame: ranks the lamps round the middle of the view, runs the fades and, for `camera`, the flickers in its view;
   * true while anything changed.
   */
  tick(dt: number, x: number, z: number, camera?: THREE.Camera): boolean;
  stats(): { drawn: number; shining: number };
  dispose(): void;
}

/**
 * `ready`: the real lights are made at once, before the first picture, for a scene that has lamps of its own. `grown`: told
 * the group whenever something was added to it.
 */
export function createLamps(scene: THREE.Object3D, o: { ready?: boolean; grown?(root: THREE.Object3D): void } = {}): Lamps {
  const root = new THREE.Group();
  root.name = 'lamps';
  scene.add(root);
  const spot = spotTexture();
  const disc = new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2);
  const drawn = new Map<Id, Drawn>();
  /** Made with the first lamp: another number of lights compiles every lit material again, so afterwards it never changes. */
  const free: THREE.PointLight[] = [];
  const all: THREE.PointLight[] = [];
  let lamps: readonly Lamp[] = [];
  let lights = true;
  let share = 1;
  let stale = false;
  let at: [number, number] | null = null;
  let shine = new Set<Id>();
  let motion = true;
  let clock = 0;
  let beat = 0;
  let farBeat = 0;
  const frustum = new THREE.Frustum();
  const sphere = new THREE.Sphere();
  const eye = new THREE.Vector3();
  const matrix = new THREE.Matrix4();

  const paint = (d: Drawn): void => {
    const { lamp, k } = d;
    const color = lamp.color ?? TONES[lamp.tone];
    const bright = share * (lamp.power ?? 1) * d.here * d.f;
    d.glow.position.set(...lamp.at);
    d.glow.scale.setScalar((0.35 + 0.04 * lamp.r) * Math.min(1, Math.sqrt(lamp.power ?? 1)));
    d.glow.material.color.set(color);
    d.glow.material.opacity = (0.3 + 0.4 * share) * d.here * d.f;
    d.pool.position.set(lamp.at[0], lamp.floor + POOL_Y, lamp.at[2]);
    if (lamp.room) {
      const cut = `${lamp.at[0]} ${lamp.at[2]} ${lamp.r}`;
      if (d.cut !== cut) {
        if (d.pool.geometry !== disc) d.pool.geometry.dispose();
        d.pool.geometry = roomFloor(lamp);
        d.cut = cut;
      }
      d.pool.scale.set(1, 1, 1);
    } else {
      if (d.pool.geometry !== disc) d.pool.geometry.dispose();
      d.pool.geometry = disc;
      d.cut = '';
      d.pool.scale.set(lamp.r, 1, lamp.r);
    }
    // it fades by its colour: the blending has no use for opacity
    d.pool.material.color.set(color).multiplyScalar(bright * (1 - k * (1 - POOL_LEFT)));
    if (d.light) {
      d.light.position.set(...lamp.at);
      d.light.color.set(color);
      d.light.distance = lamp.r * 1.25;
      d.light.intensity = 2.6 * lamp.r * bright * k;
    }
  };
  const giveBack = (d: Drawn): void => {
    if (!d.light) return;
    d.light.intensity = 0;
    free.push(d.light);
    d.light = null;
  };
  const make = (lamp: Lamp): Drawn => {
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: spot, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    // it brightens what is drawn under it (dst × (1 + light)), as light does: a paler paint over it would wash the map out
    const pool = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({
      map: spot, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    }));
    thinInHaze(glow.material);
    thinInHaze(pool.material);
    glow.name = 'lamp-glow';
    pool.name = 'lamp-pool';
    pool.renderOrder = POOL_ORDER;
    // seen, never clicked
    glow.raycast = pool.raycast = () => {};
    root.add(glow, pool);
    return { lamp, glow, pool, light: null, k: 0, here: 0, leaving: false, f: 1, cut: '' };
  };
  const drop = (d: Drawn): void => {
    giveBack(d);
    d.glow.removeFromParent();
    d.pool.removeFromParent();
    d.glow.material.dispose();
    d.pool.material.dispose();
    if (d.pool.geometry !== disc) d.pool.geometry.dispose();
    drawn.delete(d.lamp.id);
  };
  const makeLights = (): void => {
    for (let i = 0; i < LIGHTS; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 0, 1.6);
      light.name = 'lamp-light';
      light.visible = lights;
      root.add(light);
      all.push(light);
      free.push(light);
    }
  };
  if (o.ready) makeLights();
  /** The flickers of this frame; true when one changed. Those out of the view wait. */
  const flicker = (dt: number, camera: THREE.Camera | undefined): boolean => {
    clock += dt;
    beat += dt;
    farBeat += dt;
    const near = beat >= 1 / FLICKER_HZ - 1e-9;
    const far = farBeat >= 1 / FLICKER_FAR_HZ - 1e-9;
    if (near) beat = 0;
    if (far) farBeat = 0;
    if (!near && !far) return false;
    if (camera) {
      camera.updateMatrixWorld();
      camera.getWorldPosition(eye);
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }
    let changed = false;
    for (const d of drawn.values()) {
      const amount = d.lamp.flicker ?? 0;
      if (amount === 0 && d.f === 1) continue;
      sphere.center.set(...d.lamp.at);
      sphere.radius = d.lamp.r;
      const dist = camera ? eye.distanceTo(sphere.center) : 0;
      let f = 1;
      if (motion && dist <= DECOR_FAR_M * SLOW_BAND) {
        if (!(dist <= DECOR_FAR_M ? near : far) || (camera && !frustum.intersectsSphere(sphere))) continue;
        f = flickerOf(amount, clock, d.lamp.at);
      }
      if (f === d.f) continue;
      d.f = f;
      paint(d);
      changed = true;
    }
    return changed;
  };
  const rank = (x: number, z: number): void => {
    at = [x, z];
    const next = rankLamps(lamps, x, z, shine, lights ? LIGHTS : 0);
    shine = next.shine;
    if (lights && all.length === 0 && next.drawn.length > 0) makeLights();
    const seen = new Set(next.drawn.map((l) => l.id));
    for (const d of drawn.values()) d.leaving = !seen.has(d.lamp.id);
    const before = drawn.size;
    for (const lamp of next.drawn) {
      const d = drawn.get(lamp.id) ?? make(lamp);
      d.lamp = lamp;
      drawn.set(lamp.id, d);
    }
    if (drawn.size > before) o.grown?.(root);
  };

  return {
    root,
    set(list) {
      lamps = list;
      stale = true;
    },
    setLights(on) {
      if (on === lights) return;
      lights = on;
      for (const l of all) l.visible = on;
      stale = true;
    },
    setTime(mix) {
      share = mixed(mix, (t) => BY_TIME[t]);
      if (drawn.size > 0) stale = true;
    },
    setMotion(on) {
      motion = on;
    },
    tick(dt, x, z, camera) {
      const moved = lamps.length > LIGHTS && (at === null || Math.hypot(at[0] - x, at[1] - z) >= RANK_STEP);
      const changed = stale;
      if (changed || moved) rank(x, z);
      stale = false;
      let fading = false;
      const step = dt / FADE_S;
      for (const d of drawn.values()) {
        const to = !d.leaving && shine.has(d.lamp.id) ? 1 : 0;
        const here = d.leaving ? 0 : 1;
        const coming = d.here !== here;
        if (coming) {
          d.here = here > d.here ? Math.min(1, d.here + step) : Math.max(0, d.here - step);
          fading = true;
        }
        if (to === 1 && d.light === null) d.light = free.pop() ?? null;
        // a lamp waits for a light that another still gives up
        const want = d.light === null ? 0 : to;
        if (d.k !== want) {
          d.k = want > d.k ? Math.min(want, d.k + step) : Math.max(want, d.k - step);
          fading = true;
        } else if (to === 1 && d.light === null) fading = true;
        else if (!changed && !coming) continue;
        if (d.k === 0 && to === 0) giveBack(d);
        if (d.leaving && d.here === 0) drop(d);
        else paint(d);
      }
      return flicker(dt, camera) || changed || fading;
    },
    stats: () => ({ drawn: [...drawn.values()].filter((d) => !d.leaving).length, shining: [...drawn.values()].filter((d) => d.light !== null).length }),
    dispose() {
      for (const d of [...drawn.values()]) drop(d);
      for (const l of all) l.dispose();
      disc.dispose();
      spot.dispose();
      root.removeFromParent();
    },
  };
}
