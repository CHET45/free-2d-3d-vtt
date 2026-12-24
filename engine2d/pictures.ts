// The pictures of the map's floors on the flat page: each loaded when its floor is first looked at, let go a while after the
// floor was left (engine/floors/left.ts). A picture lies over the metres of the map whatever its size in pixels, so the
// smaller copy of a large one (`FloorPicture.small`) is drawn just where the picture itself would be.

import { createLeft } from '../engine/floors/left.ts';
import type { DrawFrame } from './app.ts';

export interface Pictures {
  /** That of the floor looked at; it may still be on its way. */
  now(): HTMLImageElement;
  /** Another floor is looked at. */
  looked(): void;
}

/**
 * @param src the address of the picture of the floor looked at
 * @param first the map's own, loaded by the page before anything else
 */
export function createPictures(src: () => string, first: HTMLImageElement, o: { loaded(): void; failed(): void }): Pictures {
  const held = new Map([[src(), first]]);
  const left = createLeft<string>((key) => {
    // without its address the browser drops the unpacked picture at once, not when it next cleans up
    held.get(key)?.removeAttribute('src');
    held.delete(key);
  });
  return {
    now() {
      const key = src();
      let img = held.get(key);
      if (img === undefined) {
        img = new Image();
        const own = img;
        own.decoding = 'async';
        own.addEventListener('load', () => o.loaded(), { once: true });
        own.addEventListener('error', () => {
          if (held.get(key) !== own) return;
          // asked for again the next time the floor is looked at
          held.delete(key);
          o.failed();
        }, { once: true });
        own.src = key;
        held.set(key, own);
      }
      return img;
    },
    looked() {
      const key = src();
      left(held.keys(), (k) => k === key);
    },
  };
}

/** The picture over the whole map; a plate in its place while it is not there. */
export function drawPicture(g: CanvasRenderingContext2D, f: Pick<DrawFrame, 'map' | 'moving' | 'toScreen' | 'view'>, picture: HTMLImageElement): void {
  const [x, y] = f.toScreen(0, 0);
  const [w, h] = [f.map.w * f.view.scale, f.map.h * f.view.scale];
  if (!picture.complete || picture.naturalWidth === 0) {
    g.fillStyle = '#23292b';
    g.fillRect(x, y, w, h);
    return;
  }
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = f.moving ? 'low' : 'high';
  g.drawImage(picture, x, y, w, h);
}
