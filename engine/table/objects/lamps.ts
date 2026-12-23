// The light of things («Свет»: a torch, a lamp, a campfire). Every lamp has a glow at its flame and a pool of light on
// its floor, which cost next to nothing; with «Дополнительный свет» the nearest LIGHTS of them to the middle of the view
// shine for real, on walls and figurines too. A real light is dear for every pixel of every material, so there are never
// more; which lamp has one changes by a short fade. Nothing here asks for frames while nothing changes.

import * as THREE from 'three';
import type { Id, LightTone, Vec3 } from '../../../shared/model.ts';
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
}

/**
 * Which lamps are drawn and which of them shine: by the distance on the ground from the middle of the view; one that
 * shines already stays while it is not farther by KEEP. Pure.
 */
export function rankLamps(lamps: readonly Lamp[], x: number, z: number, shining: ReadonlySet<Id>, lights: number): { drawn: Lamp[]; shine: Set<Id> } {
  const far = (l: Lamp) => Math.hypot(l.at[0] - x, l.at[2] - z);
  const byId = (a: Lamp, b: Lamp) => (a.id < b.id ? -1 : 1);
  const drawn = [...lamps].sort((a, b) => far(a) - far(b) || byId(a, b)).slice(0, GLOWS);
  const held = (l: Lamp) => far(l) - (shining.has(l.id) ? KEEP : 0);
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

export interface Lamps {
  /** The burning lamps now, in any order. */
  set(lamps: readonly Lamp[]): void;
  /** «Дополнительный свет» of this page. */
  setLights(on: boolean): void;
  setTime(mix: TimeMix): void;
  /** One frame: ranks the lamps round the middle of the view and runs the fades; true while anything changed. */
  tick(dt: number, x: number, z: number): boolean;
  stats(): { drawn: number; shining: number };
  dispose(): void;
}

export function createLamps(scene: THREE.Object3D): Lamps {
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

  const paint = (d: Drawn): void => {
    const { lamp, k } = d;
    const color = TONES[lamp.tone];
    d.glow.position.set(...lamp.at);
    d.glow.scale.setScalar(0.35 + 0.04 * lamp.r);
    d.glow.material.color.set(color);
    d.glow.material.opacity = 0.3 + 0.4 * share;
    d.pool.position.set(lamp.at[0], lamp.floor + POOL_Y, lamp.at[2]);
    d.pool.scale.set(lamp.r, 1, lamp.r);
    // it fades by its colour: the blending has no use for opacity
    d.pool.material.color.set(color).multiplyScalar(share * (1 - k * (1 - POOL_LEFT)));
    if (d.light) {
      d.light.position.set(...lamp.at);
      d.light.color.set(color);
      d.light.distance = lamp.r * 1.25;
      d.light.intensity = 2.6 * lamp.r * share * k;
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
      map: spot, transparent: true, depthWrite: false, fog: false, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    }));
    glow.name = 'lamp-glow';
    pool.name = 'lamp-pool';
    pool.renderOrder = POOL_ORDER;
    // seen, never clicked
    glow.raycast = pool.raycast = () => {};
    root.add(glow, pool);
    return { lamp, glow, pool, light: null, k: 0 };
  };
  const drop = (d: Drawn): void => {
    giveBack(d);
    d.glow.removeFromParent();
    d.pool.removeFromParent();
    d.glow.material.dispose();
    d.pool.material.dispose();
    drawn.delete(d.lamp.id);
  };
  const rank = (x: number, z: number): void => {
    at = [x, z];
    const next = rankLamps(lamps, x, z, shine, lights ? LIGHTS : 0);
    shine = next.shine;
    if (lights && all.length === 0 && next.drawn.length > 0) {
      for (let i = 0; i < LIGHTS; i++) {
        const light = new THREE.PointLight(0xffffff, 0, 0, 1.6);
        light.name = 'lamp-light';
        root.add(light);
        all.push(light);
        free.push(light);
      }
    }
    const seen = new Set(next.drawn.map((l) => l.id));
    for (const d of [...drawn.values()]) if (!seen.has(d.lamp.id)) drop(d);
    for (const lamp of next.drawn) {
      const d = drawn.get(lamp.id) ?? make(lamp);
      d.lamp = lamp;
      drawn.set(lamp.id, d);
    }
  };

  return {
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
    tick(dt, x, z) {
      const moved = lamps.length > LIGHTS && (at === null || Math.hypot(at[0] - x, at[1] - z) >= RANK_STEP);
      const changed = stale;
      if (changed || moved) rank(x, z);
      stale = false;
      let fading = false;
      for (const d of drawn.values()) {
        const to = shine.has(d.lamp.id) ? 1 : 0;
        if (to === 1 && d.light === null) d.light = free.pop() ?? null;
        // a lamp waits for a light that another still gives up
        const want = d.light === null ? 0 : to;
        if (d.k !== want) {
          const step = dt / FADE_S;
          d.k = want > d.k ? Math.min(want, d.k + step) : Math.max(want, d.k - step);
          fading = true;
        } else if (to === 1 && d.light === null) fading = true;
        else if (!changed) continue;
        if (d.k === 0 && to === 0) giveBack(d);
        paint(d);
      }
      return changed || fading;
    },
    stats: () => ({ drawn: drawn.size, shining: [...drawn.values()].filter((d) => d.light !== null).length }),
    dispose() {
      for (const d of [...drawn.values()]) drop(d);
      for (const l of all) l.dispose();
      disc.dispose();
      spot.dispose();
      root.removeFromParent();
    },
  };
}
