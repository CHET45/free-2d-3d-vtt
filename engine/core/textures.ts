import * as THREE from 'three';
import { mulberry32, TileNoise } from './random';

/**
 * Every texture in the scene is painted at runtime on a canvas: no third-party
 * image assets, nothing to license, and the bundle stays small.
 */

export type RGB = [number, number, number];

let maxAnisotropy = 4;
export function setMaxAnisotropy(value: number): void {
  maxAnisotropy = Math.max(1, Math.min(8, value));
}

function makeCanvas(w: number, h = w): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function paint(size: number, fn: (u: number, v: number, x: number, y: number) => RGB, h = size): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(size, h);
  const img = ctx.createImageData(size, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = fn(x / size, y / h, x, y);
      const i = (y * size + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Texture tiled once per `metres` metres on metric-UV geometry. */
export function tiled(source: HTMLCanvasElement, metres: number, srgb = true, metresV = metres): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(source);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / metres, 1 / metresV);
  t.anisotropy = maxAnisotropy;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

const clamp = (v: number) => Math.max(0, Math.min(255, v));
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const shade = (c: RGB, k: number): RGB => [clamp(c[0] * k), clamp(c[1] * k), clamp(c[2] * k)];

interface PlankOptions {
  size?: number;
  rows: number;
  base: RGB;
  variance: number;
  seed: number;
  vertical?: boolean;
  seam?: number;
  joints?: boolean;
  wear?: number;
}

/** Boards with grain, seams and staggered butt joints. */
export function planks(o: PlankOptions): HTMLCanvasElement {
  const size = o.size ?? 512;
  const rnd = mulberry32(o.seed);
  const grain = new TileNoise(4, rnd, 160);
  const blotch = new TileNoise(6, rnd);
  const rowTone = Array.from({ length: o.rows }, () => 1 + (rnd() - 0.5) * o.variance);
  const rowHue = Array.from({ length: o.rows }, () => (rnd() - 0.5) * 0.08);
  const joints = Array.from({ length: o.rows }, () => [rnd(), rnd() * 0.5 + 0.5]);
  const seam = o.seam ?? 0.035;
  return paint(size, (u0, v0) => {
    const u = o.vertical ? v0 : u0;
    const v = o.vertical ? u0 : v0;
    const rowF = v * o.rows;
    const row = Math.floor(rowF) % o.rows;
    const inRow = rowF - Math.floor(rowF);
    const g = grain.fbm(u * 4 + row * 1.7, v * 160, 3);
    const streak = Math.pow(Math.abs(Math.sin((g * 9 + u * 2) * Math.PI)), 6);
    const b = blotch.fbm(u0 * 6, v0 * 6, 3);
    let k = rowTone[row] * (0.86 + g * 0.22 - streak * 0.12) * (0.9 + b * 0.2);
    if (o.wear) k *= 1 + (b - 0.5) * o.wear;
    if (inRow < seam || inRow > 1 - seam) k *= 0.45;
    if (o.joints !== false) {
      const [j1, j2] = joints[row];
      const du = Math.min(Math.abs(u - j1), Math.abs(u - ((j1 + j2) % 1)));
      if (du < 0.004) k *= 0.5;
    }
    const c: RGB = [o.base[0] * (1 + rowHue[row]), o.base[1], o.base[2] * (1 - rowHue[row])];
    return shade(c, k);
  });
}

export function plaster(seed: number, base: RGB = [226, 218, 202]): HTMLCanvasElement {
  const n = new TileNoise(16, mulberry32(seed));
  const f = new TileNoise(64, mulberry32(seed + 1));
  return paint(256, (u, v) => {
    const k = 0.93 + n.fbm(u * 16, v * 16, 4) * 0.1 + (f.sample(u * 64, v * 64) - 0.5) * 0.04;
    return shade(base, k);
  });
}

export function noiseSurface(seed: number, a: RGB, b: RGB, scale = 8, speck = 0.0, speckColor: RGB = [0, 0, 0], size = 512): HTMLCanvasElement {
  const n = new TileNoise(scale, mulberry32(seed));
  const s = new TileNoise(128, mulberry32(seed + 7));
  return paint(size, (u, v) => {
    const t = n.fbm(u * scale, v * scale, 5);
    let c = mix(a, b, Math.min(1, Math.max(0, (t - 0.3) * 2.2)));
    if (speck > 0) {
      const sp = s.sample(u * 128, v * 128);
      if (sp > 1 - speck) c = mix(c, speckColor, 0.65);
      else if (sp < speck * 0.6) c = shade(c, 1.12);
    }
    return c;
  });
}

/** Flagstones in running bond with mossy joints. */
export function flagstones(seed: number, rows = 5, stone: RGB = [126, 126, 116], moss: RGB = [74, 88, 52]): HTMLCanvasElement {
  const size = 512;
  const rnd = mulberry32(seed);
  const base = noiseSurface(seed + 3, shade(stone, 0.85), shade(stone, 1.1), 8, 0.02, [70, 70, 64], size);
  const [c, ctx] = makeCanvas(size);
  ctx.fillStyle = `rgb(${moss.join(',')})`;
  ctx.fillRect(0, 0, size, size);
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    let x = -rnd() * rh;
    while (x < size) {
      const w = rh * (0.9 + rnd() * 1.2);
      const tone = 0.82 + rnd() * 0.3;
      for (const ox of [-size, 0, size]) {
        ctx.save();
        ctx.beginPath();
        const gap = 3 + rnd() * 2;
        const x0 = x + ox + gap;
        const y0 = r * rh + gap;
        const ww = w - gap * 2;
        const hh = rh - gap * 2;
        const rad = 6 + rnd() * 6;
        ctx.roundRect(x0, y0, ww, hh, rad);
        ctx.clip();
        ctx.drawImage(base, 0, 0);
        ctx.fillStyle = tone < 1 ? `rgba(0,0,0,${1 - tone})` : `rgba(255,255,255,${(tone - 1) * 0.6})`;
        ctx.fillRect(x0, y0, ww, hh);
        ctx.restore();
      }
      x += w;
    }
  }
  return c;
}

