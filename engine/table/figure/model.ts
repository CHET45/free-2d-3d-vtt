// GLB models as figurines: one parsed and normalised template per asset, cloned for every token that shows it.

import * as THREE from 'three';
import type { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HUMAN_HEIGHT } from '../../../shared/figure.ts';
import type { ModelYaw } from '../../../shared/figure.ts';
import { describeGlb, GLB_RENDER, GLB_TEXTURES, glbProblem } from '../../../shared/glb.ts';
import type { GlbFacts } from '../../../shared/glb.ts';
import type { AssetId } from '../../../shared/model.ts';
import type { LoadError } from './images.ts';
import { applySkin } from './material.ts';
import { layToRest } from './rest.ts';
import type { FigurineVisual, VisualEnv, VisualMetrics, VisualStats } from './types.ts';
import { trackLoad } from '../../loading/track.ts';
import { t } from '../../../shared/i18n.ts';

/** A point or a size in metres. */
type P3 = readonly [x: number, y: number, z: number];

export interface ModelTemplate {
  readonly id: AssetId;
  readonly facts: GlbFacts;
  /** Counted on the parsed scene. */
  readonly stats: VisualStats;
  /** At scale 1. */
  readonly metrics: VisualMetrics;
  /** Width (x), height (y) and depth (z) of the fitted model at scale 1, before a figure's yaw: centred in x and z, standing on 0. */
  readonly size: P3;
  readonly skinned: boolean;
}

const NO_LINK = t('Модель не загрузилась: нет связи');
const NO_FILE = t('Модель не найдена на сервере');
const BROKEN = t('Файл модели повреждён');
const EMPTY = t('В модели нет геометрии');

const TIMEOUT_MS = 20_000;
/** Answers that say "not now" rather than anything about the file: a busy server, a proxy that ran out of time. */
const ASK_AGAIN = [408, 429];
const KEEP_MS = 30_000;
/** Refusals of files kept at hand; each is a short text, the cap only stops a long session from collecting them. */
const REFUSALS_KEPT = 64;
/** A model wider than this, in either direction on the floor, is fitted by its width instead of its height. */
const WIDEST = 1.6 * HUMAN_HEIGHT;
const RADIUS_MIN = 0.3;
const RADIUS_MAX = WIDEST / 2;
/** GPU bytes of a texel: four channels and a third more for the mip chain. */
const TEXEL_BYTES = 4 * 1.33;
/** Clips whose first frame is a rest pose. */
const REST_POSE = /idle|stand|pose|breath/i;
/** Side limit of textures on a weak device or with quality off. */
const LOW_SIDE = 512;

function loadError(message: string, retry: boolean): LoadError {
  return Object.assign(new Error(message), { retry });
}

function isLoadError(err: unknown): err is LoadError {
  return err instanceof Error && typeof (err as Partial<LoadError>).retry === 'boolean';
}

/**
 * Pure. Scale and offset that put the bottom centre of the box at the origin with the height HUMAN_HEIGHT,
 * or with the width 1.6 x HUMAN_HEIGHT when the box is wider than that. null for an empty or non-finite box.
 */
export function fitTransform(min: P3, max: P3): { scale: number; offset: [number, number, number] } | null {
  if (![...min, ...max].every(Number.isFinite)) return null;
  const w = max[0] - min[0];
  const h = max[1] - min[1];
  const d = max[2] - min[2];
  if (w < 0 || h < 0 || d < 0) return null;
  const wide = Math.max(w, d);
  // a flat model has no height to fit and a thin pole no width: each rule alone then decides
  const scale = Math.min(h > 0 ? HUMAN_HEIGHT / h : Infinity, wide > 0 ? WIDEST / wide : Infinity);
  if (!Number.isFinite(scale)) return null;
  return { scale, offset: [-((min[0] + max[0]) / 2) * scale, -min[1] * scale, -((min[2] + max[2]) / 2) * scale] };
}

/**
 * Pure. Sizes of a model's textures in the order given: each longer side brought down to `side`, then, largest
 * first, halved until the GPU bytes (w x h x 4 x 1.33 each) fit `budget`.
 */
