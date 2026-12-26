// The sight geometry of a scene as bytes: what the GM page (or `node tools/sight.mjs`) makes from the built scene,
// sends to the server and the server keeps in campaign/sight/<scene>.bin. Little endian:
//
//   u32 magic 'SGT2', u32 version, u32 V vertices, u32 T triangles, u32 S solids, u32 J bytes of JSON,
//   16 bytes: the id of the build that made it (ASCII hex, tools/build-id.mjs; zeros when unknown)
//   f32 × 3V vertices, u32 × 3T indices, u32 × (S + 1) first triangle of each solid and T, J bytes of UTF-8 JSON
//
// The JSON holds the scene's origin; the frames of the things of the scene file (b.object): their pivot and their box
// as built around it, which the server needs for the dynamic occluders of their states; and the map parts (the world
// boxes of the scene's `part-<id>` groups), which name the part of every cell; and, for the darkness of the fog of war,
// the lamps the scene declares and whether it is night there by itself (both left out where there is none). The hash names the
// geometry: it covers every byte except the build id, so the same geometry from a new build keeps its hash (and with
// it its cells and the explored memory); the server only restamps the build (`stampBuild`). The build sits in the
// header, a fixed slot, so a restamp is a copy with sixteen bytes changed and the hash skips a fixed range.
//
// The format before, 'SGT1' (no build, no parts), is refused as an older format: the server holds no geometry from
// it, and the GM page sends its own again. Pure.

import { isId } from '../ids.ts';
import { LIMITS } from '../limits.ts';
import type { Issue } from '../issue.ts';
import type { Mech, Vec3 } from '../model.ts';
import { mech as readMech } from '../validate.ts';
import type { SightMesh } from './solids.ts';

/**
 * A thing of the scene file as built: its pivot (world metres) and its own-frame box around the pivot. `mech`: the
 * states its scene file declares, as its record would store them (a thing the GM never touched has no record, and
 * stands in its first state). `prop`: the scene marked it a big prop that hides by its box (`ObjectDef.sight`).
 */
/** `support`: the deck of a walkable thing in its own frame (engine/scene.ts `ObjectDef.support`). */
export interface SightFrame { key: string; origin: Vec3; min: Vec3; max: Vec3; mech?: Mech; prop?: true; support?: { min: Vec3; max: Vec3 } }

/** A map part: its id (the scene's `part-<id>` group) and its world box, metres. */
export interface SightMapPart { id: string; min: Vec3; max: Vec3 }

/**
 * A lamp the scene declares (`b.lamp`): its flame as built, world metres, and how far it lights. `key`: the thing it
 * burns on, with which it moves, hides and breaks.
 */
export interface SightLamp { at: Vec3; r: number; key?: string }

export interface SightGeometry {
  mesh: SightMesh;
  /** The scene's origin: where level-local metres sit in the world. */
  origin: Vec3;
  frames: SightFrame[];
  /**
   * The map parts in the order a cell looks them up (the first box holding the cell's centre names its part);
   * empty when the scene declares none. Decoded bytes always carry the list.
   */
  parts?: SightMapPart[];
  /** The scene's own lamps, for the darkness of the fog of war; absent when it declares none. */
  lamps?: SightLamp[];
  /** It is night in the scene by itself (`lighting: 'night'`), until the GM chooses a time of day. */
  night?: true;
  /** The id of the build that made the bytes: sixteen hex digits, or empty when unknown. Not covered by the hash. */
  build?: string;
}

const MAGIC = 0x32544753; // 'SGT2'
const MAGIC_V1 = 0x31544753; // 'SGT1'
const VERSION = 2;
/** Where the build id sits in the header, and its length. */
const BUILD_AT = 24;
const BUILD_LEN = 16;
const HEAD = BUILD_AT + BUILD_LEN;
const BUILD_RE = /^[0-9a-f]{16}$/;

/**
 * The bytes of a sight file as they come: a Node Buffer or a Uint8Array on the server, an ArrayBuffer where the
 * browser's socket delivers binary (`sight:get`).
 */
export type SightData = ArrayBuffer | Uint8Array;

/** A view of the bytes, whichever form they came in. */
export function sightBytes(data: SightData): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

