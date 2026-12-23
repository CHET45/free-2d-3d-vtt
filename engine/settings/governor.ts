// engine/settings/governor.ts
// The frame-time governor, pure: on sustained slow frames it lowers the picture one rung at a time — the scene's
// internal resolution first, then shadows, particles and decorative animation — and gives it back slowly when frames
// are cheap. It works under the player's choice (the ceiling, the settings of control.ts) and never above it.
//
// What it measures: the time between two animation frames that were both drawn. Render on demand draws nothing on an
// idle page, so the governor sees nothing there and asks for nothing: it has no timer and no frame hook, the page
// tells it each animation frame whether it drew (`frame(time, drawn)`). Not measured:
//   - the first GOV_BURST_SKIP intervals of every burst of drawing: they carry the burst's own work (a fresh shadow
//     pass, uploads, the first draw of a part coming into view), not the steady cost of a frame;
//   - an interval over GOV_MAX_INTERVAL_MS (a hidden tab, a paused debugger), which also starts a new burst;
//   - the GOV_SETTLE frames right after a step (shader compiles, a new shadow map).
// The frames it does not draw tell it the display's refresh period (refresh.ts), and the lines are relative to it:
// lowering the picture buys frames only while frames miss the display's refreshes. On a display capped at 30 Hz,
// 33 ms frames are what the display allows: cheap, never a reason to step down.
//
// Sustained: the median of a window of GOV_WINDOW measured frames, which ignores up to half of them as hitches.
// Windows do not overlap and gather across bursts, but a sample older than GOV_SAMPLE_AGE_MS is dropped: a window is
// one stretch of play, not a collage of minutes.
//   - Median over the slow line (max(26 ms, 1.5 refresh periods): most frames miss a refresh): one rung down.
//   - Median at most the cheap line (max(18 ms, 1.1 periods): frames keep up) for GOV_RESTORE_WINDOWS windows in a
//     row, and at least GOV_RESTORE_WAIT_MS since the last step: one rung up. A rung given back and lost again within
//     GOV_FLAP_WINDOWS windows doubles its wait, up to GOV_BACKOFF_MAX_MS: a page on the edge tries again rarely.
//   - In between: the level holds.
//   - Lowering that gained nothing: before the decor rung (or at the bottom when the choice has decor off), frames still
//     not faster by GOV_NO_GAIN than when the descent began mean the slowness is not the picture's (a busy machine, a
//     cap the governor could not see). Everything comes back and the governor stands down for GOV_STAND_DOWN_MS, twice
//     as long each time, up to GOV_STAND_DOWN_MAX_MS (a new choice of the player does not end a stand-down). Judged
//     before decor goes, so a page never ends at the bottom with nothing drawing to judge it by.
// A new ceiling (the player's choice, the probe, a script's settings) starts over from level 0.

import type { QualityControl } from './control.ts';
import { DENSITIES, SCALES, median, sameSettings, type QualitySettings } from './quality.ts';
import { createRefresh, refreshLines } from './refresh.ts';

/** Measured frames per decision. At 25-30 frames a second about 2 s of drawing, at 60 one second. */
export const GOV_WINDOW = 60;
/**
 * The slow line's floor (under about 38 frames a second). 26, not 25: 25 ms is a whole number of refreshes at 120
 * and 240 Hz, where a page drawing at exactly 40 frames a second would step by jitter.
 */
export const GOV_LOWER_MS = 26;
/** The cheap line's floor. The probe's PROBE_FAST_MS: a 60 Hz display keeps up. */
export const GOV_RESTORE_MS = 18;
/** Cheap windows in a row before one rung comes back. */
export const GOV_RESTORE_WINDOWS = 3;
/** Least time since the last step before a rung comes back. */
export const GOV_RESTORE_WAIT_MS = 10_000;
/** A rung lost again within this many windows after it came back doubles its wait. */
export const GOV_FLAP_WINDOWS = 3;
export const GOV_BACKOFF_MAX_MS = 300_000;
/** Drawn frames not measured after a step. */
export const GOV_SETTLE = 10;
/** Intervals not measured at the start of every burst of drawing. */
export const GOV_BURST_SKIP = 2;
/** A measured frame older than this is dropped from the window. */
export const GOV_SAMPLE_AGE_MS = 25_000;
/** A longer interval between two drawn frames is no frame time. */
export const GOV_MAX_INTERVAL_MS = 1000;
/** Before the decor rung, the median must have fallen under this share of the median that started the descent. */
export const GOV_NO_GAIN = 0.85;
export const GOV_STAND_DOWN_MS = 120_000;
export const GOV_STAND_DOWN_MAX_MS = 960_000;
/** The internal resolution never goes under this, nor more than two of the panel's steps under the ceiling. */
export const GOV_MIN_SCALE = 0.5;
const SCALE_RUNGS = 2;