export function planTextures(sizes: ReadonlyArray<readonly [number, number]>, side: number, budget: number): Array<[number, number]> {
  const plan = sizes.map(([w, h]): [number, number] => {
    const k = Math.min(1, side / Math.max(w, h));
    return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  });
  let total = plan.reduce((sum, [w, h]) => sum + w * h * TEXEL_BYTES, 0);
  while (total > budget) {
    let largest = -1;
    for (let i = 0; i < plan.length; i++) {
      const area = plan[i][0] * plan[i][1];
      if (area > 1 && (largest < 0 || area > plan[largest][0] * plan[largest][1])) largest = i;
    }
    if (largest < 0) break;
    const [w, h] = plan[largest];
    const next: [number, number] = [Math.ceil(w / 2), Math.ceil(h / 2)];
    total -= (w * h - next[0] * next[1]) * TEXEL_BYTES;
    plan[largest] = next;
  }
  return plan;
}

/** The size refusal of the GLB check for a file whose length is known before its body is read. */
function sizeProblem(bytes: number): string {
  // one wording per cap: the check words it, given a file that passes everything but its size
  const facts: GlbFacts = { ...describeGlb(new Uint8Array(0)), readable: true, triangles: 1, bytes };
  return glbProblem(facts, GLB_RENDER) ?? BROKEN;
}

async function download(url: string): Promise<ArrayBuffer> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: abort.signal });
    if (res.status >= 500 || ASK_AGAIN.includes(res.status)) throw loadError(NO_LINK, true);
    // an id is a hash of the content: an answer about the file itself will not change
    if (!res.ok) throw loadError(NO_FILE, false);
    const declared = Number(res.headers.get('content-length'));
    if (declared > GLB_RENDER.bytes) {
      abort.abort();
      throw loadError(sizeProblem(declared), false);
    }
    return await res.arrayBuffer();
  } catch (err) {
    throw isLoadError(err) ? err : loadError(NO_LINK, true);
  } finally {
    clearTimeout(timer);
  }
}

interface Loaders {
  GLTFLoader: typeof GLTFLoader;
  meshopt: Parameters<GLTFLoader['setMeshoptDecoder']>[0];
  cloneSkinned(source: THREE.Object3D): THREE.Object3D;
}

let loaders: Promise<Loaders> | null = null;
let draco: Promise<DRACOLoader> | null = null;

/** Behind dynamic imports, so that a table without models never downloads the loaders. */
function takeLoaders(): Promise<Loaders> {
  loaders ??= Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
    import('three/addons/utils/SkeletonUtils.js'),
  ]).then(([gltf, meshopt, skeletons]) => ({ GLTFLoader: gltf.GLTFLoader, meshopt: meshopt.MeshoptDecoder, cloneSkinned: skeletons.clone }));
  const pending = loaders;
  pending.catch(() => {
    // a chunk that did not come is asked for again by the next load
    if (loaders === pending) loaders = null;
  });
  return pending;
}

function takeDraco(): Promise<DRACOLoader> {
  draco ??= import('three/addons/loaders/DRACOLoader.js').then(async ({ DRACOLoader, DRACO_GLTF_CONFIG }) => {
    // the decoder's own URLs: the build bundles them, the dev server points them into node_modules
    const loader = new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG).setWorkerLimit(2);
    // A decoder that failed to download fails the parse like a broken file would, and the loader keeps that failure
    // for good. Fetching it first is the only way to tell a lost connection from a broken file.
    const init = (loader as unknown as { _initDecoder?: () => Promise<unknown> })._initDecoder;
    if (typeof init === 'function') {
      try {
        await init.call(loader);
      } catch (err) {
        loader.dispose();
        throw err;
      }
    }
    return loader;
  });
  const pending = draco;
  pending.catch(() => {
    if (draco === pending) draco = null;
  });
  return pending;
}

function materialsOf(object: THREE.Object3D): THREE.Material[] {
  const material = (object as Partial<THREE.Mesh>).material;
  if (material === undefined) return [];
  return Array.isArray(material) ? material : [material];
}

function texturesOf(material: THREE.Material): THREE.Texture[] {
  return Object.values(material).filter((v): v is THREE.Texture => v instanceof THREE.Texture);
}

const isDrawn = (o: THREE.Object3D): o is THREE.Mesh | THREE.Line | THREE.Points =>
  o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points;

/**
 * Whether a drawn part of a model casts a sun shadow: not when any of its materials is see-through (transparent or
 * opacity below 1), as glass of a figure of parts casts none. Read on the template's materials, before any fade.
 */
export function castsShadow(o: { material: THREE.Material | THREE.Material[] }): boolean {
  const list = Array.isArray(o.material) ? o.material : [o.material];
  return list.every((m) => !m.transparent && !(m.opacity < 1));
}

