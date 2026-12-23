// The measuring harness behind `window.__perf` (installed by `install.ts` under `?debug` only): runs a script of
// named steps on the page and measures each one. Pure: everything it touches comes through `PerfHost`, so tests
// drive it with a fake clock and a fake render loop.
//
// How a frame is measured. The page's loop (engine/app.ts) draws only when something asks for it (the camera
// moved, `markDirty`, an active effect, a ticking hook). A measured step therefore forces a redraw on every
// animation frame: its own requestAnimationFrame callback moves the camera or the object if the step moves
// anything, then calls `host.force()` (= `ctx.markDirty()`), so the loop draws that frame whether or not anything
// changed. The frame time is the interval between two consecutive animation-frame timestamps, which is what the
// screen shows; a step of N frames records N intervals. Draw calls and triangles come from `renderer.info` of
// the latest draw, and the step keeps the highest seen (the heaviest frame).
//
// How render on demand is proved. After the forced part the step stops forcing, lets the page settle
// (`settle` ms, default 300: camera damping, the tail of an effect) and then counts the frames the loop really
// drew (`renderer.info.render.frame`) over `idle` ms (default 1000): `idleFps`. With nothing moving it must be 0.
//
// Why a hidden page is refused. A hidden tab, or the desktop app's browser pane while it is hidden, runs no
// animation frames, or throttles them; numbers taken there are fake. The run checks `document.visibilityState`
// before it starts and on every frame, listens for `visibilitychange` for the whole run (a page hidden and shown
// again between two frames would otherwise pass as one long frame), and a watchdog stops it when no frame comes
// for a second.
//
// Why the draws are counted. Animation frames can keep running while the page draws nothing (a lost WebGL
// context, a frame hook that throws every frame); the intervals would then look clean. Every measured step
// compares the draws the renderer made (`renderer.info.render.frame`) with the frames it forced and fails when
// more than 2 % (at least one) are missing.

import { orbitViews, overviewView, walkViews, type Box, type Vec3, type View } from './paths.ts';
import { summarize } from './stats.ts';

export type { Box, Vec3, View } from './paths.ts';

/** What the harness needs of the page. */
export interface PerfHost {
  /** `document.visibilityState`. */
  visibility(): string;
  /** Listens for `visibilitychange`; returns a function that stops listening. */
  onVisibility(cb: () => void): () => void;
  /** requestAnimationFrame. */
  frame(cb: (now: number) => void): void;
  /** setTimeout; returns a function that cancels it. */
  timeout(ms: number, cb: () => void): () => void;
  /** Draw calls and triangles of the latest draw, and how many draws the page has made since it loaded. */
  info(): { calls: number; triangles: number; frames: number };
  /** Ask the loop to draw the next frame. */
  force(): void;
  getView(): View;
  /** Put the camera there at once. */
  setView(v: View): void;
  /** What is built, for the overview. */
  box(): Box;
  /** Vertical field of view in degrees, and width over height. */
  fov(): number;
  aspect(): number;
  /** Height of the standable ground under a point, or null. */
  ground(p: Vec3): number | null;
  /** The walk of a script that names no points. */
  walkPoints(): Vec3[];
  /** Sets a switch of the scene menu; returns its value before, or undefined for an unknown id. */
  toggle(id: string, on: boolean): boolean | undefined;
  toggles(): Record<string, boolean>;
  /** Draws the page at a graphics preset (low, medium, high) without keeping it; null takes that away. False for an unknown id. */
  preset?(id: string | null): boolean;
  /** Plays an ability (by id or as an object) from figurine `at` on `targets`; resolves with its length in seconds once it is on screen. */
  ability?(o: { id: unknown; at?: string; targets?: string[] }): Promise<{ duration: number }>;
  stopAbility?(): void;
  /** Takes hold of an object of the scene to move it; null when there is none by that id. */
  grab?(id: string): { move(offset: Vec3): void; release(): void } | null;
  /** The page the numbers belong to, for the report. */
  meta(): PerfMeta;
}

export interface PerfMeta {
  scene: string;
  width: number;
  height: number;
  dpr: number;
  gpu: string | null;
}

