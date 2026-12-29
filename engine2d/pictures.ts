// The pictures of the map's floors on the flat page: each loaded when its floor is first looked at, let go a while after the
// floor was left (engine/floors/left.ts). A picture lies over the metres of the map whatever its size in pixels, so the
// smaller copy of a large one (`FloorPicture.small`) is drawn just where the picture itself would be.

import { createLeft } from '../engine/floors/left.ts';
import { trackMap } from '../engine/loading/track.ts';
import type { FloorPicture } from '../shared/map2d.ts';
import type { DrawFrame } from './app.ts';

/** Which file of a floor's picture the page draws: a phone or a tablet of the GM takes the smaller copy, like the players' pages. */
export interface Source {
  /** The address for the floor looked at. */
  now(): string;
  /** The picture at `image` has a copy at `small` now: made while the page is open. */
  have(image: string, small: string): void;
  /** `address` did not load. True: it was a copy, taken from the folder meanwhile, and `now` answers with the picture itself. */
  lost(address: string): boolean;
}

export function createSource(coarse: boolean, floor: () => Pick<FloorPicture, 'image' | 'small'>): Source {
  const made = new Map<string, string>();
  const copies = new Set<string>();
  const gone = new Set<string>();
  return {
    now() {
      const { image, small } = floor();
      const copy = coarse ? [made.get(image), small].find((x) => x !== undefined && !gone.has(x)) : undefined;
      if (copy === undefined) return image;
      copies.add(copy);
      return copy;
    },
    have(image, small) {
      made.set(image, small);
      gone.delete(small);
    },
    lost(address) {
      if (!copies.has(address) || gone.has(address)) return false;
      gone.add(address);
      return true;
    },
  };
}

export interface Pictures {
  /** That of the floor looked at; it may still be on its way. */
  now(): HTMLImageElement;
  /** Another floor is looked at, or its picture has another address. */
  looked(): void;
  /** One that is loaded already. */
  put(address: string, img: HTMLImageElement): void;
}

/**
 * @param src the address of the picture of the floor looked at
 * @param first the map's own, loaded by the page before anything else
 * @param o.lost an address did not load; true: another one stands for it now (`Source`)
 */
export function createPictures(src: () => string, first: HTMLImageElement, o: { loaded(): void; failed(): void; lost?(address: string): boolean }): Pictures {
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
          if (o.lost?.(key)) o.loaded();
          else o.failed();
        }, { once: true });
        // the floor the page opens on: nothing stands in for it
        trackMap(own);
        own.src = key;
        held.set(key, own);
      }
      return img;
    },
    looked() {
      const key = src();
      left(held.keys(), (k) => k === key);
    },
    put: (address, img) => void held.set(address, img),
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
