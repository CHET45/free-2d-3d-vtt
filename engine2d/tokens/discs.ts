// The discs of the figurines painted once and copied after: a clip and a scaled portrait for each of forty figurines in
// every frame is what made the map jerk on a slow device. A disc is painted at the size it stands on the screen; while
// the view moves the one there is gets stretched, and the first still frame paints it anew. The rim of a selection, a
// target's ring and the notch are the caller's: they change without the disc.

import { aside, canvasTurn } from '../../engine/shell/canvas-loss.ts';

export interface DiscLook {
  /** Everything the disc looks like but its size: a disc of another key is another picture. */
  key: string;
  /** Paints the disc of radius `r` round (0, 0), CSS pixels (the context is scaled to the device's). */
  paint(g: CanvasRenderingContext2D, r: number): void;
}

export interface Discs {
  /** Draws the disc at (x, y) with radius `r`, CSS pixels. `loose`: a disc of a near size will do. */
  draw(g: CanvasRenderingContext2D, look: DiscLook, x: number, y: number, r: number, dpr: number, loose: boolean): void;
  /** Pixels held now. */
  pixels(): number;
}

/** The disc with its shadow fits into this many radii from the middle. */
export const DISC_BOX = 1.3;
/** All the discs together, pixels of four bytes: 48 MB. */
const MAX_PIXELS = 12_000_000;
/** A disc wider than this is painted straight on the layer: few of them fit on a screen. */
const MAX_RADIUS = 700;
/** While the view moves a disc is stretched this far before it is painted anew. */
const STRETCH = 1.8;

/** `r`: the radius painted, device pixels. */
interface Sprite { canvas: HTMLCanvasElement; r: number }

export function createDiscs(o: { make?(): HTMLCanvasElement; maxPixels?: number } = {}): Discs {
  const make = o.make ?? (() => document.createElement('canvas'));
  const cap = o.maxPixels ?? MAX_PIXELS;
  // in the order of use: the first is the one unused the longest
  const sprites = new Map<string, Sprite>();
  let held = 0;
  let turn = canvasTurn();
  const size = (s: Sprite): number => s.canvas.width * s.canvas.height;
  const drop = (key: string, s: Sprite): void => {
    held -= size(s);
    sprites.delete(key);
    // a browser frees the memory of a canvas at once when it has no size
    s.canvas.width = s.canvas.height = 0;
  };

  const spriteOf = (look: DiscLook, r: number, dpr: number, loose: boolean): Sprite | null => {
    const want = r * dpr;
    if (turn !== canvasTurn()) {
      turn = canvasTurn();
      for (const [key, old] of [...sprites]) drop(key, old);
    }
    let s = sprites.get(look.key);
    if (s && (loose ? want < s.r * STRETCH && want > s.r / STRETCH / 2 : Math.abs(want - s.r) < 0.25)) {
      sprites.delete(look.key);
      sprites.set(look.key, s);
      return s;
    }
    const canvas = s?.canvas ?? aside(make());
    if (s) held -= size(s);
    sprites.delete(look.key);
    const side = Math.ceil(want * DISC_BOX * 2) + 2;
    canvas.width = canvas.height = side;
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.translate(side / 2, side / 2);
    g.scale(dpr, dpr);
    look.paint(g, r);
    s = { canvas, r: want };
    sprites.set(look.key, s);
    held += size(s);
    for (const [key, old] of sprites) {
      if (held <= cap || old === s) break;
      drop(key, old);
    }
    return s;
  };

  return {
    draw(g, look, x, y, r, dpr, loose) {
      const s = r * dpr <= MAX_RADIUS ? spriteOf(look, r, dpr, loose) : null;
      if (!s) {
        g.save();
        g.translate(x, y);
        look.paint(g, r);
        g.restore();
        return;
      }
      // CSS pixels: the sprite's own box, stretched when it was painted for another size
      const side = (s.canvas.width * r) / s.r;
      g.drawImage(s.canvas, x - side / 2, y - side / 2, side, side);
    },
    pixels: () => held,
  };
}
