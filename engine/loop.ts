// engine/loop.ts
// Render on demand, the decision of one page's frame: draw only when the camera moves, a scene action plays, input
// moved something, a frame hook asks, something marked the scene dirty, or decorative animation runs the scene's
// ambient loops. An idle scene with decorative animation off draws nothing. When decorative animation stops (by the
// graphics setting or the switch «Анимация») every ambient loop is put in its rest pose (`t = 0`) once.
// Every other loop of the page (object motions, paths, rigs, fog, dice, effects) is a frame hook that returns true
// only while it runs.
//
// The sun's shadows are two cached maps (engine/world/sun-shadows.ts): the scene's, of everything the scene built, and
// the moving one, of what the table adds (figurines, rigs, table objects, effects). A drawn frame renders a map only
// when something that casts into it may have changed. Both: a markDirty since the last frame, a frame hook added or
// removed. The scene's: a scene action, a wall the cutaway flipped, or the ambient loops when one of them declares that
// it moves a caster (then on every frame they run). The moving one: a markShadows, a frame hook asking for the frame
// (unless it says `shadows: false`) or a drag the input arbiter moved. A frame asked for only by the camera,
// `redraw()` or loops that move no caster reuses both maps.
//
// Each ambient loop has a mode per frame (`tickerMode`, from its place on the map): it runs, steps slowly (SLOW_HZ,
// with its light version if it has one), goes along (a loop with no place: it runs with every frame drawn for something
// else and steps at SLOW_HZ alone, so it never holds the page at full rate) or rests. A loop put to rest is called once
// with `t = 0`. When every loop rests the page stops drawing for them, and their running time starts over. A loop that
// returns false changed nothing on that call: it asks for no frame and no shadow pass (a beacon that changes once a
// second draws once a second). `view` decides what the view draws (the
// map parts) right after the camera moved; a change there only redraws: both shadow maps hold every part.

export interface FrameHooks {
  /** Every frame, before the decision to draw. `dt` in seconds (capped at 0.1), `time` is the rAF timestamp in ms. Return true to draw this frame. Must return fast when idle. */
  tick?(dt: number, time: number): boolean | void;
  /** Only on frames that are drawn, after camera matrices, walls and place labels are final. */
  place?(width: number, height: number): void;
  /**
   * False when nothing this hook draws for casts or receives a scene shadow (a ruler, an overlay): its frames reuse the
   * shadow map. A function is asked right after a `tick` that returned true: whether that tick moved a caster. Default true.
   */
  shadows?: boolean | (() => boolean);
}

/** An ambient loop: `t` seconds of running time, `dt` since its last call. False: this call changed nothing. */
export type TickFn = (t: number, dt: number) => boolean | void;

/** An ambient loop with its light version (called past its distance) and whether it moves a shadow caster. */
export interface LoopTicker {
  run: TickFn;
  lite?: TickFn;
  shadows?: boolean;
}

/**
 * How a loop runs this frame: every frame, SLOW_HZ times a second, with every frame drawn anyway and SLOW_HZ times a
 * second alone ('lazy'), or not at all (in its rest pose).
 */
export type TickerMode = 'run' | 'slow' | 'lazy' | 'rest';

/** Steps per second of a slow loop. */
export const SLOW_HZ = 8;

export interface LoopParts {
  /** Camera damping, flights and the inset shift; true while the camera moves. */
  camera(dt: number): boolean;
  /** Scene actions; true while one was playing at the start of the frame. */
  actions(dt: number): boolean;
  /** The input arbiter's frame; true when it moved something. */
  input(): boolean;
  /** The scene's ambient loops (`b.animate`): decorative. */
  tickers: ReadonlyArray<TickFn | LoopTicker>;
  /** Every ambient loop counts as moving something that casts a shadow (`b.animate(fn, { shadows: true })`). */
  tickerShadows?: boolean;
  /** The mode of loop `i` while decorative animation is on; default 'run'. */
  tickerMode?(i: number): TickerMode;
  /** Right after the camera: decides what the view draws (the map parts); true when that changed. */
  view?(): boolean;
  /** Whether decorative animation runs now. */
  decor(): boolean;
  /** On a drawn frame, before the place hooks: camera matrices, walls, labels. The size of the canvas, and whether the cutaway showed or hid a wall. */
  prepare(): { width: number; height: number; walls?: boolean };
  /** Draws the frame; `scene`: render the scene's shadow map this frame, `moving`: the moving one. */
  render(scene: boolean, moving: boolean): void;
}

export interface Loop {
  /** One animation frame; true when it was drawn. `dt` in seconds, `time` the rAF timestamp in ms. */
  frame(dt: number, time: number): boolean;
  /** Something in the scene changed: draw the next frame with both shadow maps rendered again. */
  markDirty(): void;
  /** Something of the table that casts a shadow (a figurine, a table object, an effect) moved, appeared, vanished or changed: draw the next frame with the moving shadow map rendered again. */
  markShadows(): void;
  /** Only the view changed (camera, labels, overlays): draw the next frame over the cached shadow map. */
  redraw(): void;
  /** Hooks run in registration order; returns a function that removes them. */
  addFrame(hooks: FrameHooks): () => void;
  /** False renders both shadow maps on every drawn frame, as before the cache (for a before/after measurement). */
  setShadowCache(on: boolean): void;
}