/** Fields every measured step takes. */
interface Measured {
  /** The row's name in the report; default: the kind (with the id for `ability` and `move`). */
  name?: string;
  /** Milliseconds to wait after the step before counting idle frames; default 300. */
  settle?: number;
  /** Milliseconds of counting the frames drawn while nothing is forced; default 1000, 0 skips. */
  idle?: number;
}

export type PerfStep =
  /** The whole scene in view, held still: N forced redraws of the same picture. */
  | (Measured & { do: 'overview'; frames?: number })
  /** Turns of the camera round its current target. */
  | (Measured & { do: 'orbit'; frames?: number; turns?: number })
  /** A walk at eye height (default 1.6 m) along `points` (default: the scene's places, else past the entry point). */
  | (Measured & { do: 'walk'; frames?: number; points?: Vec3[]; eye?: number })
  /** The current view held still: N forced redraws. */
  | (Measured & { do: 'hold'; frames?: number })
  /** An ability played from figurine `at` (stand-ins when left out), for its length or `seconds`. */
  | (Measured & { do: 'ability'; id: unknown; at?: string; targets?: string[]; seconds?: number })
  /** An object of the scene moved to and fro along x by `distance` metres (default 1), then put back. */
  | (Measured & { do: 'move'; id: string; frames?: number; distance?: number })
  /** Not measured: sets a switch of the scene menu (quality, motion, cutaway, …) for the steps after it; put back after the run. */
  | { do: 'toggle'; id: string; on: boolean }
  /** Not measured: draws the steps after it at a graphics preset (low, medium, high), never kept; taken away after the run. */
  | { do: 'preset'; id: string };

export interface StepResult {
  name: string;
  do: string;
  frames: number;
  /** Draws the renderer made during the forced frames: about `frames`, or the step fails. */
  drawn: number;
  /** Frame interval, ms. */
  mean: number;
  p95: number;
  max: number;
  /** Highest draw calls and triangles of a frame of the step. */
  calls: number;
  triangles: number;
  /** Frames the page drew per second once the step stopped forcing; null when not counted. */
  idleFps: number | null;
  /** The preset and the switches the script changed before this step, e.g. "preset=low, motion=off". */
  settings: string;
}

export interface RunResult {
  ok: boolean;
  /** Why the run stopped; only when not ok. */
  error?: string;
  /** `document.visibilityState` at the end. */
  visibility: string;
  /** ISO time the run started. */
  at: string;
  meta: PerfMeta;
  /** Switches of the scene menu when the run started. */
  base: Record<string, boolean>;
  /** The measured steps; a failed run keeps the ones before the failure, but only a whole run goes to the report. */
  steps: StepResult[];
}

export interface StandardOptions {
  /** Frames of each camera step; `hold` takes half. Default 240. */
  frames?: number;
  idle?: number;
  /** A scene object to move. */
  object?: string;
  /** An ability to play, from figurine `at`. */
  ability?: unknown;
  at?: string;
}

export interface Perf {
  /** Runs a script (default: the standard one) and keeps a whole run for the report. Never rejects. */
  run(script?: readonly PerfStep[]): Promise<RunResult>;
  /** Every whole run since the page loaded (or since clear) as Markdown: a few lines about the page, then one table per run. */
  report(): string;
  runs(): readonly RunResult[];
  clear(): void;
  /** The standard script: overview, orbit, walk, hold, then a moving object and an ability when named. */
  standard(o?: StandardOptions): PerfStep[];
}

const CAMERA_FRAMES = 240;
const SETTLE_MS = 300;
const IDLE_MS = 1000;
/** No animation frame for this long: the page does not draw, so nothing it measures is true. */
const WATCHDOG_MS = 1000;
const EYE = 1.6;

