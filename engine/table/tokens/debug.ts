// The figurine layer under `?debug`: a crowd of figurines of this screen alone to load the scene with, and a bench
// that turns the camera once round its target and measures the frames. `window.__tokens` in the console.

import * as THREE from 'three';
import type { AppContext } from '../../app.ts';
import { defaultLook, normalizeLook } from '../../../shared/figure.ts';
import type { Look, LookKind } from '../../../shared/figure.ts';
import type { AssetId, Id, PathSeg, TokenState, Vec3 } from '../../../shared/model.ts';
import type { ActReq, StateReq } from '../../../shared/protocol.ts';
import type { RigFrame } from '../figure/rig-contract.ts';
import type { TableStore } from '../state/store.ts';
import type { TokenLayer } from './attach.ts';
import type { TokenDisplay } from './types.ts';

/**
 * What the crowd is made of: the reference mix of the performance budget (two figures, two standees and one model
 * in every five), or one kind alone.
 */
export type StressMix = 'mix' | LookKind;

export interface BenchResult {
  frames: number;
  /** Time between frames, ms. */
  mean: number;
  p95: number;
  /** Draw calls and triangles of the last frame. */
  calls: number;
  triangles: number;
  memory: { geometries: number; textures: number };
  layer: { tokens: number; drawCalls: number; triangles: number; textureBytes: number };
}

export interface TokenDebug {
  readonly layer: TokenLayer;
  /** Adds `n` figurines on a grid round the entry point; returns how many the crowd holds now. */
  stress(n?: number, mix?: StressMix): number;
  /** Takes the whole crowd away. */
  clear(): void;
  /** One turn of the camera round its target in `frames` frames. */
  bench(frames?: number): Promise<BenchResult>;
  /** Sends a figurine of the table along a path, as the GM's path choice will: the answer of the server. */
  path(id: Id, segs: PathSeg[], speed?: number): Promise<unknown>;
  /** Where a figurine is drawn now and at which moment of the server clock: to compare screens. */
  where(id: Id): { now: number; feet: Vec3; up: Vec3; ry: number; path: { t0: number; dur: number } | null } | null;
  /** The GM: a figurine's lasting states and/or act, as the buttons of «ФИГУРКА» send them: the answer of the server. */
  rig(id: Id, set: { states?: TokenState[]; act?: ActReq | null; state?: StateReq }): Promise<unknown>;
  /** The frame a rig figurine's rig was given last (null for another kind), with how many it was given. */
  rigFrame(id: Id): { frames: number; frame: RigFrame | null } | null;
}

export interface TokenDebugOptions {
  ctx: AppContext;
  layer: TokenLayer;
  /** The crowd: the layer keeps these through a snapshot. */
  extras: Map<Id, TokenDisplay>;
  /** Files of this screen alone by asset id; the layer's asset URLs look here first. */
  files: Map<AssetId, string>;
  /** The table's store, for `path`; and the page's server clock, for `where`. */
  store?: Pick<TableStore, 'movePath' | 'token' | 'rigToken'>;
  now?: () => number;
}

/**
 * The asset id of the crowd's model. It names no file of the server: a content hash of twenty zeros does not
 * happen, so a real model never meets this one in the model cache.
 */
export const STRESS_MODEL: AssetId = '00000000000000000000.glb';

const COLORS = ['#c8644a', '#3366cc', '#5aa469', '#d9a441', '#8e5cc2', '#3fa7b5', '#c2557a', '#7d8a99'];
const NAMES = ['Страж', 'Лучник', 'Маг', 'Жрец', 'Плут', 'Рыцарь', 'Друид', 'Бард'];
/** The grid of the crowd: columns, and metres between neighbours. */
const COLUMNS = 8;
const SPACING = 1.2;
/** Of every five figurines of the mix: 16 figures, 16 standees and 8 models in a crowd of 40. */
const MIX: readonly LookKind[] = ['figure', 'standee', 'figure', 'standee', 'model'];

const round = (v: number) => Math.round(v * 100) / 100;

interface ModelPart {
  name: string;
  /** Linear RGB, as glTF writes colours. */
  color: readonly [number, number, number];
  centre: readonly [number, number, number];
  radii: readonly [number, number, number];
  /** Quads round and from top to bottom: 2 x columns x rows triangles. */
  columns: number;
  rows: number;
}

/** The budget's reference model: 3 parts and 20 000 triangles, about the weight of a detailed upload. */
const MODEL_PARTS: readonly ModelPart[] = [
  { name: 'body', color: [0.08, 0.14, 0.3], centre: [0, 0.55, 0], radii: [0.28, 0.55, 0.2], columns: 68, rows: 50 },
  { name: 'head', color: [0.72, 0.45, 0.32], centre: [0, 1.3, 0], radii: [0.19, 0.21, 0.19], columns: 66, rows: 50 },
  { name: 'cloak', color: [0.35, 0.03, 0.03], centre: [0, 0.78, -0.1], radii: [0.34, 0.62, 0.16], columns: 66, rows: 50 },
];

