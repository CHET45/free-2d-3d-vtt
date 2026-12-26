// GLB files for the pages: the loader of three with its decoders, taken only when a file is there to read, and what is
// done to every parsed file, a figurine's (engine/table/figure/model.ts) and a scene's own (engine/scene-assets.ts).

import * as THREE from 'three';
import type { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** GPU bytes of a texel: four channels and a third more for the mip chain. */
const TEXEL_BYTES = 4 * 1.33;

export interface Loaders {
  GLTFLoader: typeof GLTFLoader;
  meshopt: Parameters<GLTFLoader['setMeshoptDecoder']>[0];
  cloneSkinned(source: THREE.Object3D): THREE.Object3D;
}

let loaders: Promise<Loaders> | null = null;
let draco: Promise<DRACOLoader> | null = null;

/** Behind dynamic imports, so that a table without models never downloads the loaders. */
export function takeLoaders(): Promise<Loaders> {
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

export function takeDraco(): Promise<DRACOLoader> {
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

/** The size each picture of a file is wanted in, in the order of the file; null: as it is. `done`: after each. */
export interface PicturePlan { sizes: ReadonlyArray<readonly [w: number, h: number] | null>; done?(): void }

/** What this module needs of three's parser of a file. */
interface PictureParser {
  loadImageSource(index: number, loader: THREE.Loader): Promise<THREE.Texture>;
}

/**
 * The parser unpacks one picture at a time, already in its planned size: a level of fifty pictures of 4096×4096 would
 * otherwise lie unpacked all at once, three gigabytes, before the first of them is made smaller.
 */
function onePictureAtATime(parser: PictureParser, plan: PicturePlan): void {
  const load = parser.loadImageSource.bind(parser);
  let last: Promise<unknown> = Promise.resolve();
  parser.loadImageSource = (index, loader) => {
    const next = last.then(async () => {
      const size = plan.sizes[index] ?? null;
      // the browser decodes into the wanted size by itself, beside the page's own thread
      const bitmaps = size !== null && (loader as Partial<THREE.ImageBitmapLoader>).isImageBitmapLoader === true ? loader as THREE.ImageBitmapLoader : null;
      const { options } = bitmaps ?? {};
      if (bitmaps) bitmaps.setOptions({ ...options, resizeWidth: size![0], resizeHeight: size![1], resizeQuality: 'high' });
      try {
        const texture = await load(index, loader);
        if (size !== null) resize(texture.source, size);
        return texture;
      } finally {
        if (bitmaps) bitmaps.setOptions(options as object);
        plan.done?.();
      }
    });
    last = next.catch(() => {});
    return next;
  };
}

/**
 * The parsed file. `pictures: false` leaves every texture blank: Node has nothing to decode them with; a plan brings them
 * to its sizes as they are unpacked, one by one. Throws what the loader throws; the decoders are taken before by the
 * caller, who tells a lost connection from a broken file.
 */
export function parseGlb(buffer: ArrayBuffer, kit: Loaders, decoder: DRACOLoader | null, o: { pictures?: false | PicturePlan } = {}): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> {
  const manager = new THREE.LoadingManager();
  // nothing leaves the table's origin, also when the JSON lied about external files
  manager.setURLModifier((url) => (/^(blob:|data:)/i.test(url) ? url : 'data:,'));
  const loader = new kit.GLTFLoader(manager).setMeshoptDecoder(kit.meshopt);
  if (decoder !== null) loader.setDRACOLoader(decoder);
  if (o.pictures === false) {
    loader.register((parser) => {
      parser.loadTextureImage = () => Promise.resolve(new THREE.Texture());
      return { name: 'no-pictures' };
    });
  } else if (o.pictures) {
    const plan = o.pictures;
    loader.register((parser) => {
      onePictureAtATime(parser as unknown as PictureParser, plan);
      return { name: 'one-picture-at-a-time' };
    });
  }
  return loader.parseAsync(buffer, '');
}

export function materialsOf(object: THREE.Object3D): THREE.Material[] {
  const material = (object as Partial<THREE.Mesh>).material;
  if (material === undefined) return [];
  return Array.isArray(material) ? material : [material];
}

function texturesOf(material: THREE.Material): THREE.Texture[] {
  return Object.values(material).filter((v): v is THREE.Texture => v instanceof THREE.Texture);
}

export const isDrawn = (o: THREE.Object3D): o is THREE.Mesh | THREE.Line | THREE.Points =>
  o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points;

/** Triangles and draw calls of the main pass, as the renderer will meet them. */
export function recount(scene: THREE.Object3D): { triangles: number; draws: number } {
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

/** Takes lights and cameras out; what hangs under one moves up to its parent and stays where it was. */
export function removeLightsAndCameras(scene: THREE.Object3D): void {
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

export function cleanMaterials(scene: THREE.Object3D): void {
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

/** A source's picture drawn anew in another size; false: it had that size, or the page cannot draw. */
function resize(source: Source, [width, height]: readonly [number, number]): boolean {
  const picture = pictureOf(source);
  if (picture === null || (picture.width === width && picture.height === height)) return false;
  const canvas = redraw(picture, width, height);
  if (canvas === null) return false;
  source.data = canvas;
  source.needsUpdate = true;
  // the decoded picture is held outside the JavaScript heap until it is closed
  picture.close?.();
  return true;
}

/** Brings the textures down to the longer side `side` and to `budget` GPU bytes together; returns the bytes they take. */
export function fitTextures(scene: THREE.Object3D, { side, budget }: { side: number; budget: number }): number {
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
  const plan = planTextures(sources.map(({ picture }) => [picture.width, picture.height] as const), side, budget);
  let bytes = 0;
  for (const [i, { source, textures }] of sources.entries()) {
    if (resize(source, plan[i])) for (const texture of textures) texture.needsUpdate = true;
    const { width, height } = pictureOf(source)!;
    bytes += width * height * TEXEL_BYTES;
  }
  return Math.round(bytes);
}

/** Gives back everything a parsed scene holds. */
export function disposeScene(root: THREE.Object3D): void {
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