/** Triangles and draw calls of the main pass, as the renderer will meet them. */
function recount(scene: THREE.Object3D): { triangles: number; draws: number } {
  let triangles = 0;
  let draws = 0;
  scene.traverse((o) => {
    if (!isDrawn(o)) return;
    const geometry = o.geometry;
    draws += Math.max(1, geometry.groups.length);
    if (!(o instanceof THREE.Mesh)) return;
    const count = geometry.index?.count ?? geometry.attributes.position?.count ?? 0;
    const instances = o instanceof THREE.InstancedMesh ? o.count : 1;
    triangles += Math.floor(count / 3) * instances;
  });
  return { triangles, draws };
}

/** Takes lights and cameras out; what hangs under one moves up to its parent and stays where it was. */
function removeLightsAndCameras(scene: THREE.Object3D): void {
  const out: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (o instanceof THREE.Light || o instanceof THREE.Camera) out.push(o);
  });
  scene.updateMatrixWorld(true);
  for (const o of out) {
    const parent = o.parent;
    if (parent === null) continue;
    for (const child of [...o.children]) parent.attach(child);
    parent.remove(o);
  }
}

function cleanMaterials(scene: THREE.Object3D): void {
  const seen = new Set<THREE.Material>();
  scene.traverse((o) => {
    for (const material of materialsOf(o)) {
      if (seen.has(material)) continue;
      seen.add(material);
      if (!(material instanceof THREE.MeshPhysicalMaterial)) continue;
      // a transmissive material makes three render the whole scene once more for it
      if (material.transmission > 0) {
        material.transparent = true;
        material.opacity = Math.min(material.opacity, 0.6);
      }
      material.transmission = 0;
    }
  });
}

type Picture = { width: number; height: number; close?: () => void };
/** What textures that show one picture share. */
type Source = THREE.Texture['source'];

function pictureOf(source: Source): Picture | null {
  const data = source.data as Partial<Picture> | null;
  if (data === null || typeof data !== 'object') return null;
  const { width, height } = data;
  return typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0 ? (data as Picture) : null;
}

function redraw(picture: Picture, width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (g === null) return null;
  g.imageSmoothingQuality = 'high';
  g.drawImage(picture as CanvasImageSource, 0, 0, width, height);
  return canvas;
}

/** Brings the textures down to the side limit and the budget; returns their GPU bytes. */
function fitTextures(scene: THREE.Object3D, env: VisualEnv): number {
  const bySource = new Map<Source, THREE.Texture[]>();
  scene.traverse((o) => {
    for (const material of materialsOf(o)) {
      for (const texture of texturesOf(material)) {
        const list = bySource.get(texture.source);
        if (list === undefined) bySource.set(texture.source, [texture]);
        else if (!list.includes(texture)) list.push(texture);
      }
    }
  });
  const sources: Array<{ source: Source; picture: Picture; textures: THREE.Texture[] }> = [];
  for (const [source, textures] of bySource) {
    const picture = pictureOf(source);
    if (picture !== null) sources.push({ source, picture, textures });
  }
  const side = env.weak || !env.quality ? LOW_SIDE : GLB_TEXTURES.side;
  const budget = env.weak ? GLB_TEXTURES.bytes / 2 : GLB_TEXTURES.bytes;
  const plan = planTextures(sources.map(({ picture }) => [picture.width, picture.height] as const), side, budget);
  let bytes = 0;
  sources.forEach(({ source, picture, textures }, i) => {
    let [width, height] = plan[i];
    if (width !== picture.width || height !== picture.height) {
      const canvas = redraw(picture, width, height);
      if (canvas === null) {
        width = picture.width;
        height = picture.height;
      } else {
        source.data = canvas;
        for (const texture of textures) texture.needsUpdate = true;
        // the decoded picture is held outside the JavaScript heap until it is closed
        picture.close?.();
      }
    }
    bytes += width * height * TEXEL_BYTES;
  });
  return Math.round(bytes);
}

function preparePose(gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] }): void {
  const clip = gltf.animations.find((c) => REST_POSE.test(c.name));
  if (clip === undefined) return;
  const mixer = new THREE.AnimationMixer(gltf.scene);
  mixer.clipAction(clip).play();
  mixer.update(0);
  // the action is not stopped: stopping it would put the bind pose back
}

/** Gives back everything a parsed scene holds. */
function disposeScene(root: THREE.Object3D): void {
  const materials = new Set<THREE.Material>();
  const skeletons = new Set<THREE.Skeleton>();
  root.traverse((o) => {
    if (isDrawn(o)) o.geometry.dispose();
    for (const material of materialsOf(o)) materials.add(material);
    if (o instanceof THREE.SkinnedMesh) skeletons.add(o.skeleton);
  });
  const textures = new Set<THREE.Texture>();
  for (const material of materials) {
    for (const texture of texturesOf(material)) textures.add(texture);
    material.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
    pictureOf(texture.source)?.close?.();
  }
  for (const skeleton of skeletons) skeleton.dispose();
}