const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const VERTICES = 34962;
const INDICES = 34963;

interface Surface { positions: Float32Array; normals: Float32Array; indices: Uint16Array }

/** An ellipsoid as a grid of latitude and longitude; its faces wind counter-clockwise seen from outside. */
function ellipsoid(part: ModelPart): Surface {
  const { columns, rows } = part;
  const [cx, cy, cz] = part.centre;
  const [rx, ry, rz] = part.radii;
  const count = (columns + 1) * (rows + 1);
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const n = new THREE.Vector3();
  for (let j = 0, k = 0; j <= rows; j++) {
    const phi = (Math.PI * j) / rows;
    for (let i = 0; i <= columns; i++, k += 3) {
      const theta = (2 * Math.PI * i) / columns;
      const ux = Math.sin(phi) * Math.cos(theta);
      const uy = Math.cos(phi);
      const uz = Math.sin(phi) * Math.sin(theta);
      positions.set([cx + rx * ux, cy + ry * uy, cz + rz * uz], k);
      n.set(ux / rx, uy / ry, uz / rz).normalize();
      normals.set([n.x, n.y, n.z], k);
    }
  }
  const indices = new Uint16Array(columns * rows * 6);
  for (let j = 0, k = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++, k += 6) {
      const a = j * (columns + 1) + i;
      const b = a + columns + 1;
      indices.set([a, a + 1, b, a + 1, b + 1, b], k);
    }
  }
  return { positions, normals, indices };
}

function bounds(positions: Float32Array): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < positions.length; k++) {
    min[k % 3] = Math.min(min[k % 3], positions[k]);
    max[k % 3] = Math.max(max[k % 3], positions[k]);
  }
  return { min, max };
}

const padded = (n: number) => Math.ceil(n / 4) * 4;