/** Curved kawara tiles in rows, viewed from above. */
export function roofTiles(seed: number): HTMLCanvasElement {
  const n = new TileNoise(8, mulberry32(seed));
  const cols = 8;
  const rows = 6;
  return paint(512, (u, v) => {
    const cu = (u * cols) % 1;
    const rv = (v * rows) % 1;
    const round = Math.sin(cu * Math.PI);
    let k = 0.55 + round * 0.55;
    if (rv > 0.88) k *= 0.45 + (1 - rv) * 2;
    if (cu < 0.05 || cu > 0.95) k *= 0.6;
    k *= 0.88 + n.fbm(u * 8, v * 8, 3) * 0.25;
    return shade([70, 74, 80], k);
  });
}

export function ember(seed: number): HTMLCanvasElement {
  const n = new TileNoise(8, mulberry32(seed));
  const m = new TileNoise(32, mulberry32(seed + 2));
  return paint(512, (u, v) => {
    const t = n.fbm(u * 8, v * 8, 5) * 0.7 + m.sample(u * 32, v * 32) * 0.3;
    if (t < 0.52) return shade([46, 40, 36], 0.45 + t);
    if (t < 0.6) return mix([40, 14, 8], [150, 34, 10], (t - 0.52) / 0.08);
    if (t < 0.7) return mix([150, 34, 10], [240, 100, 26], (t - 0.6) / 0.1);
    return mix([240, 100, 26], [255, 190, 110], Math.min(1, (t - 0.7) / 0.14));
  });
}

/** Tangent-space normal map derived from tileable noise. */
export function waterNormal(seed: number): HTMLCanvasElement {
  const size = 256;
  const n = new TileNoise(8, mulberry32(seed));
  const hgt = (u: number, v: number) => n.fbm(u * 8, v * 8, 4);
  const e = 1 / size;
  return paint(size, (u, v) => {
    const dx = (hgt(u + e, v) - hgt(u - e, v)) * 18;
    const dy = (hgt(u, v + e) - hgt(u, v - e)) * 18;
    const len = Math.hypot(dx, dy, 1);
    return [((-dx / len) * 0.5 + 0.5) * 255, ((-dy / len) * 0.5 + 0.5) * 255, (1 / len) * 0.5 * 255 + 127];
  });
}

/** Alpha mask for welded steel grille panels: 0.5 m tile. */
export function grilleMask(): HTMLCanvasElement {
  const size = 256;
  return paint(size, (u, v) => {
    const bu = (u * 5) % 1;
    const bv = (v * 2) % 1;
    const solid = bu < 0.12 || bv < 0.05;
    return solid ? [255, 255, 255] : [0, 0, 0];
  });
}

export function bark(seed: number): HTMLCanvasElement {
  const n = new TileNoise(6, mulberry32(seed), 2);
  return paint(256, (u, v) => {
    const t = n.fbm(u * 6, v * 2, 4);
    const ridge = Math.pow(Math.abs(Math.sin((u * 14 + t * 3) * Math.PI)), 3);
    return shade([108, 70, 48], 0.6 + t * 0.5 - ridge * 0.25);
  });
}

/** Paper talisman with abstract brush marks (decor, not legible text). */
export function ofuda(seed: number): HTMLCanvasElement {
  const rnd = mulberry32(seed);
  const [c, ctx] = makeCanvas(64, 192);
  ctx.fillStyle = '#efe6d0';
  ctx.fillRect(0, 0, 64, 192);
  ctx.strokeStyle = '#9e2a22';
  ctx.lineWidth = 3;
  ctx.strokeRect(5, 5, 54, 182);
  ctx.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    ctx.lineWidth = 2 + rnd() * 4;
    ctx.beginPath();
    const y = 22 + i * 17 + rnd() * 6;
    ctx.moveTo(16 + rnd() * 10, y);
    ctx.quadraticCurveTo(32, y + (rnd() - 0.5) * 14, 46 - rnd() * 10, y + (rnd() - 0.5) * 8);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(32, 150, 10, 0, Math.PI * 2);
  ctx.stroke();
  return c;
}