interface Held {
  template: ModelTemplate;
  /** The normalised scene: feet at the origin, HUMAN_HEIGHT tall. Figures clone it. */
  root: THREE.Object3D;
  clone(source: THREE.Object3D): THREE.Object3D;
}

const held = new WeakMap<ModelTemplate, Held>();

async function parse(id: AssetId, env: VisualEnv): Promise<Held> {
  const buffer = await download(env.assetUrl(id));
  const facts = describeGlb(new Uint8Array(buffer));
  const problem = glbProblem(facts, GLB_RENDER);
  if (problem !== null) throw loadError(problem, false);

  let kit: Loaders;
  let decoder: DRACOLoader | null = null;
  try {
    kit = await takeLoaders();
    if (facts.needsDraco) decoder = await takeDraco();
  } catch {
    throw loadError(NO_LINK, true);
  }
  const manager = new THREE.LoadingManager();
  // nothing leaves the table's origin, also when the JSON lied about external files
  manager.setURLModifier((url) => (/^(blob:|data:)/i.test(url) ? url : 'data:,'));
  const loader = new kit.GLTFLoader(manager).setMeshoptDecoder(kit.meshopt);
  if (decoder !== null) loader.setDRACOLoader(decoder);

  let gltf: { scene: THREE.Group; animations: THREE.AnimationClip[] };
  try {
    gltf = await loader.parseAsync(buffer, '');
  } catch {
    // also a node that lists itself, which overflows the parser's stack
    throw loadError(BROKEN, false);
  }

  const scene = gltf.scene;
  try {
    const counted = recount(scene);
    // the JSON count cannot reach every node the parser builds: what is drawn is bounded here
    const drawn = glbProblem({ ...facts, ...counted }, GLB_RENDER);
    if (drawn !== null) throw loadError(drawn, false);

    removeLightsAndCameras(scene);
    cleanMaterials(scene);
    const textureBytes = fitTextures(scene, env);
    preparePose(gltf);
    scene.updateMatrixWorld(true);
    if (gltf.animations.length === 0) layToRest(scene);
    let skinned = false;
    scene.traverse((o) => {
      if (!isDrawn(o)) return;
      o.castShadow = castsShadow(o);
      o.receiveShadow = false;
      if (o instanceof THREE.SkinnedMesh) {
        skinned = true;
        // the bounds the camera culls by: of the pose it stands in, not of the one it was bound in; the copies take them over
        o.computeBoundingSphere();
      }
    });
    const box = new THREE.Box3().setFromObject(scene, true);
    const fit = fitTransform(box.min.toArray(), box.max.toArray());
    if (fit === null) throw loadError(EMPTY, false);
    const root = new THREE.Group();
    root.name = 'model-fit';
    root.scale.setScalar(fit.scale);
    root.position.fromArray(fit.offset);
    root.add(scene);
    root.updateMatrixWorld(true);

    const size = box.getSize(new THREE.Vector3()).multiplyScalar(fit.scale);
    const radius = Math.min(Math.max(Math.max(size.x, size.z) / 2, RADIUS_MIN), RADIUS_MAX);
    const metrics: VisualMetrics = {
      height: size.y,
      chest: 0.62 * size.y,
      head: 0.9 * size.y,
      hand: [-0.6 * radius, 0.6 * size.y, 0.4 * radius],
      radius,
    };

    // a warm-up that fails only costs a hitch when the model first shows
    await Promise.resolve()
      .then(() => env.warm?.(root))
      .catch(() => undefined);

    const template: ModelTemplate = Object.freeze({
      id,
      facts,
      stats: Object.freeze({ triangles: counted.triangles, drawCalls: counted.draws, textureBytes }),
      metrics: Object.freeze(metrics),
      size: Object.freeze([size.x, size.y, size.z] as const),
      skinned,
    });
    const record: Held = { template, root, clone: skinned ? kit.cloneSkinned : (o) => o.clone(true) };
    held.set(template, record);
    return record;
  } catch (err) {
    disposeScene(scene);
    throw isLoadError(err) ? err : loadError(BROKEN, false);
  }
}

