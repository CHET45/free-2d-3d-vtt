// «Картинка» of a thing in 3D: its picture from above, whole within the thing's own outline and turned with it, as on a
// flat map. A low thing (a rug, a book, an auction lot) is its picture alone, lying where the thing lies; a tall one
// keeps its body and wears the picture on top. Until the picture has loaded, the body stands in.

import * as THREE from 'three';
import type { AssetId } from '../../../shared/model.ts';
import { loadBitmap } from '../figure/images.ts';
import { GHOST_OPACITY, WEAR_DARK } from './batch.ts';
import type { ShapeMesh } from './types.ts';

/** A thing this low lies as its picture alone, metres. */
export const FLAT_M = 0.5;
/** How far over the floor, or over the thing's top, the picture lies, metres: under the spots of the figurines (tokens/chrome.ts). */
const OVER_FLOOR = 0.02;
const OVER_TOP = 0.006;
/** Pictures lying over one another keep apart by steps of this, metres. */
const APART = 0.003;
const SIDE = 1024;
const SIDE_WEAK = 512;

export interface PictureSpot {
  /** The thing is its picture alone. */
  flat: boolean;
  /** In the thing's own frame. */
  at: [number, number, number];
  size: [number, number];
}

/** Where a picture of `w` × `h` pixels lies on the thing these meshes draw at scale `s`; null for a thing with no width. */
export function pictureSpot(id: string, meshes: readonly ShapeMesh[], s: number, w: number, h: number): PictureSpot | null {
  const box = new THREE.Box3();
  for (const m of meshes) {
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    if (m.geometry.boundingBox) box.union(m.geometry.boundingBox);
  }
  const size = box.getSize(new THREE.Vector3());
  if (box.isEmpty() || !(size.x > 0 && size.z > 0) || !(w > 0 && h > 0)) return null;
  const k = Math.min(size.x / w, size.z / h);
  const flat = size.y * s <= FLAT_M;
  let step = 0;
  for (const c of id) step = (step * 31 + c.charCodeAt(0)) % 8;
  const y = flat ? box.min.y + (OVER_FLOOR + step * APART) / s : box.max.y + OVER_TOP / s;
  return { flat, at: [(box.min.x + box.max.x) / 2, y, (box.min.z + box.max.z) / 2], size: [w * k, h * k] };
}

interface Loaded {
  texture: THREE.CanvasTexture;
  w: number;
  h: number;
  /** By look: a hidden thing the GM sees through, a worn one darker. */
  materials: Map<string, THREE.MeshStandardMaterial>;
}

export interface Pictures {
  /** The size of a picture that has loaded, in pixels; null asks for it, and `loaded` tells when it is there. */
  size(id: AssetId): { w: number; h: number } | null;
  /** The picture lying at its spot; the mesh is the caller's, all it is made of is not. */
  mesh(id: AssetId, spot: PictureSpot, ghost: boolean, wear: 0 | 1 | 2): THREE.Mesh | null;
  /** Frees every picture not in `used`. */
  keep(used: ReadonlySet<AssetId>): void;
  dispose(): void;
}

export function createPictures(o: { assetUrl(id: AssetId): string; weak: boolean; loaded(id: AssetId): void }): Pictures {
  const held = new Map<AssetId, Loaded | 'loading' | 'failed'>();
  // the picture's top points to -z, as north does on a flat map
  const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const free = (p: Loaded | string): void => {
    if (typeof p === 'string') return;
    p.texture.dispose();
    for (const m of p.materials.values()) m.dispose();
  };
  const load = (id: AssetId): void => {
    held.set(id, 'loading');
    loadBitmap(id, o.weak ? SIDE_WEAK : SIDE, o).then(
      (bitmap) => {
        if (held.get(id) !== 'loading') return;
        // the bitmap belongs to the cache, which closes it
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 4;
        held.set(id, { texture, w: bitmap.width, h: bitmap.height, materials: new Map() });
        o.loaded(id);
      },
      // asked for again when the thing comes to the table anew
      () => void (held.get(id) === 'loading' && held.set(id, 'failed')),
    );
  };
  return {
    size(id) {
      const p = held.get(id);
      if (p === undefined) load(id);
      return p === undefined || typeof p === 'string' ? null : { w: p.w, h: p.h };
    },
    mesh(id, spot, ghost, wear) {
      const p = held.get(id);
      if (p === undefined || typeof p === 'string') return null;
      const key = `${ghost}|${wear}`;
      let material = p.materials.get(key);
      if (!material) {
        // cut out, not blended: it lies among the see-through veils of the floor and needs no order among them
        material = new THREE.MeshStandardMaterial({ map: p.texture, roughness: 1, alphaTest: ghost ? 0.4 * GHOST_OPACITY : 0.4 });
        material.color.setScalar(WEAR_DARK[wear]);
        if (ghost) Object.assign(material, { transparent: true, opacity: GHOST_OPACITY, depthWrite: false });
        p.materials.set(key, material);
      }
      const mesh = new THREE.Mesh(quad, material);
      mesh.name = 'object-picture';
      mesh.position.set(...spot.at);
      mesh.scale.set(spot.size[0], 1, spot.size[1]);
      mesh.receiveShadow = true;
      return mesh;
    },
    keep(used) {
      for (const [id, p] of held) {
        if (used.has(id)) continue;
        held.delete(id);
        free(p);
      }
    },
    dispose() {
      for (const p of held.values()) free(p);
      held.clear();
      quad.dispose();
    },
  };
}
