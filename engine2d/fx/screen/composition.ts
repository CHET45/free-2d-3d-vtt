import type { ScreenFilm2d, ScreenFrame2d } from './types.ts';

export const emptyScreenFrame2d = (): ScreenFrame2d => ({ labels: [], films: [], dim: 0, shake: { x: 0, y: 0 } });
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Order active instances oldest to newest; impact is a single flag, never two cancelling inversions. */
export function mergeScreenFrames2d(frames: readonly ScreenFrame2d[], viewport?: { width: number; height: number }): ScreenFrame2d {
  const result = emptyScreenFrame2d();
  let impact: ScreenFilm2d | null = null;
  for (const frame of frames) {
    result.dim = 1 - (1 - result.dim) * (1 - clamp01(frame.dim));
    result.shake.x += frame.shake.x; result.shake.y += frame.shake.y;
    for (const film of frame.films) {
      if (film.mode !== 'impact') result.films.push(film);
      else if (!impact || film.opacity > impact.opacity) impact = film;
    }
    for (const label of frame.labels) {
      if (label.kind === 'banner') result.labels = result.labels.filter((v) => v.kind !== 'banner');
      result.labels.push(label);
    }
  }
  if (impact) result.films.push(impact);
  if (viewport) {
    const limit = Math.max(0, Math.min(viewport.width, viewport.height)) * 0.02;
    result.shake.x = Math.max(-limit, Math.min(limit, result.shake.x));
    result.shake.y = Math.max(-limit, Math.min(limit, result.shake.y));
  }
  return result;
}
