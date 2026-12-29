// engine/loading/core.ts
// When the loading screen may go (pure). The page holds gates (the scene's first frame, the table's first snapshot),
// tracks the downloads it starts (models, pictures, shader warm-ups), and feeds every animation frame. Once no gate
// is held and nothing is on its way, the page runs its warm-up hooks once (compile every material of the scene); once
// those are done too, the world must settle: a second of frames without a spike in a visible page, and nothing busy (the start
// probe of the graphics settings). A gate held too long counts as open, and the whole wait has a ceiling, so a page
// that cannot connect is never stuck behind the screen.

export type LoadingStage = 'build' | 'table' | 'assets' | 'graphics' | 'settle' | 'wait' | 'done';

export interface LoadingHost {
  now(): number;
  /** A hidden page draws no frame: it settles without the calm frames. */
  visible(): boolean;
  /** Something that must end before the screen goes (the graphics probe). */
  busy?(): boolean;
  /** Those of a page that warms nothing up; absent: PACE. */
  pace?: Pace;
}

export interface LoadingState {
  /** 0..1, never going back. */
  progress: number;
  stage: LoadingStage;
  /** Downloads and warm-ups finished and started. */
  loaded: number;
  total: number;
  done: boolean;
}

export interface LoadingCore {
  /** A gate the screen waits for; the returned function opens it (once). */
  hold(name: 'build' | 'table'): () => void;
  /** A download or warm-up on its way; its failure counts as finished. Returns the same promise. */
  track<T>(p: Promise<T>): Promise<T>;
  /** Runs once when the gates are open and nothing is on its way; a promise it returns is tracked. */
  onLoaded(fn: () => unknown): void;
  /** An animation frame's timestamp (ms). */
  frame(time: number): void;
  state(): LoadingState;
  /** Ends the wait now. */
  finish(): void;
  /**
   * The page waits for the player (the workshop before a character is open): no ceiling counts meanwhile and the
   * screen stays, a backdrop under the page's own dialog. `what`: what it waits for, when it is not the player.
   */
  pause(on: boolean, what?: 'wait' | 'assets' | 'build'): void;
}

/**
 * The world has settled when the frames of the last CALM_WINDOW_MS (at least CALM_MIN_FRAMES of them) hold no spike:
 * the longest is under CALM_MS or under SPIKE times their median. Relative, so a slow machine (or software
 * rendering) that draws evenly slowly settles too; the settling stage itself ends after SETTLE_MAX_MS whatever happens.
 */
export const CALM_WINDOW_MS = 1000;
export const CALM_MIN_FRAMES = 8;
export const CALM_MS = 50;
export const SPIKE = 2.5;
export const SETTLE_MAX_MS = 15_000;
/** Quiet time before the next step, so loads started right after a gate opens are seen (ms). */
export const GRACE_MS = 300;

/** How long the screen makes sure that nothing more is on its way. */
export interface Pace {
  graceMs: number;
  /** Frames a visible page draws in that time at least: the first one after a load asks for what it needs next. */
  graceFrames: number;
  calmMs: number;
}
export const PACE: Pace = { graceMs: GRACE_MS, graceFrames: 0, calmMs: CALM_WINDOW_MS };

/**
 * A flat map has no shaders to compile, and every frame draws all there is: the first one asks for the pictures it needs, and
 * those hold the screen by themselves (track.ts).
 */
export const FLAT_PACE: Pace = { graceMs: 150, graceFrames: 2, calmMs: 300 };

/** A gate held this long counts as open (a table that never answers). */
export const GATE_MS = 20_000;
/** The screen goes after this long whatever happens. */
export const MAX_MS = 45_000;

