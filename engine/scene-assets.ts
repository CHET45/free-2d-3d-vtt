// The GLB files a scene names in `assets`: read before its build, so `b.asset(id)` hands their models over at once. The
// page reads them by address (`loadAssets`), tools/scene-node.mjs from the disk and without their pictures.

import * as THREE from 'three';
import { bytesProblem, describeGlb, GLB_LEVEL, glbProblem } from '../shared/glb.ts';
import type { GlbFacts } from '../shared/glb.ts';
import { afterColon, t } from '../shared/i18n.ts';
import type { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { cleanMaterials, disposeScene, parseGlb, planTextures, recount, removeLightsAndCameras, takeDraco, takeLoaders } from './core/glb.ts';
import type { Loaders } from './core/glb.ts';
import { runSliced } from './core/steps.ts';
import { Broken, download, insist, Missing, TooBig } from './loading/download.ts';
import { trackLoad } from './loading/track.ts';
import { textureDetailSteps } from './settings/textures.ts';

/** The file itself is no model for a page: the same page opened again would say the same. */
export class Refusal extends Error {}

/** The models by the names the scene gave them. */
export type SceneAssets = ReadonlyMap<string, THREE.Object3D>;

/** What of a file `b.asset` hands over: nodes by their names in the editor it was made in, each with all it holds. */
export interface AssetPick {
  /** These nodes alone, where they stand in the file. */
  only?: string | readonly string[];
  /** Everything but these. */
  without?: string | readonly string[];
}

export interface AssetLoading {
  /** A weak device gets smaller textures. */
  weak?: boolean;
  /** Reads a file; by default over the network, asking again when the connection breaks. */
  read?(url: string): Promise<ArrayBuffer>;
  /** false: textures stay blank. */
  pictures?: boolean;
  /**
   * The graphics settings draw the scene's textures at half their size (engine/settings/textures.ts): done here, in
   * slices of time while the loading screen is up, instead of in the scene's first frame, which then finds it done.
   */
  half?: boolean;
}
/** The longer side of a texture and the GPU bytes of one file's textures together. */
export const TEXTURES = { side: 2048, budget: 256 * 1024 * 1024 };
export const TEXTURES_WEAK = { side: 1024, budget: 64 * 1024 * 1024 };

/** A file's bytes on the loading screen: this many steps. */
const BYTE_STEPS = 20;

/** The file over the network, asking again while the connection fails (engine/loading/download.ts). */
async function fetchFile(url: string): Promise<ArrayBuffer> {
  // each twentieth of the declared bytes is a step of the loading screen; a try again goes on from the steps ended, and
  // a body a proxy compressed (more bytes than declared) ends them all early, never more
  let step = null as ReturnType<typeof steps> | null; // set in a callback, which the narrowing does not see
  let ended = 0;
  const onBytes = (got: number, of: number) => {
    if (!(of > 0)) return;
    step ??= steps(BYTE_STEPS);
    for (const to = Math.min(BYTE_STEPS, Math.floor((got / of) * BYTE_STEPS)); ended < to; ended++) step();
  };
  try {
    return await (await insist(() => download(url, { onBytes, maxBytes: GLB_LEVEL.bytes }))).arrayBuffer();
  } catch (err) {
    if (err instanceof TooBig) throw new Refusal(bytesProblem(err.bytes, GLB_LEVEL));
    if (err instanceof Missing) throw new Error(t('файл не найден на сервере'));
    throw new Error(t('нет связи с сервером'));
  } finally {
    step?.end();
  }
}

/** A mesh on bones as a plain one, in the pose it was saved in: a scene is still, and a merged mesh has no bones. */
function freeze(mesh: THREE.SkinnedMesh): void {
  const from = mesh.geometry.attributes.position;
  const position = new Float32Array(from.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < from.count; i++) mesh.getVertexPosition(i, v).toArray(position, i * 3);
  const geometry = mesh.geometry.clone();
  geometry.morphAttributes = {};
  for (const name of ['skinIndex', 'skinWeight']) geometry.deleteAttribute(name);
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  const plain = new THREE.Mesh(geometry, mesh.material);
  plain.name = mesh.name;
  plain.userData = mesh.userData;
  plain.position.copy(mesh.position);
  plain.quaternion.copy(mesh.quaternion);
  plain.scale.copy(mesh.scale);
  const parent = mesh.parent!;
  for (const child of [...mesh.children]) plain.add(child);
  parent.remove(mesh);
  parent.add(plain);
  mesh.geometry.dispose();
}

async function load(url: string, o: AssetLoading): Promise<THREE.Object3D> {
  const buffer = await (o.read ? o.read(url) : fetchFile(url));
  const facts = describeGlb(new Uint8Array(buffer));
  const problem = glbProblem(facts, GLB_LEVEL);
  if (problem !== null) throw new Refusal(problem);
  if (facts.needsDraco && typeof Worker === 'undefined') throw new Error('Draco is unpacked only in a browser: save the file without it');
  const [kit, decoder] = await insist(() => Promise.all([takeLoaders(), facts.needsDraco ? takeDraco() : null]).catch(() => {
    throw new Broken();
  })).catch(() => {
    throw new Error(t('нет связи с сервером'));
  });
  // each picture unpacked, and each made half as large, is a step of the loading screen
  const step = o.pictures === false ? null : steps(facts.images * (o.half ? 2 : 1));
  try {
    const scene = await open(buffer, facts, kit, decoder, o, step);
    if (o.half && step) await runSliced(counted(textureDetailSteps(scene, { scale: 0.5, anisotropy: 1, half: true }), step));
    return scene;
  } finally {
    step?.end();
  }
}

/** The file parsed, its pictures in the size this page draws them, its meshes still and ready to be merged. */
async function open(buffer: ArrayBuffer, facts: GlbFacts, kit: Loaders, decoder: DRACOLoader | null, o: AssetLoading, step: (() => void) | null): Promise<THREE.Object3D> {
  let scene: THREE.Group;
  try {
    ({ scene } = await parseGlb(buffer, kit, decoder, { pictures: step !== null && { sizes: picturePlan(facts, o.weak ? TEXTURES_WEAK : TEXTURES), done: step } }));
  } catch {
    throw new Refusal(t('Файл модели повреждён'));
  }
  // what a decoder unpacked is counted only now
  const drawn = glbProblem({ ...facts, ...recount(scene) }, GLB_LEVEL);
  if (drawn !== null) {
    disposeScene(scene);
    throw new Refusal(drawn);
  }
  removeLightsAndCameras(scene);
  cleanMaterials(scene);
  const skinned: THREE.SkinnedMesh[] = [];
  scene.traverse((x) => {
    if (x instanceof THREE.SkinnedMesh) skinned.push(x);
  });
  scene.updateMatrixWorld(true);
  skinned.forEach(freeze);
  scene.traverse((x) => {
    if (!(x instanceof THREE.Mesh)) return;
    x.castShadow = ![x.material].flat().some((m: THREE.Material) => m.transparent);
    x.receiveShadow = true;
  });
  return scene;
}

/** The size of each picture on this page; null: as it is. All of them together keep to the budget of one file. */
function picturePlan(facts: GlbFacts, { side, budget }: { side: number; budget: number }): Array<[number, number] | null> {
  const known = facts.sizes.filter((s) => s !== null);
  const plan = planTextures(known, side, budget);
  let at = 0;
  return facts.sizes.map((s) => (s === null ? null : plan[at++]));
}

/** `n` steps on the loading screen (engine/loading/track.ts): each call ends one; `end` the rest. */
function steps(n: number): (() => void) & { end(): void } {
  const ends: Array<() => void> = [];
  for (let i = 0; i < n; i++) void trackLoad(new Promise<void>((done) => ends.push(done)));
  return Object.assign(() => ends.shift()?.(), { end: () => ends.splice(0).forEach((done) => done()) });
}

/** The same steps, each one counted. */
function* counted<T>(of: Generator<void, T, void>, step: () => void): Generator<void, T, void> {
  for (;;) {
    const r = of.next();
    if (r.done) return r.value;
    step();
    yield;
  }
}

/** Every file of `assets`; rejects with the first that failed, its name in the message. */
export async function loadAssets(files: Readonly<Record<string, string>>, o: AssetLoading = {}): Promise<SceneAssets> {
  const results = await Promise.allSettled(Object.entries(files).map(async ([id, url]) => {
    try {
      return [id, await load(url, o)] as const;
    } catch (err) {
      throw new (err instanceof Refusal ? Refusal : Error)(t`Модель сцены «${id}»: ${afterColon(err instanceof Error ? err.message : String(err))}`);
    }
  }));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) {
    for (const r of results) if (r.status === 'fulfilled') disposeScene(r.value[1]);
    throw failed.reason;
  }
  return new Map(results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])));
}