/** Ward sigil drawn white on transparent, tinted by material colour. */
export function sigil(seed: number): HTMLCanvasElement {
  const rnd = mulberry32(seed);
  const [c, ctx] = makeCanvas(256);
  ctx.strokeStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.translate(128, 128);
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, 0, 112, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 92, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 92, Math.sin(a) * 92);
    ctx.lineTo(Math.cos(a) * 112, Math.sin(a) * 112);
    ctx.stroke();
  }
  ctx.lineWidth = 4;
  const k = 5 + Math.floor(rnd() * 3);
  ctx.beginPath();
  for (let i = 0; i <= k; i++) {
    const a = (i / k) * Math.PI * 2 * 2;
    const x = Math.cos(a) * 70;
    const y = Math.sin(a) * 70;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 18, 0, Math.PI * 2);
  ctx.stroke();
  return c;
}

/** Small painted wooden plaque with a short inscription. */
export function plaque(text: string): HTMLCanvasElement {
  const base = planks({ size: 512, rows: 2, base: [150, 112, 74], variance: 0.1, seed: 91, joints: false, seam: 0.0 });
  const [c, ctx] = makeCanvas(512, 128);
  ctx.drawImage(base, 0, 0, 512, 512, 0, 0, 512, 128);
  ctx.strokeStyle = 'rgba(40,24,14,0.7)';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, 500, 116);
  ctx.fillStyle = '#2a1a10';
  ctx.font = '600 44px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 66, 470);
  return c;
}

export function cloth(seed: number, base: RGB): HTMLCanvasElement {
  const n = new TileNoise(8, mulberry32(seed));
  return paint(256, (u, v, x, y) => {
    const weave = ((x >> 1) + (y >> 1)) % 2 === 0 ? 1.04 : 0.96;
    return shade(base, weave * (0.9 + n.fbm(u * 8, v * 8, 3) * 0.2));
  });
}

/** Defines read-only properties that are built on first access, so unused entries cost nothing. */
export function lazy<T extends Record<string, () => unknown>>(factories: T): { readonly [K in keyof T]: ReturnType<T[K]> } {
  const out = {} as { [K in keyof T]: ReturnType<T[K]> };
  for (const key of Object.keys(factories) as Array<keyof T>) {
    let value: ReturnType<T[typeof key]> | undefined;
    Object.defineProperty(out, key, {
      enumerable: true,
      get: () => (value ??= factories[key]() as ReturnType<T[typeof key]>),
    });
  }
  return out;
}

/** The shared texture library; each canvas is painted the first time a material asks for it. */
export function paintTextures() {
  return lazy({
    floor: () => planks({ rows: 8, base: [150, 112, 78], variance: 0.16, seed: 11, wear: 0.25 }),
    deck: () => planks({ rows: 8, base: [132, 98, 66], variance: 0.18, seed: 12, wear: 0.3 }),
    darkWood: () => planks({ rows: 2, base: [70, 44, 28], variance: 0.08, seed: 13, joints: false, seam: 0.0 }),
    wainscot: () => planks({ rows: 6, base: [96, 66, 42], variance: 0.12, seed: 14, vertical: true, joints: false }),
    siding: () => planks({ rows: 6, base: [64, 46, 34], variance: 0.14, seed: 15, vertical: true, joints: false, seam: 0.06, wear: 0.3 }),
    plaster: () => plaster(16),
    flagstone: () => flagstones(17, 5),
    rubble: () => flagstones(18, 8, [112, 114, 104], [58, 74, 44]),
    gravel: () => noiseSurface(19, [124, 119, 106], [148, 141, 125], 16, 0.12, [86, 82, 76]),
    grass: () => noiseSurface(20, [66, 86, 44], [104, 122, 62], 8, 0.06, [130, 128, 70]),
    dirt: () => noiseSurface(21, [110, 92, 70], [138, 118, 90], 8, 0.08, [86, 76, 64]),
    sand: () => noiseSurface(22, [170, 150, 116], [196, 178, 140], 16, 0.05, [140, 120, 96], 256),
    roof: () => roofTiles(23),
    metal: () => noiseSurface(24, [60, 64, 68], [92, 96, 98], 8, 0.04, [110, 80, 56], 256),
    ember: () => ember(25),
    water: () => waterNormal(26),
    grille: () => grilleMask(),
    bark: () => bark(27),
    ofuda: () => ofuda(28),
    sigil: () => sigil(29),
    cloth: () => cloth(30, [146, 132, 112]),
    ceramic: () => noiseSurface(31, [70, 86, 88], [96, 112, 112], 8, 0.03, [40, 40, 40], 256),
    leaves: () => noiseSurface(32, [38, 58, 34], [62, 84, 46], 16, 0.05, [90, 110, 60], 256),
  });
}

export type TextureSet = ReturnType<typeof paintTextures>;
