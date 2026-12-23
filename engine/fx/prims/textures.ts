// The noise behind every style and the painted patterns of discs and shells. All of them are computed from fixed
// seeds, so every screen paints the same pixels, and none needs a file or a canvas.
import * as THREE from 'three';
import { mulberry32, TileNoise } from '../../core/random.ts';

export const PATTERNS = ['sigil', 'cracks', 'ripples', 'grid', 'runes', 'flames', 'pool', 'hex', 'veil'] as const;
export type PatternName = (typeof PATTERNS)[number];

const NOISE_PX = 128;
const PATTERN_PX = 256;
const TAU = Math.PI * 2;

function dataTexture(size: number, fill: (data: Uint8Array) => void, repeat: boolean): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  fill(data);
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Tileable value noise: two independent octave sums in red and green. */
export function noiseTexture(): THREE.DataTexture {
  const a = new TileNoise(16, mulberry32(0xf0e5));
  const b = new TileNoise(8, mulberry32(0x0b5e));
  return dataTexture(NOISE_PX, (d) => {
    for (let y = 0; y < NOISE_PX; y++) {
      for (let x = 0; x < NOISE_PX; x++) {
        const i = (y * NOISE_PX + x) * 4;
        d[i] = Math.round(a.fbm((x / NOISE_PX) * 16, (y / NOISE_PX) * 16, 3) * 255);
        d[i + 1] = Math.round(b.fbm((x / NOISE_PX) * 8, (y / NOISE_PX) * 8, 3) * 255);
        d[i + 2] = 0;
        d[i + 3] = 255;
      }
    }
  }, true);
}

/** Opaque white: the pattern `plain`, and the default of every pattern uniform. */
export function whiteTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const line = (d: number, w: number): number => Math.max(0, 1 - Math.abs(d) / w);
const wrap = (v: number): number => v - Math.floor(v);

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(px - ax - vx * t, py - ay - vy * t);
}

/** Pattern value 0..1 at (u, v) in 0..1. Every one tiles except the sigil, which is a centred emblem. */
function painter(name: PatternName): (u: number, v: number) => number {
  switch (name) {
    case 'sigil': {
      const star: Array<[number, number, number, number]> = [];
      for (const start of [0, Math.PI / 6]) {
        for (let k = 0; k < 3; k++) {
          const a0 = start + (k / 3) * TAU;
          const a1 = start + ((k + 1) / 3) * TAU;
          star.push([Math.sin(a0) * 0.62, Math.cos(a0) * 0.62, Math.sin(a1) * 0.62, Math.cos(a1) * 0.62]);
        }
      }
      return (u, v) => {
        const x = u * 2 - 1;
        const y = v * 2 - 1;
        const r = Math.hypot(x, y);
        let s = Math.max(line(r - 0.94, 0.025), line(r - 0.8, 0.018), line(r - 0.64, 0.012));
        const a = Math.atan2(x, y);
        const tick = Math.abs(wrap((a / TAU) * 36) - 0.5) < 0.12 && r > 0.82 && r < 0.92 ? 0.8 : 0;
        s = Math.max(s, tick);
        for (const [ax, ay, bx, by] of star) s = Math.max(s, line(segmentDistance(x, y, ax, ay, bx, by), 0.014));
        return r > 1 ? 0 : s;
      };
    }
    case 'cracks': {
      const rnd = mulberry32(0xc7ac);
      const pts = Array.from({ length: 18 }, () => [rnd(), rnd()] as const);
      return (u, v) => {
        let f1 = 9;
        let f2 = 9;
        for (const [px, py] of pts) {
          for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
              const d = Math.hypot(u - px - ox, v - py - oy);
              if (d < f1) {
                f2 = f1;
                f1 = d;
              } else if (d < f2) f2 = d;
            }
          }
        }
        return line(f2 - f1, 0.018);
      };
    }
    case 'ripples':
      return (u, v) => {
        const r = Math.hypot(u - 0.5, v - 0.5);
        return Math.pow(0.5 + 0.5 * Math.cos(r * TAU * 8), 6) * (r < 0.5 ? 1 : 0.4);
      };
    case 'grid':
      return (u, v) => Math.max(line(wrap(u * 8 + 0.5) - 0.5, 0.06), line(wrap(v * 8 + 0.5) - 0.5, 0.06));
    case 'runes': {
      const rnd = mulberry32(0x5e1f);
      const cells = Array.from({ length: 64 }, () => Array.from({ length: 3 }, () => [rnd(), rnd(), rnd(), rnd()] as const));
      return (u, v) => {
        const cx = Math.floor(u * 8);
        const cy = Math.floor(v * 8);
        const x = u * 8 - cx;
        const y = v * 8 - cy;
        let s = 0;
        for (const [ax, ay, bx, by] of cells[cy * 8 + cx]) {
          s = Math.max(s, line(segmentDistance(x, y, 0.2 + ax * 0.6, 0.2 + ay * 0.6, 0.2 + bx * 0.6, 0.2 + by * 0.6), 0.07));
        }
        return s;
      };
    }
    case 'flames': {
      const n = new TileNoise(8, mulberry32(0xf1a3));
      return (u, v) => {
        const f = n.fbm(u * 8, v * 4, 4);
        return Math.min(1, Math.max(0, (f - 0.42) * 4)) * (0.4 + 0.6 * v);
      };
    }
    case 'pool': {
      const n = new TileNoise(6, mulberry32(0x9001));
      return (u, v) => Math.min(1, Math.max(0, (n.fbm(u * 6, v * 6, 4) - 0.38) * 5));
    }
    case 'hex':
      return (u, v) => {
        // a hexagon grid: the distance to the nearest centre of two offset lattices gives the cell edge
        const s = 6;
        const x = u * s;
        const y = v * s * 1.1547;
        const ax = x - Math.floor(x) - 0.5;
        const ay = y - Math.floor(y) - 0.5;
        const bx = wrap(x + 0.5) - 0.5;
        const by = wrap(y + 0.5) - 0.5;
        const hexDist = (px: number, py: number): number => Math.max(Math.abs(px) * 0.866 + Math.abs(py) * 0.5, Math.abs(py));
        const da = hexDist(ax, ay);
        const db = hexDist(bx, by);
        return line(Math.abs(da - db), 0.04);
      };
    case 'veil': {
      const n = new TileNoise(4, mulberry32(0x7e11));
      return (u, v) => 0.5 + 0.5 * Math.sin(u * TAU * 6 + n.fbm(u * 4, v * 4, 3) * 6);
    }
  }
}

/** White with the pattern in the alpha channel; shaders read `.a`. */
export function patternTexture(name: PatternName): THREE.DataTexture {
  const paint = painter(name);
  return dataTexture(PATTERN_PX, (d) => {
    for (let y = 0; y < PATTERN_PX; y++) {
      for (let x = 0; x < PATTERN_PX; x++) {
        const i = (y * PATTERN_PX + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = 255;
        d[i + 3] = Math.round(Math.min(1, Math.max(0, paint((x + 0.5) / PATTERN_PX, (y + 0.5) / PATTERN_PX))) * 255);
      }
    }
  }, name !== 'sigil');
}
