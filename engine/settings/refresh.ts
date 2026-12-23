// engine/settings/refresh.ts
// The display's refresh period, learnt from the page's own animation frames, pure. Render on demand gives a page many
// animation frames it does not draw; the interval that starts at such a frame holds no work of the page, only the
// display's refresh (or a browser's cap: Energy Saver, Low Power Mode, a 30 Hz TV). Their median is the period.
// A drawn interval can only prove the period shorter (a page drawing 144 frames a second is on a 144 Hz display); a
// slow page drawing every frame at 33 ms proves nothing about a 30 Hz display, so without idle frames 60 Hz is assumed.
// The governor (governor.ts) and the start probe (probe.ts) judge frame times against lines relative to this period:
// lowering the picture can buy frames only while frames miss the display's refreshes.

import { median } from './quality.ts';

// the lines frame times are judged by at a period live with the probe's decision (quality.ts)
export { refreshLines } from './quality.ts';

export const REFRESH_DEFAULT_MS = 1000 / 60;
/** Idle intervals kept: the most recent ones, so a display that changes (a laptop unplugged) is followed. */
export const REFRESH_SAMPLES = 120;
/** Idle (or drawn) intervals needed before they are believed. */
export const REFRESH_MIN_SAMPLES = 20;
/** A longer interval is a pause (a hidden tab, a stall), not a period. */
export const REFRESH_MAX_MS = 100;

export interface Refresh {
  /** Every animation frame: its timestamp (ms) and whether the page drew it. */
  frame(time: number, drawn: boolean): void;
  /** The display's refresh period in ms. */
  period(): number;
}

/** The nearest-rank percentile. */
function percentile(values: readonly number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
}

export function createRefresh(): Refresh {
  let prevTime: number | null = null;
  let prevDrawn = false;
  const idle: number[] = [];
  const drawn: number[] = [];
  const keep = (list: number[], v: number) => {
    list.push(v);
    if (list.length > REFRESH_SAMPLES) list.shift();
  };
  return {
    frame(time, isDrawn) {
      if (prevTime !== null) {
        const iv = time - prevTime;
        if (iv > 0 && iv <= REFRESH_MAX_MS) {
          if (!prevDrawn) keep(idle, iv);
          else if (isDrawn) keep(drawn, iv);
        }
      }
      prevTime = time;
      prevDrawn = isDrawn;
    },
    period() {
      if (idle.length >= REFRESH_MIN_SAMPLES) return median(idle);
      if (drawn.length >= REFRESH_MIN_SAMPLES) return Math.min(REFRESH_DEFAULT_MS, percentile(drawn, 0.1));
      return REFRESH_DEFAULT_MS;
    },
  };
}
