// Statistics of frame times for the measuring harness (`window.__perf`). Pure.

export interface FrameStats {
  /** How many frame intervals were measured. */
  frames: number;
  /** Mean, 95th percentile and longest frame interval, ms. */
  mean: number;
  p95: number;
  max: number;
}

/**
 * The value at quantile `q` (0..1, clamped) by the nearest-rank method: the smallest value with at least `q` of
 * the values at or below it. Does not reorder `values`; 0 for an empty list.
 */
export function percentile(values: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(Math.min(1, Math.max(0, q)) * sorted.length);
  return sorted[Math.max(0, rank - 1)];
}

/** Mean, p95 and max of frame intervals in ms; zeros for an empty list. */
export function summarize(times: readonly number[]): FrameStats {
  if (times.length === 0) return { frames: 0, mean: 0, p95: 0, max: 0 };
  let sum = 0;
  let max = -Infinity;
  for (const t of times) {
    sum += t;
    if (t > max) max = t;
  }
  return { frames: times.length, mean: sum / times.length, p95: percentile(times, 0.95), max };
}