export function standardScript(o: StandardOptions = {}): PerfStep[] {
  const frames = o.frames ?? CAMERA_FRAMES;
  const idle = o.idle === undefined ? {} : { idle: o.idle };
  const steps: PerfStep[] = [
    { do: 'overview', frames, ...idle },
    { do: 'orbit', frames, ...idle },
    { do: 'walk', frames, ...idle },
    { do: 'hold', frames: Math.max(1, Math.round(frames / 2)), ...idle },
  ];
  if (o.object !== undefined) steps.push({ do: 'move', id: o.object, frames, ...idle });
  if (o.ability !== undefined) steps.push({ do: 'ability', id: o.ability, ...(o.at === undefined ? {} : { at: o.at }), ...idle });
  return steps;
}

const round = (v: number, digits = 2): number => {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};

/** A failure that ends the run. */
class Stop extends Error {}

/** Frames driven by the harness: forced, timed, watched. */
/** Draws a step may miss of the frames it forced: 2 %, at least one (a draw may land a frame later than forced). */
const missingAllowed = (forced: number): number => Math.max(1, Math.floor(forced * 0.02));

/** `interrupted` says whether the page was hidden at any moment since the run started. */
function frames(host: PerfHost, interrupted: () => boolean) {
  const flickerError = (): Stop => new Stop('the page was hidden during the run (visibilitychange): the frames around it are not true; keep the page on screen and run again');
  const hiddenError = (): Stop => new Stop(`the page is hidden (document.visibilityState = ${host.visibility()}): animation frames do not run there, so nothing is measured`);

  /**
   * Calls `each(i, now)` on consecutive animation frames until it returns false, with the watchdog and the
   * visibility check on every frame. `each` is not called on the frame on which the run stops.
   */
  function loop(each: (i: number, now: number) => boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let cancel = (): void => {};
      let done = false;
      const fail = (e: Error): void => {
        if (done) return;
        done = true;
        cancel();
        reject(e);
      };
      const arm = (): void => {
        cancel();
        cancel = host.timeout(WATCHDOG_MS, () => {
          if (host.visibility() !== 'visible') fail(hiddenError());
          else if (interrupted()) fail(flickerError());
          else fail(new Stop(`no animation frame for ${WATCHDOG_MS} ms: requestAnimationFrame does not run (document.visibilityState = ${host.visibility()})`));
        });
      };
      let i = 0;
      const frame = (now: number): void => {
        if (done) return;
        if (host.visibility() !== 'visible') {
          fail(hiddenError());
          return;
        }
        if (interrupted()) {
          fail(flickerError());
          return;
        }
        let more: boolean;
        try {
          more = each(i++, now);
        } catch (e) {
          fail(e instanceof Error ? e : new Error(String(e)));
          return;
        }
        if (!more) {
          done = true;
          cancel();
          resolve();
          return;
        }
        arm();
        host.frame(frame);
      };
      arm();
      host.frame(frame);
    });
  }

  /**
   * Forced frames: `apply(t)` with t from 0 to 1 before each forced draw, then the intervals. The length is
   * `frames` intervals, or as many as fit in `seconds`.
   */
  async function measure(length: { frames: number } | { seconds: number }, apply?: (i: number, t: number) => void) {
    const times: number[] = [];
    let calls = 0;
    let triangles = 0;
    let last = -1;
    let start = 0;
    let drawnAtStart = 0;
    let drawn = 0;
    const byFrames = 'frames' in length;
    const total = byFrames ? Math.max(1, Math.floor(length.frames)) : Math.max(0, length.seconds) * 1000;
    await loop((i, now) => {
      if (last >= 0) {
        times.push(now - last);
        const info = host.info();
        calls = Math.max(calls, info.calls);
        triangles = Math.max(triangles, info.triangles);
      } else {
        start = now;
        drawnAtStart = host.info().frames;
      }
      last = now;
      const progress = byFrames ? i / total : (now - start) / Math.max(1, total);
      if (byFrames ? i >= total : now - start >= total) {
        drawn = host.info().frames - drawnAtStart;
        return false;
      }
      apply?.(i, progress);
      host.force();
      return true;
    });
    const forced = times.length;
    if (forced - drawn > missingAllowed(forced)) {
      throw new Stop(`the page drew ${drawn} of ${forced} forced frames: the renderer is not drawing (a lost WebGL context, or a frame hook that throws?), so these frame times are not of drawing`);
    }
    return { ...summarize(times), drawn, calls, triangles };
  }

  /** Waits `ms` on animation frames, forcing nothing. */
  const wait = (ms: number): Promise<void> => {
    let start = -1;
    return loop((_, now) => {
      if (start < 0) start = now;
      return now - start < ms;
    });
  };

  /** Frames the page drew per second over `ms`, forcing nothing. */
  async function idleRate(ms: number): Promise<number> {
    let start = -1;
    let drawn = 0;
    let elapsed = 0;
    await loop((_, now) => {
      const count = host.info().frames;
      if (start < 0) {
        start = now;
        drawn = count;
        return true;
      }
      elapsed = now - start;
      if (elapsed < ms) return true;
      drawn = count - drawn;
      return false;
    });
    return elapsed > 0 ? round(drawn / (elapsed / 1000), 1) : 0;
  }

  return { measure, wait, idleRate };
}

