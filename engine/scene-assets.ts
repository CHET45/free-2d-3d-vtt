// The GLB files a scene names in `assets`: read before its build, so `b.asset(id)` hands their models over at once. The
// page reads them by address (`loadAssets`), tools/scene-node.mjs from the disk and without their pictures.

import * as THREE from 'three';
import { describeGlb, glbProblem } from '../shared/glb.ts';
import { t } from '../shared/i18n.ts';
import { cleanMaterials, disposeScene, fitTextures, parseGlb, removeLightsAndCameras, takeDraco, takeLoaders } from './core/glb.ts';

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
}

/** A download that brings nothing for this long has broken off. */
const STALL_MS = 30_000;
const TRIES = 3;
const RETRY_MS = 1500;
/** The file is the author's own: nothing caps its size, only what the format or the loader cannot do is refused. */
const NO_CAPS = { bytes: Infinity, triangles: Infinity, draws: Infinity };
/** The longer side of a texture and the GPU bytes of one file's textures together. */
const TEXTURES = { side: 2048, budget: 256 * 1024 * 1024 };
const TEXTURES_WEAK = { side: 1024, budget: 64 * 1024 * 1024 };

/** The connection failed: another try may do. */
class Broken extends Error {}

async function download(url: string): Promise<ArrayBuffer> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), STALL_MS);
  };
  alive();
  try {
    const res = await fetch(url, { signal: abort.signal });
    if (res.status >= 500) throw new Broken();
    if (!res.ok || res.body === null) throw new Error(t('файл не найден на сервере'));
    const pieces: BlobPart[] = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value as BlobPart);
      alive();
    }
    return await new Blob(pieces).arrayBuffer();
  } catch (err) {
    // fetch and the reader throw a TypeError for a lost connection and an AbortError for ours
    throw err instanceof TypeError || abort.signal.aborted ? new Broken() : err;
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `get`, again after a pause while the connection fails. */
async function insist<T>(get: () => Promise<T>): Promise<T> {
  for (let left = TRIES; ; ) {
    try {
      return await get();
    } catch (err) {
      if (!(err instanceof Broken)) throw err;
      if (--left === 0) throw new Error(t('нет связи с сервером'));
      await new Promise((done) => setTimeout(done, RETRY_MS));
    }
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
  const buffer = await (o.read ? o.read(url) : insist(() => download(url)));
  const facts = describeGlb(new Uint8Array(buffer));
  const problem = glbProblem(facts, NO_CAPS);
  if (problem !== null) throw new Error(problem);
  if (facts.needsDraco && typeof Worker === 'undefined') throw new Error('Draco is unpacked only in a browser: save the file without it');
  const [kit, decoder] = await insist(() => Promise.all([takeLoaders(), facts.needsDraco ? takeDraco() : null]).catch(() => {
    throw new Broken();
  }));
  let scene: THREE.Group;
  try {
    ({ scene } = await parseGlb(buffer, kit, decoder, { pictures: o.pictures }));
  } catch {
    throw new Error(t('Файл модели повреждён'));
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
  if (o.pictures !== false) fitTextures(scene, o.weak ? TEXTURES_WEAK : TEXTURES);
  return scene;
}

/** Every file of `assets`; rejects with the first that failed, its name in the message. */
export async function loadAssets(files: Readonly<Record<string, string>>, o: AssetLoading = {}): Promise<SceneAssets> {
  const results = await Promise.allSettled(Object.entries(files).map(async ([id, url]) => {
    try {
      return [id, await load(url, o)] as const;
    } catch (err) {
      throw new Error(t`Модель сцены «${id}»: ${err instanceof Error ? err.message : String(err)}`);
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
