export { mulberry32 } from '../../shared/rng.ts';

export function range(rnd: () => number, min: number, max: number): number {
  return min + (max - min) * rnd();
}

/** Tileable 2D value noise; the lattice wraps every `px` x `py` units. */
export class TileNoise {
  private readonly grid: Float32Array;
  private readonly px: number;
  private readonly py: number;

  constructor(px: number, rnd: () => number, py = px) {
    this.px = px;
    this.py = py;
    this.grid = new Float32Array(px * py);
    for (let i = 0; i < this.grid.length; i++) this.grid[i] = rnd();
  }

  sample(x: number, y: number): number {
    const { px, py } = this;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const x0 = ((xi % px) + px) % px;
    const y0 = ((yi % py) + py) % py;
    const x1 = (x0 + 1) % px;
    const y1 = (y0 + 1) % py;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const g = this.grid;
    const a = g[y0 * px + x0] + (g[y0 * px + x1] - g[y0 * px + x0]) * sx;
    const b = g[y1 * px + x0] + (g[y1 * px + x1] - g[y1 * px + x0]) * sx;
    return a + (b - a) * sy;
  }

  fbm(x: number, y: number, octaves = 4): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += this.sample(x * freq, y * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  }
}

/** Non-tiling smooth noise for terrain and scattering. */
export function hashNoise(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export function smoothNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hashNoise(xi, yi) + (hashNoise(xi + 1, yi) - hashNoise(xi, yi)) * sx;
  const b = hashNoise(xi, yi + 1) + (hashNoise(xi + 1, yi + 1) - hashNoise(xi, yi + 1)) * sx;
  return a + (b - a) * sy;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