const magicOf = (b: Uint8Array): number => (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;

/** Writes a build id (sixteen hex digits, or empty: zeros) into the header slot of `out`. */
function writeBuild(out: Uint8Array, build: string): void {
  if (build !== '' && !BUILD_RE.test(build)) throw new RangeError(`build id ${JSON.stringify(build)} is not sixteen hex digits`);
  for (let i = 0; i < BUILD_LEN; i++) out[BUILD_AT + i] = build === '' ? 0 : build.charCodeAt(i);
}

/** The build id in the header of SGT2 bytes: '' when none is stamped; null for bytes that are not SGT2, or a bad slot. */
export function sightBuildOf(data: SightData): string | null {
  const bytes = sightBytes(data);
  if (bytes.length < HEAD || magicOf(bytes) !== MAGIC) return null;
  const slot = bytes.subarray(BUILD_AT, HEAD);
  if (slot.every((b) => b === 0)) return '';
  const id = String.fromCharCode(...slot);
  return BUILD_RE.test(id) ? id : null;
}

/** A copy of SGT2 bytes with another build id in the header; the hash stays. Throws on bytes that are not SGT2. */
export function stampBuild(data: SightData, build: string): Uint8Array {
  const bytes = sightBytes(data);
  if (sightBuildOf(bytes) === null) throw new RangeError('not a sight file of this format');
  const out = bytes.slice();
  writeBuild(out, build);
  return out;
}

export function encodeSight(g: SightGeometry): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify({ origin: g.origin, frames: g.frames, parts: g.parts ?? [], ...(g.lamps?.length ? { lamps: g.lamps } : {}), ...(g.night ? { night: true } : {}) }));
  const { vertices, indices, solids } = g.mesh;
  const v = vertices.length / 3, t = indices.length / 3, s = solids.length - 1;
  const size = HEAD + vertices.length * 4 + indices.length * 4 + solids.length * 4 + json.length;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  [MAGIC, VERSION, v, t, s, json.length].forEach((n, i) => dv.setUint32(i * 4, n, true));
  writeBuild(out, g.build ?? '');
  let at = HEAD;
  for (const x of vertices) { dv.setFloat32(at, x, true); at += 4; }
  for (const x of indices) { dv.setUint32(at, x, true); at += 4; }
  for (const x of solids) { dv.setUint32(at, x, true); at += 4; }
  out.set(json, at);
  return out;
}

const finiteIn = (x: unknown, max: number): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= max;
const vec3 = (v: unknown, max: number): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((x) => finiteIn(x, max));