export function createLoop(parts: LoopParts): Loop {
  let dirty = true;
  /** The scene's shadow map, and the moving one, are due on the next drawn frame. */
  let sceneDue = true;
  let movingDue = true;
  let cache = true;
  let frames: Array<{ hooks: FrameHooks; live: boolean }> = [];
  let animTime = 0;
  const tickers: LoopTicker[] = parts.tickers.map((t) => (typeof t === 'function' ? { run: t } : t));
  /** Each loop's mode on the last frame; null before the first. */
  const was: Array<TickerMode | null> = tickers.map(() => null);
  /** Seconds a slow loop has waited since its last step. */
  const waited = tickers.map(() => 0);
  const slowStep = 1 / SLOW_HZ - 1e-9;
  /**
   * The one beat of every slow and lazy loop: seconds since the last. Loops that came into the slow band on frames of
   * their own (the camera pulling back past one place after another) still step on the same frames, so many of them
   * cost SLOW_HZ frames a second, not SLOW_HZ each.
   */
  let beat = 0;

  const markDirty = () => {
    dirty = true;
    sceneDue = true;
    movingDue = true;
  };

  return {
    markDirty,
    markShadows: () => {
      dirty = true;
      movingDue = true;
    },
    redraw: () => {
      dirty = true;
    },
    setShadowCache(on) {
      cache = on;
      markDirty();
    },
    addFrame(hooks) {
      const entry = { hooks, live: true };
      // A new array on every change: the frame that is running keeps walking the one it started with
      frames = [...frames, entry];
      // what a new hook draws, or what a removed one leaves behind, may cast
      markDirty();
      return () => {
        entry.live = false;
        frames = frames.filter((f) => f !== entry);
        markDirty();
      };
    },
    frame(dt, time) {
      const moving = parts.camera(dt);
      if (parts.view?.() === true) dirty = true;
      const decorOn = parts.decor();
      let active = false;
      const modes = tickers.map((_, i) => {
        const mode: TickerMode = decorOn ? (parts.tickerMode?.(i) ?? 'run') : 'rest';
        if (mode !== 'rest') active = true;
        return mode;
      });
      if (active) animTime += dt;
      let beatDue = false;
      if (modes.some((m) => m === 'slow' || m === 'lazy')) {
        beat += dt;
        beatDue = beat >= slowStep;
        if (beatDue) beat = 0;
      } else {
        beat = 0;
      }
      let animating = false;
      let decorShadows = false;
      const casts = (tk: LoopTicker) => parts.tickerShadows === true || tk.shadows === true;
      /** One call of a loop; what it changed asks for the frame (and the pass, when it casts). */
      const step = (tk: LoopTicker, fn: TickFn, wait: number) => {
        if (fn(animTime, wait) === false) return;
        animating = true;
        if (casts(tk)) decorShadows = true;
      };
      tickers.forEach((tk, i) => {
        const mode = modes[i];
        if (mode === 'run') {
          waited[i] = 0;
          step(tk, tk.run, dt);
        } else if (mode === 'slow') {
          waited[i] += dt;
          if (beatDue) {
            const wait = waited[i];
            waited[i] = 0;
            step(tk, tk.lite ?? tk.run, wait);
          }
        } else if (mode === 'lazy') {
          // decided below, once the frame knows whether something else draws it
          waited[i] += dt;
        } else {
          waited[i] = 0;
          // the rest pose: a lamp stopped mid-flicker would stay dark
          if (was[i] !== 'rest') {
            tk.run(0, 0);
            dirty = true;
            if (casts(tk)) sceneDue = true;
          }
        }
        was[i] = mode;
      });
      if (!active) animTime = 0;
      const playing = parts.actions(dt);
      const inputMoved = parts.input();
      const running = frames;
      let ticked = false;
      let tickShadows = false;
      for (const f of running) {
        if (!f.live || !f.hooks.tick?.(dt, time)) continue;
        ticked = true;
        const sh = f.hooks.shadows;
        if (typeof sh === 'function' ? sh() : sh !== false) tickShadows = true;
      }
      // a loop with no place goes along with a frame drawn anyway, and steps slowly alone; all of them on the same
      // steps, so that many such loops still cost SLOW_HZ frames a second
      const drawnAnyway = moving || dirty || animating || playing || inputMoved || ticked;
      if (drawnAnyway || beatDue) {
        tickers.forEach((tk, i) => {
          if (modes[i] !== 'lazy') return;
          const wait = waited[i];
          waited[i] = 0;
          step(tk, tk.run, wait);
        });
      }

      if (!(moving || dirty || animating || playing || inputMoved || ticked)) return false;
      // the scene's casters: a scene action, its ambient loops; a drag the input arbiter moved carries a figurine or an object
      const scene = sceneDue || playing || decorShadows;
      const movingMap = movingDue || tickShadows || inputMoved;
      // Cleared before anything is placed or drawn: a hook that asks for one more frame from `place` gets it
      dirty = false;
      sceneDue = false;
      movingDue = false;
      const size = parts.prepare();
      for (const f of running) if (f.live) f.hooks.place?.(size.width, size.height);
      const walls = size.walls === true;
      parts.render(!cache || scene || walls, !cache || movingMap);
      return true;
    },
  };
}