const stepName = (s: PerfStep): string => {
  if ('name' in s && s.name) return s.name;
  if (s.do === 'ability') return `ability ${typeof s.id === 'string' ? s.id : (s.id as { id?: string } | null)?.id ?? 'object'}`;
  if (s.do === 'move') return `move ${s.id}`;
  return s.do;
};

export function createPerf(host: PerfHost, defaults: StandardOptions = {}): Perf {
  const done: RunResult[] = [];
  let running = false;

  async function run(script?: readonly PerfStep[]): Promise<RunResult> {
    const result: RunResult = {
      ok: false,
      visibility: host.visibility(),
      at: new Date().toISOString(),
      meta: host.meta(),
      base: host.toggles(),
      steps: [],
    };
    if (running) return { ...result, error: 'a run is already running: wait for it' };
    if (result.visibility !== 'visible') {
      return { ...result, error: `the page is hidden (document.visibilityState = ${result.visibility}): animation frames do not run there, so nothing is measured; show the page and run again` };
    }
    running = true;
    const steps = script ?? standardScript(defaults);
    let flicker = false;
    const offVisibility = host.onVisibility(() => {
      if (host.visibility() !== 'visible') flicker = true;
    });
    const f = frames(host, () => flicker);
    const startView = host.getView();
    const changed = new Map<string, boolean>();
    let preset: string | null = null;
    let ability = false;
    let grabbed: { release(): void } | null = null;
    let index = 0;
    try {
      for (index = 0; index < steps.length; index++) {
        const s = steps[index];
        if (s.do === 'toggle') {
          const before = host.toggle(s.id, s.on);
          if (before === undefined) throw new Stop(`unknown toggle "${s.id}"; known: ${Object.keys(host.toggles()).join(', ')}`);
          if (!changed.has(s.id)) changed.set(s.id, before);
          continue;
        }
        if (s.do === 'preset') {
          if (!host.preset) throw new Stop('this page has no graphics presets');
          if (!host.preset(s.id)) throw new Stop(`unknown preset "${s.id}"; known: low, medium, high`);
          preset = s.id;
          continue;
        }
        const settings = [
          ...(preset === null ? [] : [`preset=${preset}`]),
          ...[...changed.keys()].map((id) => `${id}=${host.toggles()[id] ? 'on' : 'off'}`),
        ].join(', ');
        let m: Awaited<ReturnType<typeof f.measure>>;
        const camera = (views: View[]) => f.measure({ frames: views.length }, (i) => host.setView(views[i]));
        switch (s.do) {
          case 'overview': {
            const view = overviewView(host.box(), host.fov(), host.aspect());
            m = await camera(Array.from({ length: Math.max(1, s.frames ?? CAMERA_FRAMES) }, () => view));
            break;
          }
          case 'orbit':
            m = await camera(orbitViews(host.getView(), Math.max(1, s.frames ?? CAMERA_FRAMES), s.turns ?? 1));
            break;
          case 'walk':
            m = await camera(walkViews(s.points ?? host.walkPoints(), Math.max(1, s.frames ?? CAMERA_FRAMES), { eye: s.eye ?? EYE, ground: (p) => host.ground(p) }));
            break;
          case 'hold':
            m = await f.measure({ frames: s.frames ?? CAMERA_FRAMES / 2 });
            break;
          case 'ability': {
            if (!host.ability) throw new Stop('this page cannot play abilities (no window.__fx)');
            const o: { id: unknown; at?: string; targets?: string[] } = { id: s.id };
            if (s.at !== undefined) o.at = s.at;
            if (s.targets !== undefined) o.targets = s.targets;
            ability = true;
            const played = await host.ability(o);
            m = await f.measure({ seconds: s.seconds ?? played.duration });
            host.stopAbility?.();
            ability = false;
            break;
          }
          case 'move': {
            const grip = host.grab?.(s.id) ?? null;
            if (!grip) throw new Stop(`no object "${s.id}" to move`);
            grabbed = grip;
            const distance = s.distance ?? 1;
            m = await f.measure({ frames: s.frames ?? CAMERA_FRAMES }, (_, t) => grip.move([Math.sin(t * Math.PI * 2) * distance, 0, 0]));
            grip.release();
            grabbed = null;
            break;
          }
          default:
            throw new Stop(`unknown step kind "${(s as { do?: unknown }).do}"`);
        }
        const settle = s.settle ?? SETTLE_MS;
        const idle = s.idle ?? IDLE_MS;
        let idleFps: number | null = null;
        if (idle > 0) {
          if (settle > 0) await f.wait(settle);
          idleFps = await f.idleRate(idle);
        }
        result.steps.push({
          name: stepName(s),
          do: s.do,
          frames: m.frames,
          drawn: m.drawn,
          mean: round(m.mean),
          p95: round(m.p95),
          max: round(m.max),
          calls: m.calls,
          triangles: m.triangles,
          idleFps,
          settings,
        });
      }
      result.ok = true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const s = steps[index] as { do?: unknown } | undefined;
      result.error = `step ${index + 1} (${String(s?.do)}): ${message}`;
    } finally {
      if (ability) host.stopAbility?.();
      (grabbed as { release(): void } | null)?.release();
      for (const [id, before] of changed) host.toggle(id, before);
      if (preset !== null) host.preset?.(null);
      host.setView(startView);
      host.force();
      offVisibility();
      running = false;
    }
    result.visibility = host.visibility();
    if (result.ok) done.push(result);
    return result;
  }

  return {
    run,
    report: () => report(done),
    runs: () => done,
    clear: () => {
      done.length = 0;
    },
    standard: (o) => standardScript({ ...defaults, ...o }),
  };
}