/** The name in the editor: the loader keeps it aside when it had to change it. */
const nameOf = (o: THREE.Object3D): string => (typeof o.userData.name === 'string' ? o.userData.name : o.name);

/** The outermost nodes of these names; throws for a name the file does not have. */
function nodes(id: string, root: THREE.Object3D, names: string | readonly string[]): THREE.Object3D[] {
  const wanted = new Set([names].flat());
  const missing = new Set(wanted);
  const out: THREE.Object3D[] = [];
  const all: string[] = [];
  const visit = (o: THREE.Object3D, inside: boolean): void => {
    const name = nameOf(o);
    if (name) all.push(name);
    const hit = wanted.has(name);
    if (hit) missing.delete(name);
    if (hit && !inside) out.push(o);
    for (const child of o.children) visit(child, inside || hit);
  };
  for (const child of root.children) visit(child, false);
  if (missing.size > 0) {
    const there = [...new Set(all)];
    throw new Error(`Asset "${id}" has no node "${[...missing].join('", "')}". Nodes: ${there.slice(0, 30).join(', ')}${there.length > 30 ? ', …' : ''}`);
  }
  return out;
}

/** A copy of a loaded model, or of a part of it; geometry and materials stay shared. */
export function pickAsset(id: string, root: THREE.Object3D, pick: AssetPick = {}): THREE.Group {
  const out = new THREE.Group();
  out.name = id;
  if (pick.only === undefined) {
    const whole = root.clone(true);
    if (pick.without !== undefined) for (const node of nodes(id, whole, pick.without)) node.removeFromParent();
    return out.add(whole);
  }
  if (pick.without !== undefined) throw new Error(`Asset "${id}": give only or without, not both`);
  root.updateMatrixWorld(true);
  for (const node of nodes(id, root, pick.only)) {
    // the transform of what held it, kept whole: a turned and stretched parent does not come apart into a place, a turn and a scale
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
    if (node.parent !== null) holder.matrix.copy(node.parent.matrixWorld);
    out.add(holder.add(node.clone(true)));
  }
  return out;
}
