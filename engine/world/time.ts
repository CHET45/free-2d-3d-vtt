// The time of day of a page: the scene's own (`SceneDef.lighting`) until the GM chooses another. A change runs as three
// weights, how much of the day, the dusk and the night the light holds now, so a change broken off by another goes on
// from where it stood. What depends on the time (the lights, the sky, the figurines) sums its values by the weights.
//
// The sun stands elsewhere at another time, and its shadows are cached maps (sun-shadows.ts): the direction changes
// once, in the middle of the change, while the sun is dimmed to nothing, so nobody sees the shadows jump.

export type LightPreset = 'day' | 'dusk' | 'night';

export const TIMES: readonly LightPreset[] = ['day', 'dusk', 'night'];

export interface TimeMix {
  /** Sum to 1. */
  readonly weights: Readonly<Record<LightPreset, number>>;
  /** 0..1: how much of the sun shines; below 1 only while it moves to another place. */
  readonly sun: number;
  /** The time whose sun direction holds. */
  readonly aimed: LightPreset;
}

/** The value of a mix: its share of each time's. */
export function mixed(mix: TimeMix, of: (time: LightPreset) => number): number {
  let sum = 0;
  for (const t of TIMES) if (mix.weights[t] > 0) sum += mix.weights[t] * of(t);
  return sum;
}

export interface TimeOfDay {
  /** The time now; during a change, the one it runs to. */
  readonly time: LightPreset;
  readonly mix: TimeMix;
  /** null: the scene's own. `seconds` 0 changes at once. */
  set(time: LightPreset | null, seconds: number): void;
  /** One frame of a change; false when none runs. */
  step(dt: number): boolean;
  /** Called with every new mix, in the order added; returns the removal. */
  onMix(fn: (mix: TimeMix) => void): () => void;
}

export function createTimeOfDay(own: LightPreset): TimeOfDay {
  const pure = (t: LightPreset): Record<LightPreset, number> => ({ day: Number(t === 'day'), dusk: Number(t === 'dusk'), night: Number(t === 'night') });
  const heard = new Set<(mix: TimeMix) => void>();
  let time = own;
  let mix: TimeMix = { weights: pure(own), sun: 1, aimed: own };
  let run: { from: TimeMix; seconds: number; at: number } | null = null;

  const tell = (next: TimeMix): void => {
    mix = next;
    for (const fn of heard) fn(next);
  };

  return {
    get time() {
      return time;
    },
    get mix() {
      return mix;
    },
    set(next, seconds) {
      const to = next ?? own;
      if (to === time) return;
      time = to;
      if (seconds > 0) {
        run = { from: mix, seconds, at: 0 };
        return;
      }
      run = null;
      tell({ weights: pure(to), sun: 1, aimed: to });
    },
    step(dt) {
      if (run === null) return false;
      run.at += dt / run.seconds;
      const { from, at } = run;
      if (at >= 1) {
        run = null;
        tell({ weights: pure(time), sun: 1, aimed: time });
        return true;
      }
      const k = at * at * (3 - 2 * at);
      const to = pure(time);
      const weights = pure(time);
      for (const t of TIMES) weights[t] = from.weights[t] + (to[t] - from.weights[t]) * k;
      const turned = from.aimed === time;
      const sun = turned ? from.sun + (1 - from.sun) * k : k < 0.5 ? from.sun * (1 - 2 * k) : 2 * k - 1;
      tell({ weights, sun, aimed: turned || k >= 0.5 ? time : from.aimed });
      return true;
    },
    onMix(fn) {
      heard.add(fn);
      return () => void heard.delete(fn);
    },
  };
}