/**
 * The rungs for a ceiling, each the whole lowering at that level (rung k is level k + 1): two steps of the scene's
 * resolution, shadows to «only large», shadows off, the particles at the panel's next density at or under half
 * (1 → 0.5, 0.75 → 0.25), decorative animation off. A rung the ceiling
 * is already at or under is left out.
 */
export function ladder(c: QualitySettings): Array<Partial<QualitySettings>> {
  const out: Array<Partial<QualitySettings>> = [];
  let now: Partial<QualitySettings> = {};
  const push = (p: Partial<QualitySettings>) => {
    now = { ...now, ...p };
    out.push(now);
  };
  const scales = [...SCALES].sort((a, b) => b - a).filter((v) => v < c.scale && v >= GOV_MIN_SCALE).slice(0, SCALE_RUNGS);
  for (const scale of scales) push({ scale });
  if (c.shadows === 'all') push({ shadows: 'large' });
  if (c.shadows !== 'off') push({ shadows: 'off' });
  const half = Math.max(DENSITIES[0], ...DENSITIES.filter((d) => d <= c.particles / 2));
  if (half < c.particles) push({ particles: half });
  if (c.decor) push({ decor: false });
  return out;
}

export interface GovernorHost {
  /** The settings the player chose (or the automatic choice, or a script's): the ceiling. */
  ceiling(): QualitySettings;
  /** Lowers the settings in force under the ceiling; null gives the ceiling back. */
  lower(patch: Partial<QualitySettings> | null): void;
  /** Whether the governor may work now: its switch on, no probe running, no script's settings, the page started. */
  active(): boolean;
  /** Whether a lowering is in force: the host may drop it by itself (the switch turned off and on while idle). */
  isLowered(): boolean;
}

export interface Governor {
  /** Every animation frame: its timestamp (ms) and whether the loop drew it. */
  frame(time: number, drawn: boolean): void;
  /** Rungs lowered now. */
  level(): number;
  /** The display's refresh period learnt from the frames (ms); the probe judges by it too. */
  period(): number;
  /** Forgets everything measured and decided (the host has given the ceiling back or will). */
  reset(): void;
}

