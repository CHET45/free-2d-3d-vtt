import type { CodeEnv2d, CodeFx2d, Frame2d, Paint2d, Point2d, Pose2d } from './types.ts';

export const TAU = Math.PI * 2;
export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
export const smooth = (v: number): number => { const k = clamp01(v); return k * k * (3 - 2 * k); };
export const emptyFrame = (): Frame2d => ({ under: [], over: [], poses: [] });
export const at = (p: Point2d, x: number, z: number): Point2d => ({ x: p.x + x, z: p.z + z });
export const polar = (p: Point2d, r: number, a: number): Point2d => at(p, Math.cos(a) * r, Math.sin(a) * r);
export const pose = (id: string): Pose2d => ({ id, offset: { x: 0, z: 0 }, rotation: 0, scale: 1, opacity: 1, hideChrome: false });

export function envelope(t: number, life: number, rise: number, fade: number): number {
  return (rise > 0 ? smooth(t / rise) : 1) * (Number.isFinite(life) && fade > 0 ? smooth((life - t) / fade) : 1);
}

export function circle(p: Point2d, radius: number, width: number, color: string, alpha: number): Paint2d {
  return { kind: 'arc', at: { ...p }, radius, start: 0, end: TAU, width, color, alpha };
}

export function line(points: Point2d[], width: number, color: string, alpha: number, tag?: string): Paint2d {
  return { kind: 'path', points, width, color, alpha, tag };
}

/** Time clipping is shared by every effect; no stale draw data or token pose survives expiry. */
export function sampler(env: CodeEnv2d, sample: (t: number) => Frame2d): CodeFx2d {
  return {
    sample(t) {
      if (!Number.isFinite(t) || t < 0 || !(t < env.life)) return emptyFrame();
      const frame = sample(t);
      frame.under = frame.under.filter((p) => p.alpha > 1e-6);
      frame.over = frame.over.filter((p) => p.alpha > 1e-6);
      return frame;
    },
  };
}

export function direction(from: Point2d, to: Point2d, facing = 0): Point2d {
  const d = Math.hypot(to.x - from.x, to.z - from.z);
  return d > 1e-8 ? { x: (to.x - from.x) / d, z: (to.z - from.z) / d } : { x: Math.sin(facing), z: Math.cos(facing) };
}
