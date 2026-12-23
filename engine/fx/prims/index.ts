// The five pooled primitives every block is drawn with, so that a cast allocates nothing on the GPU once warmed up.
import * as THREE from 'three';
import type { ResolvedArea } from '../../../shared/fx/geometry.ts';
import type { Style } from '../../../shared/fx/vocab.ts';
import { discMaker } from './disc.ts';
import { ADDITIVE, AREA_KIND, STYLE_INDEX } from './glsl.ts';
import { meshMaker } from './mesh.ts';
import { PARTICLE_MAX, particlesMaker } from './particles.ts';
import { createPool, type Pool } from './pool.ts';
import { densityCount } from '../../settings/quality.ts';
import { ribbonMaker } from './ribbon.ts';
import { spriteMaker } from './sprite.ts';
import { noiseTexture, PATTERNS, patternTexture, whiteTexture, type PatternName } from './textures.ts';

export {
  ADDITIVE, AREA_KIND, DISC_APPEAR, DISC_SHAPE, DISC_VANISH, PARTICLE_MODE, PARTICLE_SPRITE, REVEAL_MODE, RIBBON_TAPER,
  SPRITE_SHAPE, STYLE_INDEX,
} from './glsl.ts';
export { PARTICLE_MAX } from './particles.ts';

export interface Prim {
  /** Lives in the fx root group; visible only while acquired. Position, quaternion and scale are the caller's. */
  object: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
}
export type PrimKind = 'sprite' | 'particles' | 'ribbon' | 'disc' | 'mesh';
/**
 * sphere: radius 1 at the origin. hemisphere: radius 1, dome above y = 0. cylinder: radius 1, open, y 0..1.
 * box: 2 x 2 x 2 at the origin. cone: base radius 1 at y = 0, apex at y = 1, open. torus: radius 1 in the XZ plane,
 * tube 0.12. capsule: radius 0.25, y 0..1.
 */
export type MeshGeo = 'sphere' | 'hemisphere' | 'cylinder' | 'box' | 'cone' | 'torus' | 'capsule';

/** Every acquire returns null when its pool is empty; the caller then draws less. */
export interface Prims {
  sprite(): Prim | null;
  /** `count` particles, 1..300. */
  particles(count: number): Prim | null;
  ribbon(): Prim | null;
  disc(): Prim | null;
  /** 'back' draws the inner faces (the inside of a dome). */
  mesh(geo: MeshGeo, side?: 'front' | 'back'): Prim | null;
  /** Hides it, resets uniforms and blending, returns it to its pool. */
  release(p: Prim): void;
  /** Style, colours and blending in one call. color2 null: the style's own core colour. */
  paint(p: Prim, style: Style, color: string, color2: string | null): void;
  /** Painted pattern texture by name: sigil, cracks, ripples, grid, runes, flames, pool, hex, veil. */
  pattern(name: string): THREE.Texture;
  used(): Record<PrimKind, [used: number, cap: number]>;
  /** Halves the caps on 'low'. Objects in use stay until released. */
  setQuality(q: 'high' | 'low'): void;
  /** Share of the particles of every system acquired from now on (the setting «Частицы»), 0..1; default 1. */
  setDensity(d: number): void;
  /** One object of every primitive and side under the fx root, then renderer.compileAsync: the first cast compiles nothing. */
  prewarm(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scene: THREE.Scene): Promise<void>;
  dispose(): void;
}

const CAPS: Record<PrimKind, number> = { sprite: 48, particles: 48, ribbon: 48, disc: 32, mesh: 32 };
const MESH_GEOS: readonly MeshGeo[] = ['sphere', 'hemisphere', 'cylinder', 'box', 'cone', 'torus', 'capsule'];
const WHITE = new THREE.Color(1, 1, 1);
const GREY = new THREE.Color(0.5, 0.5, 0.5);

/** The core colour a style picks when the block leaves color2 out. */
export function defaultColor2(style: Style, color: THREE.Color, out: THREE.Color): THREE.Color {
  switch (style) {
    case 'energy':
      return out.copy(color).lerp(WHITE, 0.8);
    case 'cursed':
      return out.set('#0b0710');
    case 'fire':
      return out.set('#fff1c2');
    case 'smoke':
      return out.copy(color).lerp(GREY, 0.5);
    case 'ink':
      return out.set('#050408');
    case 'solid':
      return out.copy(color).lerp(WHITE, 0.5);
    default:
      return out.set('#ffffff');
  }
}

/** Writes the aimed shape into a particle system's uArea; null switches the spread over the shape off. */
export function setAreaUniform(p: Prim, area: ResolvedArea | null): void {
  const [a, b] = p.uniforms.uArea.value as [THREE.Vector4, THREE.Vector4];
  if (!area) {
    a.set(AREA_KIND.none, 0, 0, 0);
    b.set(0, 0, 0, 0);
    return;
  }
  switch (area.shape) {
    case 'circle':
      a.set(AREA_KIND.circle, area.c[0], area.c[1], area.c[2]);
      b.set(1, 0, area.r, 0);
      break;
    case 'cone':
      a.set(AREA_KIND.cone, area.apex[0], area.apex[1], area.apex[2]);
      b.set(area.dir[0], area.dir[1], area.len, area.half);
      break;
    case 'line':
      a.set(AREA_KIND.line, area.from[0], area.from[1], area.from[2]);
      b.set(area.dir[0], area.dir[1], area.len, area.w);
      break;
    case 'rect':
      a.set(AREA_KIND.rect, area.c[0], area.c[1], area.c[2]);
      b.set(area.dir[0], area.dir[1], area.len, area.w);
      break;
  }
}

type Snapshot = Record<string, unknown>;
interface Entry { kind: PrimKind; defaults: Snapshot; order: number }