const cell = (v: string | number): string => String(v).replace(/\|/g, '\\|');

/** The runs as Markdown: per run, the page it ran on, then one table row per measured step. */
export function report(runs: readonly RunResult[]): string {
  if (runs.length === 0) return '_no runs yet: `await __perf.run()` on a visible page first_\n';
  const out: string[] = [];
  for (const r of runs) {
    const m = r.meta;
    const base = Object.entries(r.base).map(([id, on]) => `${id}=${on ? 'on' : 'off'}`).join(', ');
    out.push(`### ${cell(m.scene)} — ${r.at}`, '');
    out.push(`- Viewport ${m.width} × ${m.height} @ ${m.dpr}x; GPU: ${m.gpu ?? 'unknown'}; visibility: ${r.visibility}`);
    out.push(`- Switches at start: ${base || 'none'}`, '');
    out.push('| Step | Frames | Mean ms | p95 ms | Max ms | FPS | Drawn | Draw calls | Triangles | Idle frames/s | Settings |');
    out.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
    for (const s of r.steps) {
      const fps = s.mean > 0 ? (1000 / s.mean).toFixed(1) : '—';
      out.push(`| ${cell(s.name)} | ${s.frames} | ${s.mean.toFixed(2)} | ${s.p95.toFixed(2)} | ${s.max.toFixed(2)} | ${fps} | ${s.drawn} | ${s.calls} | ${s.triangles} | ${s.idleFps === null ? '—' : s.idleFps} | ${cell(s.settings)} |`);
    }
    out.push('');
  }
  return out.join('\n');
}