/** The reference model as the bytes of a GLB file, the same every time. */
export function stressModel(): Uint8Array<ArrayBuffer> {
  const blobs: Uint8Array[] = [];
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  let length = 0;
  const view = (data: Float32Array | Uint16Array, target: number): number => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, target });
    blobs.push(bytes);
    length += padded(bytes.length);
    return bufferViews.length - 1;
  };
  const meshes = MODEL_PARTS.map((part, index) => {
    const s = ellipsoid(part);
    const position = accessors.push({
      bufferView: view(s.positions, VERTICES), componentType: FLOAT, count: s.positions.length / 3, type: 'VEC3', ...bounds(s.positions),
    }) - 1;
    const normal = accessors.push({ bufferView: view(s.normals, VERTICES), componentType: FLOAT, count: s.normals.length / 3, type: 'VEC3' }) - 1;
    const indices = accessors.push({ bufferView: view(s.indices, INDICES), componentType: UNSIGNED_SHORT, count: s.indices.length, type: 'SCALAR' }) - 1;
    return { name: part.name, primitives: [{ attributes: { POSITION: position, NORMAL: normal }, indices, material: index }] };
  });
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: MODEL_PARTS.map((_, i) => i) }],
    nodes: MODEL_PARTS.map((part, i) => ({ name: part.name, mesh: i })),
    meshes,
    materials: MODEL_PARTS.map((part) => ({
      name: part.name,
      pbrMetallicRoughness: { baseColorFactor: [...part.color, 1], metallicFactor: 0, roughnessFactor: 0.8 },
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const textLength = padded(text.length);
  const total = 12 + 8 + textLength + 8 + length;
  const out = new Uint8Array(new ArrayBuffer(total));
  const head = new DataView(out.buffer);
  head.setUint32(0, 0x46546c67, true);
  head.setUint32(4, 2, true);
  head.setUint32(8, total, true);
  head.setUint32(12, textLength, true);
  head.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  // GLB requires spaces as the JSON chunk's padding; the binary chunk keeps the zeros of the fresh buffer
  out.fill(0x20, 20 + text.length, 20 + textLength);
  const bin = 20 + textLength;
  head.setUint32(bin, length, true);
  head.setUint32(bin + 4, 0x004e4942, true);
  let at = bin + 8;
  for (const bytes of blobs) {
    out.set(bytes, at);
    at += padded(bytes.length);
  }
  return out;
}

/** Puts `window.__tokens` up; the function it returns takes it down with the crowd. */
export function installTokenDebug(o: TokenDebugOptions): () => void {
  const { ctx, layer, extras, files } = o;
  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  let modelUrl: string | null = null;

  const lookOf = (kind: LookKind, index: number, color: string): Look => {
    if (kind === 'figure') return defaultLook('pc', `stress-${index}`, color);
    if (kind === 'standee') return normalizeLook({ kind, color });
    // the first rig of the scene: a crowd of rigs for the measures of rigs on screen
    if (kind === 'rig') return normalizeLook({ kind, color, rig: Object.keys(ctx.def.rigs?.rigs ?? {})[0] });
    if (modelUrl === null) {
      modelUrl = URL.createObjectURL(new Blob([stressModel()], { type: 'model/gltf-binary' }));
      files.set(STRESS_MODEL, modelUrl);
    }
    return normalizeLook({ kind, color, model: STRESS_MODEL });
  };

  const api: TokenDebug = {
    layer,

    stress(n = 40, mix = 'mix') {
      const centre = ctx.spawnPoint();
      const spot = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        const index = extras.size;
        const id = `stress_${index}`;
        // typed in a console, so anything that is not one kind is taken for the mix
        const kind = MIX.includes(mix as LookKind) || mix === 'rig' ? (mix as LookKind) : MIX[index % MIX.length];
        const name = `${NAMES[index % NAMES.length]} ${index + 1}`;
        spot.set(
          centre.x + (index % COLUMNS - (COLUMNS - 1) / 2) * SPACING,
          centre.y,
          centre.z + Math.floor(index / COLUMNS) * SPACING,
        );
        const floor = ctx.groundBelow(spot, 3) ?? spot;
        const d: TokenDisplay = {
          id,
          char: id,
          name,
          monogram: name,
          subtitle: 'для замера',
          look: lookOf(kind, index, COLORS[index % COLORS.length]),
          portrait: null,
          p: [floor.x, floor.y, floor.z],
          ry: ((index * 0.7) % (Math.PI * 2)) - Math.PI,
          hidden: false,
          pc: index % 3 === 0,
          hp: { cur: 10 + (index % 21), max: 30, temp: index % 4 === 0 ? 5 : 0 },
          own: false,
          canMove: false,
          blocked: null,
        };
        extras.set(id, d);
        layer.manager.upsert(d);
      }
      return extras.size;
    },

    clear() {
      for (const id of extras.keys()) layer.manager.remove(id);
      extras.clear();
    },

    bench(frames = 240) {
      const { rig, renderer } = ctx;
      const target = rig.controls.target;
      const offset = rig.camera.position.clone().sub(target);
      const up = new THREE.Vector3(0, 1, 0);
      const step = (Math.PI * 2) / frames;
      const times: number[] = [];
      return new Promise<BenchResult>((resolve) => {
        let last = -1;
        let left = frames;
        const frame = (now: number): void => {
          if (last >= 0) times.push(now - last);
          last = now;
          if (left > 0) {
            left--;
            offset.applyAxisAngle(up, step);
            rig.camera.position.copy(target).add(offset);
            ctx.markDirty();
            requestAnimationFrame(frame);
            return;
          }
          const sorted = [...times].sort((a, b) => a - b);
          const mean = sorted.reduce((sum, t) => sum + t, 0) / Math.max(1, sorted.length);
          const info = renderer.info;
          resolve({
            frames: sorted.length,
            mean: round(mean),
            p95: round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0),
            calls: info.render.calls,
            triangles: info.render.triangles,
            memory: { geometries: info.memory.geometries, textures: info.memory.textures },
            layer: layer.manager.stats(),
          });
        };
        requestAnimationFrame(frame);
      });
    },

    path: (id, segs, speed) => o.store?.movePath(id, segs, speed) ?? Promise.resolve({ ok: false, code: 'no-store' }),

    rig: (id, set) => o.store?.rigToken(id, set) ?? Promise.resolve({ ok: false, code: 'no-store' }),

    rigFrame: (id) => {
      const r = layer.manager.rigFrame(id);
      return r === null ? null : { frames: r.frames, frame: r.frame === null ? null : (JSON.parse(JSON.stringify(r.frame)) as RigFrame) };
    },

    where(id) {
      const h = layer.manager.handle(id);
      if (!h) return null;
      const feet = h.feet(new THREE.Vector3(), false);
      const up = h.up(new THREE.Vector3());
      const path = o.store?.token(id)?.path;
      return {
        now: o.now?.() ?? Date.now(),
        feet: [round3(feet.x), round3(feet.y), round3(feet.z)],
        up: [round3(up.x), round3(up.y), round3(up.z)],
        ry: round3(h.facing()),
        path: path ? { t0: path.t0, dur: path.dur } : null,
      };
    },
  };

  const page = window as unknown as { __tokens?: TokenDebug };
  page.__tokens = api;
  return () => {
    api.clear();
    if (page.__tokens === api) delete page.__tokens;
    if (modelUrl === null) return;
    if (files.get(STRESS_MODEL) === modelUrl) files.delete(STRESS_MODEL);
    URL.revokeObjectURL(modelUrl);
    modelUrl = null;
  };
}