interface Copyable { copy(v: unknown): unknown; clone(): unknown }
const isTexture = (v: unknown): boolean => typeof v === 'object' && v !== null && (v as { isTexture?: boolean }).isTexture === true;
const isCopyable = (v: unknown): v is Copyable => typeof v === 'object' && v !== null && typeof (v as Copyable).copy === 'function' && typeof (v as Copyable).clone === 'function';

function snapshot(uniforms: Record<string, THREE.IUniform>): Snapshot {
  const out: Snapshot = {};
  for (const [key, u] of Object.entries(uniforms)) {
    const v: unknown = u.value;
    if (Array.isArray(v)) out[key] = v.map((x: unknown) => (isCopyable(x) ? x.clone() : x));
    else if (isTexture(v)) out[key] = v;
    else out[key] = isCopyable(v) ? v.clone() : v;
  }
  return out;
}

function restore(uniforms: Record<string, THREE.IUniform>, defaults: Snapshot): void {
  for (const [key, def] of Object.entries(defaults)) {
    const u = uniforms[key];
    if (!u) continue;
    if (Array.isArray(def)) {
      const arr = u.value as unknown[];
      def.forEach((d: unknown, i) => {
        if (isCopyable(d) && isCopyable(arr[i])) arr[i].copy(d);
        else arr[i] = d;
      });
    } else if (!isTexture(def) && isCopyable(def) && isCopyable(u.value)) {
      u.value.copy(def);
    } else {
      u.value = def;
    }
  }
}

/** `parent`: the fx root group, added to the scene in world coordinates. */
export function createPrims(parent: THREE.Object3D): Prims {
  const noise = noiseTexture();
  const white = whiteTexture();
  const patterns = new Map<string, THREE.Texture>();
  const entries = new Map<Prim, Entry>();
  const tmp = new THREE.Color();

  const makers = {
    sprite: spriteMaker(parent, noise),
    particles: particlesMaker(parent, noise),
    ribbon: ribbonMaker(parent, noise),
    disc: discMaker(parent, noise, white),
    mesh: meshMaker(parent, noise, white),
  };
  const kinds = Object.keys(CAPS) as PrimKind[];
  let density = 1;
  const pools = {} as Record<PrimKind, Pool<Prim>>;
  for (const kind of kinds) {
    pools[kind] = createPool((key) => {
      const p = makers[kind].make(key);
      entries.set(p, { kind, defaults: snapshot(p.uniforms), order: p.object.renderOrder });
      return p;
    }, CAPS[kind]);
  }

  function take(kind: PrimKind, key = ''): Prim | null {
    const p = pools[kind].acquire(key);
    if (p) p.object.visible = true;
    return p;
  }

  function release(p: Prim): void {
    const e = entries.get(p);
    if (!e || !pools[e.kind].release(p)) return;
    const o = p.object;
    o.visible = false;
    o.position.set(0, 0, 0);
    o.quaternion.identity();
    o.scale.set(1, 1, 1);
    o.renderOrder = e.order;
    (o.material as THREE.ShaderMaterial).blending = THREE.NormalBlending;
    restore(p.uniforms, e.defaults);
  }

  return {
    sprite: () => take('sprite'),
    particles(count) {
      const p = take('particles');
      if (p) {
        const n = densityCount(Number.isFinite(count) ? count : 1, density);
        (p.object.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.min(PARTICLE_MAX, Math.max(1, n));
      }
      return p;
    },
    ribbon: () => take('ribbon'),
    disc: () => take('disc'),
    mesh: (geo, side = 'front') => take('mesh', `${geo}:${side}`),
    release,
    paint(p, style, color, color2) {
      const u = p.uniforms;
      u.uStyle.value = STYLE_INDEX[style] ?? 0;
      (u.uColor.value as THREE.Color).set(color);
      const c2 = u.uColor2.value as THREE.Color;
      if (color2) c2.set(color2);
      else defaultColor2(style, tmp.copy(u.uColor.value as THREE.Color), c2);
      (p.object.material as THREE.ShaderMaterial).blending = ADDITIVE.has(style) ? THREE.AdditiveBlending : THREE.NormalBlending;
    },
    pattern(name) {
      if (!(PATTERNS as readonly string[]).includes(name)) return white;
      let tex = patterns.get(name);
      if (!tex) {
        tex = patternTexture(name as PatternName);
        patterns.set(name, tex);
      }
      return tex;
    },
    used() {
      const out = {} as Record<PrimKind, [number, number]>;
      for (const kind of kinds) out[kind] = [pools[kind].used, pools[kind].cap];
      return out;
    },
    setQuality(q) {
      for (const kind of kinds) pools[kind].cap = q === 'low' ? CAPS[kind] / 2 : CAPS[kind];
    },
    setDensity(d) {
      density = Number.isFinite(d) ? Math.min(1, Math.max(0, d)) : 1;
    },
    async prewarm(renderer, camera, scene) {
      const warm: Array<Prim | null> = [take('sprite'), take('particles'), take('ribbon'), take('disc')];
      for (const geo of MESH_GEOS) warm.push(take('mesh', `${geo}:front`), take('mesh', `${geo}:back`));
      for (const p of warm) if (p) release(p);
      // compile prepares the materials of invisible objects too, so the pooled objects can stay hidden
      if (typeof renderer.compileAsync === 'function') await renderer.compileAsync(parent, camera, scene);
    },
    dispose() {
      for (const kind of kinds) {
        for (const p of pools[kind].items()) {
          parent.remove(p.object);
          (p.object.material as THREE.Material).dispose();
        }
        makers[kind].dispose();
      }
      entries.clear();
      for (const tex of patterns.values()) tex.dispose();
      patterns.clear();
      noise.dispose();
      white.dispose();
    },
  };
}