/** The geometry the bytes hold, in any form they come (`SightData`); throws a RangeError naming the first thing wrong. */
export function decodeSight(data: SightData): SightGeometry {
  const bytes = sightBytes(data);
  if (bytes.length < 4) throw new RangeError('sight file too short');
  if (magicOf(bytes) === MAGIC_V1) throw new RangeError('sight file of an older format (SGT1): it names no build; the GM page sends it again');
  if (bytes.length < HEAD) throw new RangeError('sight file too short');
  // a copy: the typed views below need an aligned buffer of their own
  const buf = new Uint8Array(bytes.length);
  buf.set(bytes);
  const dv = new DataView(buf.buffer);
  const head = Array.from({ length: 6 }, (_, i) => dv.getUint32(i * 4, true));
  const [magic, version, v, t, s, j] = head;
  if (magic !== MAGIC) throw new RangeError('not a sight file');
  if (version !== VERSION) throw new RangeError(`sight file version ${version}, expected ${VERSION}`);
  const build = sightBuildOf(buf);
  if (build === null) throw new RangeError('the build id in the header is not sixteen hex digits');
  const L = LIMITS.sight;
  if (v > L.vertices || t > L.tris || s > L.solids || j > L.metaBytes) throw new RangeError('sight file over the limits');
  const size = HEAD + v * 12 + t * 12 + (s + 1) * 4 + j;
  if (bytes.length !== size) throw new RangeError(`sight file length ${bytes.length}, its header says ${size}`);
  let at = HEAD;
  const vertices = new Float32Array(buf.buffer, at, v * 3).slice();
  at += v * 12;
  const indices = new Uint32Array(buf.buffer, at, t * 3).slice();
  at += t * 12;
  const solids = new Uint32Array(buf.buffer, at, s + 1).slice();
  at += (s + 1) * 4;
  for (const x of vertices) if (!finiteIn(x, LIMITS.world)) throw new RangeError('a vertex is not a world coordinate');
  for (const i of indices) if (i >= v) throw new RangeError('an index past the vertices');
  if (solids[0] !== 0 || solids[s] !== t) throw new RangeError('the solids do not cover the triangles');
  for (let i = 1; i <= s; i++) if (solids[i] < solids[i - 1]) throw new RangeError('the solids are out of order');
  let meta: unknown;
  try {
    meta = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(at, at + j)));
  } catch {
    throw new RangeError('the frames are not JSON');
  }
  const m = meta as { origin?: unknown; frames?: unknown; parts?: unknown; lamps?: unknown; night?: unknown } | null;
  if (typeof m !== 'object' || m === null || !vec3(m.origin, LIMITS.world) || !Array.isArray(m.frames) || m.frames.length > L.frames) {
    throw new RangeError('the frames are not a list with an origin');
  }
  const frames: SightFrame[] = m.frames.map((f: unknown, i: number) => {
    const x = f as Partial<SightFrame> | null;
    const ok = typeof x === 'object' && x !== null && isId(x.key) && vec3(x.origin, LIMITS.world) && vec3(x.min, LIMITS.world)
      && vec3(x.max, LIMITS.world) && x.min.every((a, k) => a <= x.max![k]) && (x.prop === undefined || x.prop === true);
    if (!ok) throw new RangeError(`frame ${i} is not a key with a pivot and a box`);
    const out: SightFrame = { key: x.key!, origin: [...x.origin!] as Vec3, min: [...x.min!] as Vec3, max: [...x.max!] as Vec3 };
    if (x.mech !== undefined) {
      const issues: Issue[] = [];
      const m = readMech(x.mech, `/frames/${i}/mech`, issues, {});
      if (m === undefined || issues.some((e) => e.level === 'error')) throw new RangeError(`frame ${i}: its states are not states`);
      out.mech = m;
    }
    if (x.prop === true) out.prop = true;
    if (x.support !== undefined) {
      const s = x.support as { min?: unknown; max?: unknown } | null;
      if (typeof s !== 'object' || s === null || !vec3(s.min, LIMITS.world) || !vec3(s.max, LIMITS.world) || !s.min.every((a, k) => a <= (s.max as Vec3)[k])) {
        throw new RangeError(`frame ${i}: its support is not a box`);
      }
      out.support = { min: [...s.min] as Vec3, max: [...s.max] as Vec3 };
    }
    return out;
  });
  const rawParts = m.parts ?? [];
  if (!Array.isArray(rawParts) || rawParts.length > L.parts) throw new RangeError(`the map parts are not a list of at most ${L.parts}`);
  const parts: SightMapPart[] = rawParts.map((p: unknown, i: number) => {
    const x = p as Partial<SightMapPart> | null;
    const ok = typeof x === 'object' && x !== null && isId(x.id) && vec3(x.min, LIMITS.world) && vec3(x.max, LIMITS.world)
      && x.min.every((a, k) => a <= x.max![k]);
    if (!ok) throw new RangeError(`map part ${i} is not an id with a box`);
    return { id: x.id!, min: [...x.min!] as Vec3, max: [...x.max!] as Vec3 };
  });
  const rawLamps = m.lamps ?? [];
  if (!Array.isArray(rawLamps) || rawLamps.length > L.lamps) throw new RangeError(`the lamps are not a list of at most ${L.lamps}`);
  const lamps: SightLamp[] = rawLamps.map((l: unknown, i: number) => {
    const x = l as Partial<SightLamp> | null;
    const ok = typeof x === 'object' && x !== null && vec3(x.at, LIMITS.world) && finiteIn(x.r, LIMITS.world) && x.r > 0 && (x.key === undefined || isId(x.key));
    if (!ok) throw new RangeError(`lamp ${i} is not a point with a distance`);
    return { at: [...x.at!] as Vec3, r: x.r!, ...(x.key === undefined ? {} : { key: x.key }) };
  });
  return {
    mesh: { vertices, indices, solids }, origin: [...m.origin] as Vec3, frames, parts, build,
    ...(lamps.length > 0 ? { lamps } : {}), ...(m.night === true ? { night: true as const } : {}),
  };
}

/**
 * Sixteen hex digits of two 32-bit lanes over the bytes, leaving out the build id of an SGT2 header: the name of a
 * geometry, not a guard against forgery.
 */
export function sightHash(bytes: Uint8Array): string {
  const steps = sightHashSteps(bytes);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** sightHash in steps of a mebibyte (engine/core/steps.ts runs them in slices of time). */
export function* sightHashSteps(bytes: Uint8Array): Generator<void, string, void> {
  const skip = bytes.length >= HEAD && magicOf(bytes) === MAGIC;
  const from = skip ? BUILD_AT : bytes.length, to = skip ? HEAD : bytes.length;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9 ^ (bytes.length - (to - from));
  for (let i = 0; i < bytes.length; i++) {
    if ((i & 0xfffff) === 0xfffff) yield;
    if (i === from) {
      i = to - 1;
      continue;
    }
    const b = bytes[i];
    h1 = Math.imul(h1 ^ b, 0x01000193);
    h2 = Math.imul(h2 ^ b, 0x5bd1e995);
    h2 ^= h2 >>> 13;
  }
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x85ebca6b);
  h1 ^= h1 >>> 13;
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}
