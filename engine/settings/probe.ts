// engine/settings/probe.ts
// The short frame-time probe that picks the start preset in automatic mode. It runs on the loaded scene, in the
// visible tab only: a hidden page draws nothing and would measure nothing, so the probe waits until the page is shown.
// It forces a frame on every animation frame while it measures (warm-up frames first, then the measured ones) and
// asks for none otherwise. A manual choice stops it and is never touched. A page hidden in the middle, or frames that
// stop arriving, put the first guess back; the probe runs again when the page is shown. Hopeless frames (quality.ts
// `hopelessRun`: a few in a row far over the slow line, as where the browser draws without the video card) end the
// measurement of a preset at once, and the decision then goes straight to the lowest preset.

import type { QualityControl } from './control.ts';
import { PROBE_FRAMES, PROBE_HOPELESS_RUN, PROBE_WARMUP, decideProbe, hopelessRun, median, type PresetId } from './quality.ts';

export interface ProbeHost {
  visible(): boolean;
  onVisibility(fn: () => void): () => void;
  addFrame(hooks: { tick(dt: number, time: number): boolean }): () => void;
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** The display's refresh period (ms) the frame times are judged at (refresh.ts); 60 Hz when absent. */
  period?(): number;
}

export interface Probe {
  /** Runs the probe after `delayMs` of a visible page (automatic mode only). */
  start(delayMs?: number): void;
  stop(): void;
  /** Waiting for its moment or measuring. */
  running(): boolean;
}

/** No frame for this long while measuring ends the probe: the page's frames stopped. */
const WATCHDOG_MS = 1000;
/** Pause after the page is shown again or the player asks for the automatic choice. */
const AGAIN_MS = 400;

export function createProbe(host: ProbeHost, control: QualityControl): Probe {
  let wanted = false;
  /** Frames stopped: run again the next time the page is shown. */
  let retry = false;
  let delay: unknown = null;
  let watchdog: unknown = null;
  let offFrame: (() => void) | null = null;
  let guess: PresetId = 'high';
  let preset: PresetId = 'high';
  let history: Array<{ preset: PresetId; ms: number }> = [];
  let count = 0;
  let last: number | null = null;
  let times: number[] = [];
  /** Every interval of the preset measured now, warm-up included: the hopeless run reads them. */
  let intervals: number[] = [];

  const clearTimers = () => {
    if (delay !== null) host.clearTimeout(delay);
    if (watchdog !== null) host.clearTimeout(watchdog);
    delay = watchdog = null;
  };
  const unhook = () => {
    offFrame?.();
    offFrame = null;
  };
  /** Stops measuring; `restore` puts the first guess back (nothing was decided). */
  const halt = (restore: boolean) => {
    const measuring = offFrame !== null;
    unhook();
    clearTimers();
    if (restore && measuring) control.tryPreset(guess);
  };
  const finish = () => {
    wanted = false;
    halt(false);
  };

  const armWatchdog = () => {
    if (watchdog !== null) host.clearTimeout(watchdog);
    watchdog = host.setTimeout(() => {
      watchdog = null;
      wanted = false;
      retry = true;
      halt(true);
    }, WATCHDOG_MS);
  };

  function measure(p: PresetId): void {
    preset = p;
    count = 0;
    last = null;
    times = [];
    intervals = [];
    control.tryPreset(p);
    unhook();
    offFrame = host.addFrame({ tick });
    armWatchdog();
  }

  function tick(_dt: number, time: number): boolean {
    if (control.autoPreset() === null) {
      finish();
      return false;
    }
    if (last !== null) intervals.push(time - last);
    if (count >= PROBE_WARMUP && last !== null) times.push(time - last);
    count++;
    last = time;
    armWatchdog();
    const period = host.period?.();
    const hopeless = hopelessRun(intervals, period);
    if (!hopeless && times.length < PROBE_FRAMES) return true;
    history.push({ preset, ms: median(hopeless ? intervals.slice(-PROBE_HOPELESS_RUN) : times) });
    const next = decideProbe(history, period);
    if (next.done) {
      finish();
      control.probed(next.preset);
    } else {
      measure(next.preset);
    }
    return true;
  }

  function begin(): void {
    delay = null;
    if (!wanted) return;
    const start = control.autoPreset();
    if (start === null) {
      finish();
      return;
    }
    if (!host.visible()) return;
    guess = start;
    history = [];
    measure(start);
  }

  function schedule(ms: number): void {
    if (delay !== null) host.clearTimeout(delay);
    delay = host.setTimeout(begin, ms);
  }

  host.onVisibility(() => {
    if (!host.visible()) {
      // hidden: whatever was measured is void; the first guess comes back
      if (offFrame !== null) halt(true);
      else clearTimers();
      return;
    }
    if (retry && !wanted && control.autoPreset() !== null) {
      retry = false;
      wanted = true;
    }
    if (wanted && offFrame === null) schedule(AGAIN_MS);
  });
  control.onChange(() => {
    if (wanted && control.autoPreset() === null) finish();
  });
  control.onAuto(() => start(AGAIN_MS));

  function start(ms = 0): void {
    if (control.autoPreset() === null) return;
    halt(true);
    wanted = true;
    retry = false;
    if (host.visible()) schedule(ms);
  }

  return {
    start,
    stop() {
      wanted = false;
      retry = false;
      halt(true);
    },
    running: () => wanted,
  };
}

export interface ProbeGate {
  /** A part of the page that still adds what will be played (the table until its first snapshot) holds the probe back. Returns the release; a second call does nothing. */
  hold(): () => void;
  /** The page has finished starting: the probe may open once nothing holds it. */
  ready(): void;
}

/** Calls `open` once: after `ready()`, when every hold is released. Holds after it opened change nothing. */
export function createProbeGate(open: () => void): ProbeGate {
  let holds = 0;
  let started = false;
  let opened = false;
  const tryOpen = () => {
    if (opened || !started || holds > 0) return;
    opened = true;
    open();
  };
  return {
    hold() {
      if (opened) return () => {};
      holds++;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        holds--;
        tryOpen();
      };
    },
    ready() {
      started = true;
      tryOpen();
    },
  };
}
