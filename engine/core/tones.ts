// The noises of a place an author names instead of bringing a file (`b.sound`): made by the page itself, a few seconds
// that run in a circle without a seam, and one drop. Pure: samples from a name and a rate, the same on every page.

import { hash32, mulberry32 } from '../../shared/rng.ts';

export const TONES = ['fire', 'water', 'wind', 'hum', 'drip'] as const;
export type ToneName = (typeof TONES)[number];
export const isTone = (s: string): s is ToneName => (TONES as readonly string[]).includes(s);

/** Samples a second: nothing of these is higher than half of it. */
export const TONE_RATE = 24_000;
/** Seconds of a circle, and of the stretch where its end runs into its beginning. */
const LONG = 8;
const SEAM = 0.5;
/** Every noise comes out as loud as the others: the mean over its length, and never over PEAK. */
const LOUD = 0.12;
const PEAK = 0.9;

const TAU = Math.PI * 2;

/** A one-pole filter: keeps what is lower than `hz`. */
function low(hz: number): (x: number) => number {
  const k = 1 - Math.exp((-TAU * hz) / TONE_RATE);
  let y = 0;
  return (x) => (y += k * (x - y));
}

/** Short events at random moments, `perSecond` of them; `draw` adds one to the samples from its start on. */
function strew(out: Float32Array, rnd: () => number, perSecond: number, draw: (at: number) => void): void {
  for (let t = 0; t < out.length; t += (-Math.log(1 - rnd()) / perSecond) * TONE_RATE) draw(Math.floor(t));
}

function raw(name: ToneName, n: number, rnd: () => number): Float32Array {
  const out = new Float32Array(n);
  const noise = () => rnd() * 2 - 1;
  /** A wave that comes round with the circle: `turns` times over LONG. */
  const swell = (i: number, turns: number, shift = 0) => Math.sin((TAU * turns * i) / (LONG * TONE_RATE) + shift);
  switch (name) {
    case 'fire': {
      const deep = low(140), soft = low(900);
      for (let i = 0; i < n; i++) {
        const x = noise();
        out[i] = deep(x) * 1.6 * (1 + 0.35 * swell(i, 5) + 0.2 * swell(i, 13, 1)) + soft(x) * 0.12;
      }
      strew(out, rnd, 11, (at) => {
        const loud = 0.15 + 0.85 * rnd() ** 4;
        const length = TONE_RATE * (0.002 + 0.012 * rnd());
        const dull = low(1500 + 4500 * rnd());
        for (let i = 0; i < length * 6 && at + i < n; i++) out[at + i] += dull(noise()) * loud * Math.exp(-i / length);
      });
      return out;
    }
    case 'water': {
      const top = low(1600), bottom = low(300);
      for (let i = 0; i < n; i++) {
        const x = noise();
        out[i] = (top(x) - bottom(x)) * 0.5 * (1 + 0.2 * swell(i, 3) + 0.15 * swell(i, 11, 2));
      }
      strew(out, rnd, 22, (at) => {
        const hz = 380 + 900 * rnd() ** 2, loud = 0.03 + 0.12 * rnd(), length = TONE_RATE * (0.015 + 0.04 * rnd());
        for (let i = 0; i < length * 5 && at + i < n; i++) out[at + i] += Math.sin((TAU * hz * i * (1 + (0.25 * i) / length / 5)) / TONE_RATE) * loud * Math.exp(-i / length) * Math.min(1, i / 60);
      });
      return out;
    }
    case 'wind': {
      // a band whose middle wanders: a resonance of two poles
      let a = 0, b = 0;
      for (let i = 0; i < n; i++) {
        const hz = 300 + 110 * swell(i, 1) + 60 * swell(i, 3, 1);
        const f = 2 * Math.sin((Math.PI * hz) / TONE_RATE);
        a += f * b;
        b += f * (noise() - a - 0.35 * b);
        out[i] = b * (0.65 + 0.25 * swell(i, 2, 2) + 0.1 * swell(i, 5));
      }
      return out;
    }
    case 'hum': {
      const soft = low(400);
      for (let i = 0; i < n; i++) {
        const t = i / TONE_RATE;
        out[i] = Math.sin(TAU * 50 * t) * 0.5 + Math.sin(TAU * 100 * t) * 0.35 + Math.sin(TAU * 150 * t) * 0.12 + Math.sin(TAU * 300 * t) * 0.03 + soft(noise()) * 0.1;
      }
      return out;
    }
    case 'drip': {
      for (const [at, loud] of [[0, 1], [0.13, 0.3], [0.24, 0.12]]) {
        for (let i = 0, j = Math.floor(at * TONE_RATE); j < n; i++, j++) {
          const t = i / TONE_RATE;
          out[j] += Math.sin(TAU * (850 + 2600 * t) * t) * loud * Math.exp(-t * 26) * Math.min(1, i / 40);
        }
      }
      return out;
    }
  }
}

/** The samples of a noise, one channel at TONE_RATE; all but the drop run in a circle. */
export function toneSamples(name: ToneName): Float32Array<ArrayBuffer> {
  const rnd = mulberry32(hash32(0x70e, TONES.indexOf(name)));
  const once = name === 'drip';
  const n = Math.round(TONE_RATE * (once ? 0.7 : LONG));
  const seam = once ? 0 : Math.round(TONE_RATE * SEAM);
  const all = raw(name, n + seam, rnd);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // where the circle closes, what comes after its end fades into its beginning, as loud all the way
    const k = i < seam ? (i / seam) * (Math.PI / 2) : Math.PI / 2;
    out[i] = all[i] * Math.sin(k) + (i < seam ? all[n + i] * Math.cos(k) : 0);
  }
  let sum = 0, top = 0;
  for (const v of out) {
    sum += v * v;
    top = Math.max(top, Math.abs(v));
  }
  const gain = Math.min(LOUD / Math.sqrt(sum / n), PEAK / top);
  for (let i = 0; i < n; i++) out[i] *= gain;
  return out;
}
