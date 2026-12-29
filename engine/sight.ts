// The sight geometry of a built scene: the world triangles of everything that blocks sight (kit parts added with
// `Kit.sight` on, meshes under `b.sight`), made into closed solids, with the frames of the scene's things, as the bytes
// the server keeps. The GM page runs it right after the build, before the table lifts or hides any piece; so does
// `node tools/sight.mjs` in Node. The same scene code gives the same bytes and the same hash, whatever build id the
// caller stamps on them (the GM page its own, the tool the id of the sources). The map parts are the world boxes of the
// scene's `part-<id>` groups (userData `{ part, level }`, as a large scene merges its static per zone), one per id. The
// lamps are what the scene declares (`b.lamp`).

import * as THREE from 'three';
import { grouped } from '../shared/glb.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Vec3 } from '../shared/model.ts';
import { encodeSight, sightHashSteps } from '../shared/sight/file.ts';
import type { SightFrame, SightGeometry, SightLamp } from '../shared/sight/file.ts';
import { buildSolidsSteps } from '../shared/sight/solids.ts';
import type { SightMesh, SolidsReport } from '../shared/sight/solids.ts';
import { fitSolids } from '../shared/sight/fit.ts';
import type { FitReport } from '../shared/sight/fit.ts';
import { drain } from './core/steps.ts';
import { batchParts, partOrder, type BatchPart } from './core/kit.ts';
import { mapParts } from './parts.ts';
import { SIGHT, type BuiltScene } from './scene.ts';
import { CELLS_KEY } from './scenery-cells.ts';
import type { ScenePieces } from './scene-pieces.ts';
import { t } from '../shared/i18n.ts';

export interface SceneSight {
  geometry: SightGeometry;
  bytes: Uint8Array;
  hash: string;
  report: SolidsReport;
  /** The small pieces left out to keep the budget (`fitSolids`). */
  fit: FitReport;
  /** Triangles within so many metres of one surface were merged to keep the limits (`MERGES`); 0: every one is as drawn. */
  merged: number;
  /** What the meshes with the most triangles in the geometry are called, the heaviest first, when it is over the limits all the same. */
  heavy: string[];
  /** Things with states or `sight: true` that got no frame (`unframedThings`): the GM is warned. */
  unframed: string[];
}

/** The triangles of one part that blocks sight, world metres, nine numbers each; `tag` of its kit call, or null; `name` of its mesh. */
export interface SightPart { tag: string | null; name: string; tris: Float64Array }

const v = new THREE.Vector3();

/** Nine numbers per triangle: vertices first..first + count of a non-indexed position attribute, or an indexed one's, in world metres. */
function worldTriangles(g: THREE.BufferGeometry, m: THREE.Matrix4, first = 0, count?: number): Float64Array {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const index = g.index;
  const n = count ?? (index ? index.count : pos.count);
  const out = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const at = index ? index.getX(first + i) : first + i;
    v.fromBufferAttribute(pos, at).applyMatrix4(m);
    out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
  }
  return out;
}

/**
 * The parts of the meshes under the scenery's cells (engine/scenery-cells.ts), in the order the one merged batch would
 * have had them: by material in the order each was first used, then in call order. So a page that draws the scenery in
 * cells and a tool that keeps it whole give the same sight bytes.
 */
function cellParts(group: THREE.Object3D): Array<{ mesh: THREE.Mesh; part: BatchPart }> {
  const out: Array<{ mesh: THREE.Mesh; part: BatchPart }> = [];
  group.traverse((o) => {
    const parts = batchParts(o);
    if (parts) for (const part of parts) out.push({ mesh: o as THREE.Mesh, part });
  });
  const first = new Map<THREE.Material, number>();
  for (const { mesh, part } of out) {
    const m = mesh.material as THREE.Material;
    first.set(m, Math.min(first.get(m) ?? Infinity, partOrder(part)));
  }
  const rank = (e: { mesh: THREE.Mesh }) => first.get(e.mesh.material as THREE.Material) ?? 0;
  return out.sort((a, b) => rank(a) - rank(b) || partOrder(a.part) - partOrder(b.part));
}

/**
 * The triangles of every part that blocks sight, one array per part, in the order of the scene graph (the scenery's
 * cells in the order of their one batch, `cellParts`). The parts of `b.object` things never count (their states are the
 * dynamic occluders); neither do the picking proxies.
 */