export function createGovernor(host: GovernorHost): Governor {
  let level = 0;
  let ceiling: QualitySettings | null = null;
  let rungs: Array<Partial<QualitySettings>> = [];
  /** Measured frames: when, and how long. */
  let samples: Array<{ at: number; ms: number }> = [];
  /** The timestamp of the last animation frame, when it was drawn. */
  let prev: number | null = null;
  /** Drawn frames in the burst so far. */
  let run = 0;
  const refresh = createRefresh();
  let settle = 0;
  let cheap = 0;
  let lastStep = -Infinity;
  /** The median that started the descent from level 0. */
  let trigger: number | null = null;
  /** The level a rung was last given back from, and the windows measured since. */
  let restoredFrom = -1;
  let sinceRestore = Infinity;
  /** The wait before level i + 1 comes back to level i. */
  let waits: number[] = [];
  let standDown = GOV_STAND_DOWN_MS;
  let downUntil = -Infinity;

  const startOver = () => {
    level = 0;
    samples = [];
    cheap = 0;
    settle = 0;
    trigger = null;
    restoredFrom = -1;
    sinceRestore = Infinity;
    waits = [];
  };
  const waitFor = (i: number) => waits[i] ?? GOV_RESTORE_WAIT_MS;
  const step = (next: number, time: number) => {
    level = next;
    lastStep = time;
    settle = GOV_SETTLE;
    samples = [];
    cheap = 0;
    host.lower(level === 0 ? null : rungs[level - 1]);
  };

  function decide(m: number, time: number): void {
    sinceRestore++;
    const { slow, cheap: cheapLine } = refreshLines(refresh.period(), GOV_LOWER_MS, GOV_RESTORE_MS);
    if (m > slow) {
      cheap = 0;
      // the decor rung is the last one: whether lowering gained anything is judged before it, while the page still draws
      const judgeAt = ceiling?.decor ? rungs.length - 1 : rungs.length;
      if (level > 0 && level >= judgeAt && trigger !== null && m > trigger * GOV_NO_GAIN) {
        downUntil = time + standDown;
        standDown = Math.min(GOV_STAND_DOWN_MAX_MS, standDown * 2);
        trigger = null;
        step(0, time);
        return;
      }
      if (level < rungs.length) {
        if (restoredFrom === level + 1 && sinceRestore <= GOV_FLAP_WINDOWS) {
          waits[level] = Math.min(GOV_BACKOFF_MAX_MS, waitFor(level) * 2);
        }
        restoredFrom = -1;
        if (level === 0) trigger = m;
        step(level + 1, time);
      }
      return;
    }
    if (m <= cheapLine) {
      cheap++;
      if (level > 0 && cheap >= GOV_RESTORE_WINDOWS && time - lastStep >= waitFor(level - 1)) {
        restoredFrom = level;
        sinceRestore = 0;
        step(level - 1, time);
        if (level === 0) trigger = null;
      }
      return;
    }
    cheap = 0;
  }

  return {
    level: () => level,
    period: () => refresh.period(),
    reset() {
      startOver();
      ceiling = null;
    },
    frame(time, drawn) {
      refresh.frame(time, drawn);
      if (!drawn) {
        prev = null;
        run = 0;
        return;
      }
      let interval = prev === null ? null : time - prev;
      prev = time;
      if (interval !== null && !(interval > 0 && interval <= GOV_MAX_INTERVAL_MS)) {
        // a pause, not a frame: what follows is a new burst
        interval = null;
        run = 0;
      }
      run++;
      if (!host.active()) {
        if (level > 0) host.lower(null);
        startOver();
        ceiling = null;
        return;
      }
      const c = host.ceiling();
      if (ceiling === null || !sameSettings(c, ceiling)) {
        const changed = ceiling !== null;
        if (level > 0) host.lower(null);
        startOver();
        ceiling = { ...c };
        rungs = ladder(ceiling);
        // a new choice is drawn with new settings: let them settle; the first frame after a start only takes the ceiling
        if (changed) settle = GOV_SETTLE;
        return;
      }
      if (level > 0 && !host.isLowered()) {
        // the lowering was dropped without a frame in between (no drawn frame saw the governor inactive)
        startOver();
        settle = GOV_SETTLE;
        return;
      }
      if (settle > 0) {
        settle--;
        return;
      }
      if (time < downUntil) return;
      // the first intervals of a burst carry its own work
      if (interval === null || run <= 1 + GOV_BURST_SKIP) return;
      samples.push({ at: time, ms: interval });
      while (samples.length && samples[0].at < time - GOV_SAMPLE_AGE_MS) samples.shift();
      if (samples.length < GOV_WINDOW) return;
      const m = median(samples.map((x) => x.ms));
      samples = [];
      decide(m, time);
    },
  };
}

export interface GovernedPage {
  /** The page has started and the table has its first snapshot (the probe's gate opened). */
  started(): boolean;
  /** The start probe is waiting or measuring: it sets the presets itself. */
  probing(): boolean;
  /** The page allows it at all (false on ?debug pages until a script turns it on). */
  allowed(): boolean;
}

/**
 * The governor of a page's graphics settings: its ceiling is the choice, its lowering goes under it, and it works only
 * while the player's switch is on, no script's settings are drawn, the page has started and no probe runs.
 */
export function governQuality(q: QualityControl, page: GovernedPage): Governor {
  return createGovernor({
    ceiling: () => q.chosen(),
    lower: (patch) => q.lower(patch),
    active: () => page.allowed() && page.started() && !page.probing() && q.governor() && !q.info().transient,
    isLowered: () => q.lowered() !== null,
  });
}