export function createLoadingCore(host: LoadingHost): LoadingCore {
  const pace = host.pace ?? PACE;
  let pausedFor = 0;
  let pausedAt: number | null = null;
  let pausedWith: LoadingStage = 'wait';
  /** The time that counts: the page's clock without the pauses. */
  const clock = () => host.now() - pausedFor - (pausedAt === null ? 0 : host.now() - pausedAt);
  const start = clock();
  const gates = new Map<number, { name: 'build' | 'table'; at: number }>();
  let gateSeq = 0;
  let gatesHeld = 0;
  let gatesOpen = 0;
  let pending = 0;
  let total = 0;
  let finished = 0;
  const hooks: Array<() => unknown> = [];
  let loadedFired = false;
  let quietSince: number | null = null;
  let quietFrames = 0;
  /** The frames of the settling stage: the time each came and its interval. */
  let frames: Array<{ t: number; d: number }> = [];
  let settleSince: number | null = null;
  let lastFrame: number | null = null;
  let shown = 0;
  let stage: LoadingStage = 'build';
  let done = false;

  const track = <T>(p: Promise<T>): Promise<T> => {
    if (done) return p;
    total++;
    pending++;
    const end = () => {
      pending--;
      finished++;
    };
    p.then(end, end);
    return p;
  };

  const unsettle = () => {
    quietSince = null;
    settleSince = null;
    frames = [];
  };

  /** How far the frames are to telling the world has settled: 1 is settled. */
  const calm = (): number => {
    const last = frames.at(-1);
    if (!last) return 0;
    const from = last.t - pace.calmMs;
    const inSecond = frames.filter((f) => f.t >= from);
    // a slow page judges its last CALM_MIN_FRAMES frames, however long they took
    const window = inSecond.length >= CALM_MIN_FRAMES ? inSecond : frames.slice(-CALM_MIN_FRAMES);
    const covered = Math.min((last.t - frames[0].t) / pace.calmMs, frames.length / CALM_MIN_FRAMES, 1);
    if (covered < 1) return Math.min(covered, 0.99);
    const sorted = window.map((f) => f.d).sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    return sorted[sorted.length - 1] <= Math.max(CALM_MS, SPIKE * median) ? 1 : 0.99;
  };

  const openGates = (now: number) => {
    const names: Array<'build' | 'table'> = [];
    for (const g of gates.values()) if (now - g.at < GATE_MS) names.push(g.name);
    return names;
  };

  const step = () => {
    if (done || pausedAt !== null) return;
    const now = clock();
    if (now - start >= MAX_MS) {
      done = true;
      stage = 'done';
      return;
    }
    const open = openGates(now);
    if (open.length > 0) {
      stage = open.includes('build') ? 'build' : 'table';
      unsettle();
      return;
    }
    if (pending > 0) {
      stage = loadedFired ? 'graphics' : 'assets';
      unsettle();
      return;
    }
    if (quietSince === null) {
      quietSince = now;
      quietFrames = 0;
    }
    if (now - quietSince < pace.graceMs || (host.visible() && quietFrames < pace.graceFrames)) return;
    if (!loadedFired) {
      loadedFired = true;
      quietSince = null;
      stage = 'graphics';
      for (const fn of hooks) {
        try {
          const r = fn();
          if (r && typeof (r as Promise<unknown>).then === 'function') track(r as Promise<unknown>);
        } catch {
          // a failed warm-up only costs a hitch later
        }
      }
      return;
    }
    stage = 'settle';
    if (settleSince === null) settleSince = now;
    const late = now - settleSince >= SETTLE_MAX_MS;
    const settled = !host.visible() || calm() >= 1;
    if (late || (settled && !(host.busy?.() ?? false))) {
      done = true;
      stage = 'done';
    }
  };

  const progress = (): number => {
    if (done) return 1;
    const gatePart = gatesHeld === 0 ? 1 : gatesOpen / gatesHeld;
    const anyGate = stage === 'build' || stage === 'table';
    // the files a scene is built of are the way to the build itself, not a side of it
    const files = pausedAt !== null && pausedWith === 'assets';
    const assetPart = total === 0 ? (anyGate ? 0 : 1) : finished / total;
    let tail = 0;
    if (stage === 'graphics') tail = 0.3;
    if (stage === 'settle') tail = 0.4 + 0.6 * calm();
    const raw = 0.25 * gatePart + 0.5 * (anyGate && !files ? Math.min(assetPart, 0.5) : assetPart) + 0.25 * tail;
    shown = Math.min(Math.max(shown, raw), 0.99);
    return shown;
  };

  return {
    hold(name) {
      const id = ++gateSeq;
      gates.set(id, { name, at: clock() });
      gatesHeld++;
      return () => {
        if (!gates.delete(id)) return;
        gatesOpen++;
        step();
      };
    },
    track,
    onLoaded(fn) {
      if (loadedFired) return;
      hooks.push(fn);
    },
    frame(time) {
      // only frames of the settling stage count: a frame that waited on a load says nothing of the world after it
      if (stage === 'settle' && lastFrame !== null) {
        frames.push({ t: time, d: time - lastFrame });
        while (frames.length > 2 * CALM_MIN_FRAMES && frames[0].t < time - 2 * pace.calmMs) frames.shift();
      }
      lastFrame = time;
      quietFrames++;
      step();
    },
    state() {
      step();
      return { progress: progress(), stage: pausedAt !== null && !done ? pausedWith : stage, loaded: finished, total, done };
    },
    finish() {
      done = true;
      stage = 'done';
    },
    pause(on, what = 'wait') {
      if (on === (pausedAt !== null)) return;
      pausedWith = what;
      if (on) pausedAt = host.now();
      else {
        pausedFor += host.now() - (pausedAt ?? host.now());
        pausedAt = null;
        unsettle();
      }
    },
  };
}