export function sightParts(root: THREE.Object3D, built: BuiltScene): SightPart[] {
  root.updateMatrixWorld(true);
  // a stand-in build without the registry (a test's page) has no things
  const things = new Set([...(built.pieces ?? [])].filter(([, e]) => e.kind === 'thing').map(([k]) => k));
  const out: SightPart[] = [];
  const m = new THREE.Matrix4();
  const visit = (o: THREE.Object3D, whole: boolean): void => {
    if (o === built.picking) return;
    const all = whole || o.userData[SIGHT] === true;
    if (o.userData[CELLS_KEY] === true) {
      for (const { mesh, part: p } of cellParts(o)) {
        if (!(all || p.sight) || (p.tag !== null && things.has(p.tag))) continue;
        out.push({ tag: p.tag, name: p.name, tris: worldTriangles(mesh.geometry, mesh.matrixWorld, p.faceStart * 3, p.faceCount * 3) });
      }
      return;
    }
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry?.attributes.position) {
      const parts = batchParts(mesh);
      if (parts) {
        for (const p of parts) {
          if (!(all || p.sight) || (p.tag !== null && things.has(p.tag))) continue;
          out.push({ tag: p.tag, name: p.name, tris: worldTriangles(mesh.geometry, mesh.matrixWorld, p.faceStart * 3, p.faceCount * 3) });
        }
      } else if (all) {
        const inst = o as THREE.InstancedMesh;
        if (inst.isInstancedMesh) {
          const im = new THREE.Matrix4();
          for (let i = 0; i < inst.count; i++) {
            inst.getMatrixAt(i, im);
            out.push({ tag: null, name: o.name, tris: worldTriangles(mesh.geometry, m.multiplyMatrices(mesh.matrixWorld, im)) });
          }
        } else {
          out.push({ tag: null, name: o.name, tris: worldTriangles(mesh.geometry, mesh.matrixWorld) });
        }
      }
    }
    for (const c of o.children) visit(c, all);
  };
  visit(root, false);
  return out;
}

const mm = (n: number) => Math.round(n * 1000) / 1000 + 0;