interface Entry {
  promise: Promise<Held>;
  /** Once the load has ended in a template. */
  record: Held | null;
  /** Handles given out or about to be, not yet released. */
  users: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const entries = new Map<AssetId, Entry>();
/** Failures of files: the id is a hash of the content, the answer cannot change. Oldest first. */
const refused = new Map<AssetId, LoadError>();

function refuse(id: AssetId, err: LoadError): void {
  refused.set(id, err);
  for (const oldest of refused.keys()) {
    if (refused.size <= REFUSALS_KEPT) break;
    refused.delete(oldest);
  }
}

function drop(id: AssetId, entry: Entry): void {
  if (--entry.users > 0) return;
  entry.timer = setTimeout(() => {
    entry.timer = null;
    if (entry.users > 0) return;
    if (entries.get(id) === entry) entries.delete(id);
    // a handle exists only once the load has ended in a template, so the record is there
    const record = entry.record;
    entry.record = null;
    if (record === null) return;
    held.delete(record.template);
    disposeScene(record.root);
  }, KEEP_MS);
}

/**
 * Shared per asset id, reference-counted, kept 30 s after the last release. Concurrent calls share one load.
 * Rejects with a LoadError; a failure of the file is remembered, one of the connection is not.
 */
export function acquireModel(id: AssetId, env: VisualEnv): Promise<{ template: ModelTemplate; release(): void }> {
  const refusal = refused.get(id);
  if (refusal) return Promise.reject(refusal);
  let entry = entries.get(id);
  if (entry === undefined) {
    const fresh: Entry = { promise: trackLoad(parse(id, env)), record: null, users: 0, timer: null };
    entries.set(id, fresh);
    fresh.promise.then(
      (record) => {
        fresh.record = record;
      },
      (err: LoadError) => {
        if (entries.get(id) === fresh) entries.delete(id);
        if (!err.retry) refuse(id, err);
      },
    );
    entry = fresh;
  }
  const mine = entry;
  mine.users++;
  if (mine.timer !== null) clearTimeout(mine.timer);
  mine.timer = null;
  return mine.promise.then(
    (record) => {
      let released = false;
      return {
        template: record.template,
        release() {
          if (released) return;
          released = true;
          drop(id, mine);
        },
      };
    },
    (err: unknown) => {
      mine.users--;
      throw err;
    },
  );
}

/**
 * One token's copy of a model, turned by `yaw` degrees. Geometry, materials and textures stay the template's;
 * the first fade gives the copy its own materials. The caller keeps holding the template while the figure lives.
 */
export function createModelFigure(template: ModelTemplate, yaw: ModelYaw, env: VisualEnv): FigurineVisual {
  const record = held.get(template);
  if (record === undefined) throw new Error('This model template has been disposed');
  const object = new THREE.Group();
  object.name = 'model';
  object.rotation.y = (yaw * Math.PI) / 180;
  const copy = record.clone(record.root);
  object.add(copy);

  const drawn: Array<THREE.Mesh | THREE.Line | THREE.Points> = [];
  const skeletons = new Set<THREE.Skeleton>();
  copy.traverse((o) => {
    if (isDrawn(o)) drawn.push(o);
    if (o instanceof THREE.SkinnedMesh && o.skeleton !== undefined) skeletons.add(o.skeleton);
  });
  // see-through parts never cast, whatever the quality
  const casters = drawn.filter(castsShadow);
  for (const o of casters) o.castShadow = env.quality;

  /** Shared material to the copy of it this figure fades; null until the first fade. */
  let own: Map<THREE.Material, THREE.Material> | null = null;
  let disposed = false;

  const ownCopy = (material: THREE.Material): THREE.Material => {
    let mine = own?.get(material);
    if (mine === undefined) {
      mine = material.clone();
      own?.set(material, mine);
    }
    return mine;
  };

  return {
    kind: 'model',
    object,
    metrics: template.metrics,
    billboard: false,
    setSkin(skin) {
      if (disposed) return;
      if (own === null) {
        // models carry no tint patch, so only a fade changes how this figure looks
        if (!(skin.opacity < 1)) return;
        own = new Map();
        for (const o of drawn) o.material = Array.isArray(o.material) ? o.material.map(ownCopy) : ownCopy(o.material);
      }
      for (const material of own.values()) applySkin(material, skin);
    },
    setQuality(high) {
      for (const o of casters) o.castShadow = high;
    },
    // a model that casts a shadow is drawn a second time, into the shadow map
    stats() {
      const passes = drawn.some((o) => o.castShadow) ? 2 : 1;
      const { triangles, drawCalls, textureBytes } = template.stats;
      return { triangles: triangles * passes, drawCalls: drawCalls * passes, textureBytes };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (own !== null) for (const material of own.values()) material.dispose();
      own = null;
      for (const skeleton of skeletons) skeleton.dispose();
      skeletons.clear();
    },
  };
}
