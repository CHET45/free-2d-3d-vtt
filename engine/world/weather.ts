// The weather of a page: clear until the GM chooses otherwise. A change runs over a few seconds, from wherever a change
// broken off by it stood. What the weather touches reads the mix: the lights (`dull`), the sky (`grey`), the haze (`mist`,
// `hazeFor`) and what falls (precipitation.ts). The haze grows with the distance to what the camera looks at, so a table
// seen from far above is no greyer than one seen from close by.

import type { Weather } from '../../shared/model.ts';

export interface WeatherMix {
  /** 0..1: how much of the sun the clouds take. */
  readonly dull: number;
  /** 0..1: how far the sky goes to grey. */
  readonly grey: number;
  /** The thickness of the haze: its share at the distance the camera looks at, roughly. 0: none. */
  readonly mist: number;
  /** 0..1: how much of the rain, of the snow falls. */
  readonly rain: number;
  readonly snow: number;
}

export const WEATHER_OF: Readonly<Record<Weather, WeatherMix>> = {
  clear: { dull: 0, grey: 0, mist: 0, rain: 0, snow: 0 },
  rain: { dull: 0.6, grey: 0.75, mist: 0.16, rain: 1, snow: 0 },
  snow: { dull: 0.4, grey: 0.6, mist: 0.2, rain: 0, snow: 1 },
  haze: { dull: 0.45, grey: 0.6, mist: 0.5, rain: 0, snow: 0 },
};

const KEYS = ['dull', 'grey', 'mist', 'rain', 'snow'] as const;

export interface WeatherState {
  readonly mix: WeatherMix;
  /** `seconds` 0 changes at once. True when the mix changes, now or over the next frames. */
  set(weather: Weather, seconds: number): boolean;
  /** One frame of a change; false when none runs. */
  step(dt: number): boolean;
}

export function createWeather(): WeatherState {
  let now: Weather = 'clear';
  let mix = WEATHER_OF.clear;
  let run: { from: WeatherMix; seconds: number; at: number } | null = null;
  return {
    get mix() {
      return mix;
    },
    set(weather, seconds) {
      if (weather === now) return false;
      now = weather;
      run = seconds > 0 ? { from: mix, seconds, at: 0 } : null;
      if (run === null) mix = WEATHER_OF[now];
      return true;
    },
    step(dt) {
      if (run === null) return false;
      run.at += dt;
      const k = Math.min(1, run.at / run.seconds);
      const to = WEATHER_OF[now];
      const next = { ...to };
      for (const key of KEYS) next[key] = run.from[key] + (to[key] - run.from[key]) * k;
      mix = k === 1 ? to : next;
      if (k === 1) run = null;
      return true;
    },
  };
}

/** Closer than this the camera counts as this far, metres: a haze must not close in on a room seen from inside. */
const HAZE_NEAREST_M = 14;
/** Where a haze of the weather begins, as a share of its end, in a scene without one of its own. */
const HAZE_NEAR = 0.2;

export interface Haze { near: number; far: number }

/**
 * The haze at this thickness, `focus` metres from the camera to what it looks at: the scene's own (null: it has none),
 * drawn closer as the weather thickens. null: no haze at all.
 */
export function hazeFor(own: Haze | null, mist: number, focus: number): Haze | null {
  if (mist <= 0) return own;
  const far = Math.max(HAZE_NEAREST_M, focus) / mist;
  if (own === null) return { near: far * HAZE_NEAR, far };
  return far >= own.far ? own : { near: (own.near * far) / own.far, far };
}