/** The frames of the things of the scene file: pivot and own-frame box as built (millimetres), their states and their `sight` mark. */
export function sightFrames(pieces: ScenePieces, built: BuiltScene): SightFrame[] {
  const out: SightFrame[] = [];
  for (const p of pieces?.list() ?? []) {
    if (p.kind !== 'thing' || p.box.isEmpty()) continue;
    const o = p.pivot;
    const f: SightFrame = {
      key: p.key,
      origin: [mm(o.x), mm(o.y), mm(o.z)],
      min: [mm(p.box.min.x - o.x), mm(p.box.min.y - o.y), mm(p.box.min.z - o.z)],
      max: [mm(p.box.max.x - o.x), mm(p.box.max.y - o.y), mm(p.box.max.z - o.z)],
    };
    if (p.def?.mech !== undefined) f.mech = p.def.mech;
    if (p.def?.support !== undefined) f.support = { min: [...p.def.support.min], max: [...p.def.support.max] };
    if (built.pieces?.get(p.key)?.def?.sight === true) f.prop = true;
    out.push(f);
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * The frames of the things alone as SGT2 bytes with an empty mesh (server/sight.ts `putFrames`): carrying and the
 * mechanisms work from them when the sight geometry is over the limits or not made.
 */
export function framesBytes(built: BuiltScene, pieces: ScenePieces, build = ''): Uint8Array {
  const origin: Vec3 = built.origin ? [mm(built.origin.x), mm(built.origin.y), mm(built.origin.z)] : [0, 0, 0];
  const mesh = { vertices: new Float32Array(0), indices: new Uint32Array(0), solids: Uint32Array.of(0) };
  return encodeSight({ mesh, origin, frames: sightFrames(pieces, built), parts: [], build });
}

/**
 * The things that declare states (`door:`, `lever:`, `states:`) or `sight: true` but have an empty box as built (made
 * of plain meshes, not kit calls): they get no frame, so the fog never hides behind them. Sorted keys.
 */
export function unframedThings(pieces: ScenePieces, built: BuiltScene): string[] {
  const out: string[] = [];
  for (const p of pieces?.list() ?? []) {
    if (p.kind !== 'thing' || !p.box.isEmpty()) continue;
    if (p.def?.mech !== undefined || built.pieces?.get(p.key)?.def?.sight === true) out.push(p.key);
  }
  return out.sort();
}

/**
 * How far from one surface triangles may lie to be merged into fewer, metres, when the geometry as drawn is over the
 * limits: first a flat wall laid of many, then a rough one as well. No edge of a wall moves by more than the first, and
 * what is left is as much thicker as it had to give way, so nobody sees through it what he did not see before.
 */
const MERGES: readonly number[] = [0.001, 0.03];
/** From so many triangles as drawn the first try is left out: what is flat goes with the second one too. */
const MANY = 400_000;
/** Names said of what is too heavy, and the least share of the whole worth a name. */
const HEAVY = 3, HEAVY_SHARE = 0.1;

/** What of the mesh is over the limits of the server, and its limit; null: it fits. */
function overLimit(m: SightMesh): { of: 'tris' | 'vertices' | 'solids'; n: number; most: number } | null {
  const n = { tris: m.indices.length / 3, vertices: m.vertices.length / 3, solids: m.solids.length - 1 };
  const of = (['tris', 'vertices', 'solids'] as const).find((k) => n[k] > LIMITS.sight[k]);
  return of === undefined ? null : { of, n: n[of], most: LIMITS.sight[of] };
}

/** The solids of the parts, as drawn if they fit the limits, else with triangles merged; and what is heavy when nothing helps. */
function* solidsSteps(parts: readonly SightPart[]): Generator<void, Pick<SceneSight, 'report' | 'fit' | 'merged' | 'heavy'> & { mesh: SightMesh }, void> {
  const tris = parts.map((p) => p.tris);
  const many = tris.reduce((n, t) => n + t.length / 9, 0) > MANY;
  for (const merge of [0, ...MERGES.slice(many ? 1 : 0)]) {
    const all = yield* buildSolidsSteps(tris, merge > 0 ? { merge } : {});
    yield;
    const { mesh, fit } = fitSolids(all.mesh, all.sizes);
    const last = merge === MERGES[MERGES.length - 1];
    if (!last && overLimit(mesh) !== null) continue;
    const heavy = overLimit(mesh) === null ? [] : heaviest(all.mesh, all.of, parts);
    return { mesh, fit, report: all.report, merged: merge, heavy };
  }
  throw new Error('unreachable');
}

/** The names of the parts that make most of the triangles. */
function heaviest(m: SightMesh, of: Uint32Array, parts: readonly SightPart[]): string[] {
  const n = new Map<string, number>();
  of.forEach((part, i) => {
    const { name } = parts[part];
    if (name) n.set(name, (n.get(name) ?? 0) + m.solids[i + 1] - m.solids[i]);
  });
  return [...n].filter(([, t]) => t >= m.indices.length / 3 * HEAVY_SHARE).sort((a, b) => b[1] - a[1]).slice(0, HEAVY).map(([name]) => name);
}

/**
 * Everything the server needs of the sight of this build: the geometry, its bytes and their hash; and what to warn
 * of. `build`: the id stamped on the bytes (sixteen hex digits, or empty); the hash does not depend on it.
 */
export function sceneSight(root: THREE.Object3D, built: BuiltScene, pieces: ScenePieces, build = ''): SceneSight {
  return drain(sceneSightSteps(root, built, pieces, build));
}

/**
 * sceneSight in steps (engine/core/steps.ts). The first step takes all it reads of the scene, so the rest may run later,
 * after the table has lifted or hidden a piece, and still make the geometry of the scene as built.
 */
export function* sceneSightSteps(root: THREE.Object3D, built: BuiltScene, pieces: ScenePieces, build = ''): Generator<void, SceneSight, void> {
  const blocking = sightParts(root, built);
  const origin: Vec3 = built.origin ? [mm(built.origin.x), mm(built.origin.y), mm(built.origin.z)] : [0, 0, 0];
  const frames = sightFrames(pieces, built);
  const parts = mapParts(root);
  // a stand-in build of a test's page may lack both
  const lamps = (built.lamps ?? []).map(({ at, r, key }): SightLamp => ({ at: [mm(at.x), mm(at.y), mm(at.z)], r: mm(r), ...(key === null ? {} : { key }) }));
  const unframed = unframedThings(pieces, built);
  yield;
  const { mesh, ...made } = yield* solidsSteps(blocking);
  const geometry: SightGeometry = { mesh, origin, frames, parts, build };
  if (lamps.length > 0) geometry.lamps = lamps;
  if (built.night === true) geometry.night = true;
  yield;
  const bytes = encodeSight(geometry);
  yield;
  const hash = yield* sightHashSteps(bytes);
  return { geometry, bytes, hash, ...made, unframed };
}

/**
 * Why a build's geometry cannot serve the fog (the page and the tool then make the server hold none); null when it can.
 * `called`: what the GM knows a mesh as; the pages know the parts of a level by numbers (shared/level-file.ts).
 */
export function sightProblem(s: SceneSight, called: (mesh: string) => string = (x) => x): { why: 'empty' | 'over'; text: string } | null {
  const L = LIMITS.sight;
  const m = s.geometry.mesh;
  const tris = m.indices.length / 3;
  if (tris === 0) {
    return { why: 'empty', text: t('В сцене ничего не закрывает обзор (все наборы помечены sighted(…, false))') };
  }
  const over = overLimit(m);
  if (over !== null) {
    const names = [...new Set(s.heavy.map(called).filter((x) => x.trim() !== ''))].join(', ');
    const [n, limit] = [grouped(over.n), grouped(over.most)];
    // not what the file has: things, glass and small pieces are out of it, and flat walls are merged
    const most = over.of === 'tris' ? t`в расчёт обзора вошло ${n} треугольников, можно ${limit}`
      : over.of === 'vertices' ? t`в расчёт обзора вошло ${n} вершин, можно ${limit}` : t`в расчёт обзора вошло ${n} отдельных тел, можно ${limit}`;
    return { why: 'over', text: names === '' ? t`Сцена слишком подробная (${most}; упростите самые густые сетки в редакторе моделей)` : t`Сцена слишком подробная (${most}; тяжелее всего: ${names}; упростите это в редакторе моделей)` };
  }
  if (s.bytes.length > L.bytes || s.geometry.frames.length > L.frames || (s.geometry.parts?.length ?? 0) > L.parts || (s.geometry.lamps?.length ?? 0) > L.lamps) {
    return { why: 'over', text: t`Сцена слишком подробная (${grouped(tris)} треугольников, ${grouped(s.bytes.length)} байт)` };
  }
  return null;
}
