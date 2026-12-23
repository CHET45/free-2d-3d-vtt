// engine/settings/textures.ts
// Texture detail by the graphics settings (`detailOf` in quality.ts): anisotropic filtering on every texture of the
// scene, and half resolution on «Низкое» for the big images a page painted or loaded. Applied once per change of the
// settings, never per camera move: a changed texture is uploaded again once. Distance itself thins textures through
// their mipmaps; WebGL has no sampler LOD bias, so anisotropy is the far detail the settings control.

import * as THREE from 'three';
import type { Detail } from './quality.ts';

/** Images smaller than this on either side are never halved. */
export const HALF_MIN = 256;

export interface TextureHost {
  /** An image the page can draw smaller: a canvas, an image, a bitmap. */
  drawable(image: unknown): boolean;
  /** A copy at half the size. */
  shrink(image: unknown): unknown;
}

const domHost: TextureHost = {
  drawable: (img) =>
    (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement)
    || (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0)
    || (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap),
  shrink: (img) => {
    const src = img as HTMLCanvasElement;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(src.width / 2));
    c.height = Math.max(1, Math.floor(src.height / 2));
    const g = c.getContext('2d');
    if (g) {
      g.imageSmoothingQuality = 'high';
      g.drawImage(src as CanvasImageSource, 0, 0, c.width, c.height);
    }
    return c;
  },
};

/**
 * The full-size image of each image this module halved, by its source: copies of a texture (pattern clones) share
 * one source, so it is halved once and given back even when no texture of it is left in the scene. `users` are the
 * textures of it seen here: once all of them are disposed, the full-size image goes back into the source, never
 * closed: the source may be a pool's, whose next copy must start from the full size again.
 */
interface Original { image: unknown; users: Set<THREE.Texture> }
const originals = new Map<ImageSource, Original>();

function onDispose(this: unknown, e: { target: THREE.Texture }): void {
  const t = e.target;
  t.removeEventListener('dispose', onDispose as never);
  const src = t.source as unknown as ImageSource;
  const o = originals.get(src);
  if (!o) return;
  o.users.delete(t);
  if (o.users.size > 0) return;
  originals.delete(src);
  src.data = o.image;
  src.needsUpdate = true;
}

function watch(o: Original, t: THREE.Texture): void {
  if (o.users.has(t)) return;
  o.users.add(t);
  t.addEventListener('dispose', onDispose as never);
}

/** Gives the full-size image back to its source and stops watching its textures. */
function restore(src: ImageSource, o: Original): void {
  for (const t of o.users) t.removeEventListener('dispose', onDispose as never);
  o.users.clear();
  src.data = o.image;
  src.needsUpdate = true;
}

/** What a texture's source is to this module: shared by its copies, with the image as `data`. */
interface ImageSource { data: unknown; needsUpdate: boolean }

function texturesOf(root: THREE.Object3D): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return;
    for (const m of Array.isArray(mat) ? mat : [mat]) {
      for (const v of Object.values(m)) {
        const t = v as THREE.Texture | null;
        // a picture its owner paints again and again: a halved copy would stay as it was
        if (!t || t.isTexture !== true || t.userData.live === true) continue;
        const k = t as THREE.Texture & { isRenderTargetTexture?: boolean; isCubeTexture?: boolean; isDepthTexture?: boolean; isVideoTexture?: boolean };
        if (k.isRenderTargetTexture || k.isCubeTexture || k.isDepthTexture || k.isVideoTexture) continue;
        out.add(t);
      }
    }
  });
  return out;
}

/** Sets the detail on every texture of the materials under `root`. */
export function applyTextureDetail(root: THREE.Object3D, d: Detail, host: TextureHost = domHost): void {
  for (const t of texturesOf(root)) {
    let changed = false;
    if (t.anisotropy !== d.anisotropy) {
      t.anisotropy = d.anisotropy;
      changed = true;
    }
    const src = t.source as unknown as ImageSource;
    const held = originals.get(src);
    if (d.half && held) {
      watch(held, t);
    } else if (d.half) {
      const img = t.image as { width?: number; height?: number } | null;
      if (host.drawable(img) && (img!.width ?? 0) >= HALF_MIN && (img!.height ?? 0) >= HALF_MIN) {
        const o: Original = { image: img, users: new Set() };
        originals.set(src, o);
        watch(o, t);
        t.image = host.shrink(img);
        changed = true;
      }
    } else if (held) {
      restore(src, held);
      originals.delete(src);
      changed = true;
    }
    if (changed) t.needsUpdate = true;
  }
  if (d.half) return;
  // images halved through textures that have left the scene since (a faded mark, a deleted zone)
  for (const [src, o] of originals) restore(src, o);
  originals.clear();
}

/**
 * A check for drawn frames: calls `apply` when the page holds more textures than at the last check (a figurine, a
 * die, a pattern copy made after the settings changed), so they take the current detail. The first call only counts.
 */
export function watchTextures(count: () => number, apply: () => void): () => void {
  let last: number | null = null;
  return () => {
    const n = count();
    if (last !== null && n > last) apply();
    last = n;
  };
}
