// The dice layer of the roller's page: a strip over the lower part of the scene where the dice of a roll are thrown,
// run to rest and stopped with the server's faces up. It never touches the game scene. Each throw keeps its own
// schedule: it lands by its own ROLL_MAX − 0.5 s at the latest (faster when it arrived late, at once when very late),
// shows its number only when its own dice rest, and reports its own landing once. Throws that overlap (an attack
// and then its damage) play side by side, each in a part of the strip (a lane); no throw cuts another short, except
// that past the budget of lanes the oldest throw still rolling snaps to rest with its own faces up and reports its
// landing then. The layer ticks only while some dice roll. The three.js drawing is behind `DiceView` (view.ts).

import { panelBox } from '../shell/ui-scale.ts';
import type { RollEvent } from '../../shared/protocol.ts';
import type { DiceLook } from './look.ts';
import { qmul } from './math.ts';
import { planThrow, restCircles, schedule, simTimeAt, type PlannedDie, type Schedule, type Throw, type Tray } from './plan.ts';
import { poseAt, type Quality } from './sim.ts';

export interface DiceView {
  readonly canvas: HTMLCanvasElement;
  /** The canvas's size in CSS pixels; answers the tray it shows at floor level. */
  resize(width: number, height: number): Tray;
  /** The dice of a throw, drawn at `scale` with the centre of their lane at (x, z) of the tray; answers its handle. */
  add(dice: readonly PlannedDie[], look: DiceLook, quality: Quality, scale: number, at: { x: number; z: number }): number;
  /** Die `i` of throw `group` at a position (lane units) and orientation (already turned to its numbering). */
  pose(group: number, i: number, p: readonly number[], q: readonly number[]): void;
  /** At rest: the dice of `group` that do not count (kh, kl) are dimmed. */
  settle(group: number, kept: readonly boolean[]): void;
  /** Drop the dice of one throw. */
  remove(group: number): void;
  render(): void;
  /** The browser took the WebGL context away; the view draws nothing any more and is replaced on the next throw. */
  lost(): boolean;
  /** Free the renderer and everything it holds. */
  dispose(): void;
}

export interface DiceTimers {
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
}

export interface DiceLayerDeps {
  /** Where the strip goes: the HUD layer of the page. */
  host: HTMLElement;
  /** The page's server clock, ms. */
  now(): number;
  /**
   * The app's frame hooks (ctx.addFrame): registered while some throw rolls, removed when none does. `shadows: false`:
   * the dice draw in their own canvas and move nothing that casts in the scene, so the scene reuses its shadow map.
   */
  addFrame(hooks: { tick(dt: number, time: number): boolean | void; shadows?: boolean }): () => void;
  quality(): Quality;
  look(): DiceLook;
  /** Makes the view on the first throw (a WebGL context only when dice are thrown). */
  view(): DiceView;
  /** LIMITS.rollMaxMs. */
  maxMs: number;
  /** The stage as a throw finds it: its width, the room an open dock takes at its right, the bottom panel's centre (px).
   *  Absent: the strip keeps the place of dice.css. */
  room?(): StripRoom;
  timers?: DiceTimers;
  /**
   * A chip with the label and the total at the strip's corner once the dice rest (default true). The pages leave it out:
   * their label over the bottom panel (engine/table/ui/roll-toast.ts) tells the number at the same moment.
   */
  readout?: boolean;
}

export interface DiceLayer {
  /** The faces of the page's own roll (`roll:throw`). */
  throw(ev: RollEvent): void;
  /** The server showed roll `id` (`roll`): dice of that roll still rolling stop at rest now. */
  reveal(id: string): void;
  /** Called once per throw, the moment its dice rest. Returns its removal. */
  onLanded(fn: (ev: RollEvent) => void): () => void;
  /** The throws on the table now, oldest first. */
  throws(): Array<{ id: string; phase: 'rolling' | 'landed'; lane: number }>;
  /** Discard all old throws and their timers without reporting a landing; keep the layer ready for new throws. */
  clear(): void;
  dispose(): void;
}

export interface StripRoom {
  stage: number;
  dock: number;
  centre: number;
}

/** The strip's widest, and its margin from the screen's edges and the dock (dice.css carries the same numbers). */
const STRIP_MAX = 1000;
const STRIP_MARGIN = 16;
/**
 * The narrowest free stage the strip keeps to: three lanes of 80 px, about the width of the largest planned throw of
 * one lane at the strip's height (a d20 and a few d6 side by side). Below it the dice of a lane would be a few px wide
 * or not drawn at all, so the strip goes over the whole visible stage, the dock included.
 */
export const STRIP_MIN = 240;

/**
 * Where the strip stands: inside the visible free stage (left of an open dock, within the screen), STRIP_MARGIN from
 * both its edges, at most STRIP_MAX wide, its centre as near the bottom panel's as that allows. The lanes divide this width.
 * A dock that leaves less than STRIP_MIN between the margins is not kept clear of: the strip takes the whole stage.
 */
export function stripBox(r: StripRoom): { centre: number; width: number } {
  const left = r.stage - Math.max(0, r.dock);
  const free = Math.max(0, left - 2 * STRIP_MARGIN >= STRIP_MIN ? left : r.stage);
  const width = Math.max(0, Math.min(STRIP_MAX, free - 2 * STRIP_MARGIN));
  const lo = STRIP_MARGIN + width / 2;
  const hi = free - STRIP_MARGIN - width / 2;
  return { centre: hi < lo ? free / 2 : Math.min(Math.max(r.centre, lo), hi), width };
}

/** How long the dice stay at rest before they go, and the fade of the last throw (dice.css carries the same length). */
const HOLD_MS = 2600;
const FADE_MS = 450;
/**
 * The budget: the strip is split into this many lanes, one throw rolling in each. A lane is reused by a later throw
 * once its throw rests (its dice stay, and the new dice keep clear of them). With every lane rolling, the oldest throw
 * snaps to rest so the new one gets its lane.
 */
export const LANES = 3;
/** Lanes in the order they are taken: the middle first, then left and right. */
const LANE_ORDER = [0, -1, 1];
/** Throws resting in one lane at most, the new one included; older resting throws there leave early. */
const PER_LANE = 2;

const WINDOW_TIMERS: DiceTimers = {
  set: (fn, ms) => window.setTimeout(fn, ms),
  clear: (id) => window.clearTimeout(id),
};

interface Live {
  ev: RollEvent;
  plan: Throw;
  sched: Schedule;
  phase: 'rolling' | 'landed';
  lane: number;
  at: { x: number; z: number };
  look: DiceLook;
  quality: Quality;
  /** The view's handle of its dice; -1 while it has none. */
  group: number;
  timers: number[];
  chip: HTMLElement | null;
}

export function createDiceLayer(deps: DiceLayerDeps): DiceLayer {
  const timers = deps.timers ?? WINDOW_TIMERS;
  const tray = document.createElement('div');
  tray.className = 'dice-tray';
  tray.hidden = true;
  tray.setAttribute('aria-hidden', 'true');
  const chips = document.createElement('div');
  chips.className = 'dice-readouts';
  chips.setAttribute('role', 'status');
  const readout = deps.readout !== false;
  if (readout) tray.appendChild(chips);
  deps.host.appendChild(tray);

  let view: DiceView | null = null;
  /** Oldest first. */
  let lives: Live[] = [];
  let unframe: (() => void) | null = null;
  let fade: number[] = [];
  /** The last throw on the table while the strip fades out with it. */
  let fading: Live | null = null;
  const listeners = new Set<(ev: RollEvent) => void>();
  const p = [0, 0, 0];
  const q = [0, 0, 0, 1];

  function mount(v: DiceView, l: Live): void {
    if (!l.plan.dice.length) return;
    l.group = v.add(l.plan.dice, l.look, l.quality, l.plan.scale, l.at);
    drawAt(l, l.phase === 'landed' ? l.plan.sim.duration : simTimeAt(l.sched, deps.now(), l.plan.sim.duration));
    if (l.phase === 'landed') v.settle(l.group, l.plan.dice.map((d) => d.kept));
  }

  /** The view, made on the first throw and made again after the browser took its context away. */
  function ensureView(): DiceView {
    if (view && !view.lost()) return view;
    if (view) {
      view.dispose();
      view.canvas.remove();
    }
    const v = deps.view();
    view = v;
    tray.insertBefore(v.canvas, readout ? chips : null);
    // the dice already on the table come back on the new canvas
    for (const l of lives) mount(v, l);
    return v;
  }

  function drawAt(l: Live, t: number): void {
    if (!view || l.group < 0) return;
    for (let i = 0; i < l.plan.dice.length; i++) {
      poseAt(l.plan.sim, i, t, p, q);
      view.pose(l.group, i, p, qmul(q, l.plan.turns[i]));
    }
  }

  function showChip(l: Live): void {
    const chip = document.createElement('div');
    chip.className = 'dice-readout';
    if (l.ev.label) {
      const label = document.createElement('span');
      label.className = 'dice-label';
      label.textContent = l.ev.label;
      chip.appendChild(label);
    }
    const total = document.createElement('b');
    total.className = 'dice-total';
    total.textContent = String(l.ev.total);
    chip.appendChild(total);
    chip.dataset.roll = l.ev.id;
    chips.appendChild(chip);
    l.chip = chip;
  }

  function stopTimers(l: Live): void {
    for (const id of l.timers) timers.clear(id);
    l.timers = [];
  }

  function stopFade(): void {
    for (const id of fade) timers.clear(id);
    fade = [];
    fading = null;
    tray.classList.remove('dice-fade');
  }

  /** Keeps one frame hook while some throw rolls, none otherwise. */
  function syncFrame(): void {
    const rolling = lives.some((l) => l.phase === 'rolling');
    if (rolling && !unframe) unframe = deps.addFrame({ tick, shadows: false });
    if (!rolling && unframe) {
      unframe();
      unframe = null;
    }
  }

  /** A throw leaves the table: its dice, its number and its timers. */
  function drop(l: Live): void {
    stopTimers(l);
    if (l.group >= 0) view?.remove(l.group);
    l.group = -1;
    l.chip?.remove();
    l.chip = null;
    lives = lives.filter((x) => x !== l);
    syncFrame();
    if (!lives.length) {
      stopFade();
      tray.hidden = true;
      view?.render();
    }
  }

  /** After its hold a throw goes; the last one on the table fades out with the strip. */
  function expire(l: Live): void {
    if (lives.length > 1 || lives[0] !== l) {
      drop(l);
      view?.render();
      return;
    }
    tray.classList.add('dice-fade');
    fading = l;
    fade.push(timers.set(() => {
      fade = [];
      fading = null;
      drop(l);
    }, FADE_MS));
  }

  function land(l: Live): void {
    if (l.phase !== 'rolling') return;
    l.phase = 'landed';
    stopTimers(l);
    if (l.group >= 0 && view) {
      drawAt(l, l.plan.sim.duration);
      view.settle(l.group, l.plan.dice.map((d) => d.kept));
      view.render();
    }
    if (readout) showChip(l);
    syncFrame();
    for (const fn of [...listeners]) fn(l.ev);
    if (lives.includes(l)) l.timers.push(timers.set(() => expire(l), HOLD_MS));
  }

  function tick(): boolean {
    const now = deps.now();
    let drawn = false;
    for (const l of [...lives]) {
      if (l.phase !== 'rolling') continue;
      if (now >= l.sched.landAt) {
        land(l);
        continue;
      }
      drawAt(l, simTimeAt(l.sched, now, l.plan.sim.duration));
      drawn = true;
    }
    if (drawn) view?.render();
    // the strip has its own canvas: the scene needs no frame for it
    return false;
  }

  /** The lane for a new throw and the resting dice it must keep clear of. */
  function takeLane(): number {
    const busy = (lane: number) => lives.some((l) => l.lane === lane && l.phase === 'rolling');
    if (LANE_ORDER.every(busy)) {
      // the budget: the oldest throw still rolling rests now, with its own faces up
      const oldest = lives.find((l) => l.phase === 'rolling');
      if (oldest) land(oldest);
    }
    const free = LANE_ORDER.filter((lane) => !busy(lane));
    const empty = free.find((lane) => !lives.some((l) => l.lane === lane));
    if (empty !== undefined) return empty;
    // the lane whose newest throw rested longest ago
    const newest = (lane: number) => Math.max(...lives.filter((l) => l.lane === lane).map((l) => lives.indexOf(l)));
    return free.reduce((a, b) => (newest(b) < newest(a) ? b : a));
  }

  return {
    throw(ev) {
      // a throw fading out goes at once: the strip is needed again
      const gone = fading;
      stopFade();
      if (gone) drop(gone);
      tray.hidden = false;
      const quality = deps.quality();
      const v = ensureView();
      const box = deps.room ? stripBox(deps.room()) : null;
      if (box) {
        tray.style.left = `${box.centre}px`;
        tray.style.width = `${box.width}px`;
      }
      const size = (tray as Partial<HTMLElement>).getBoundingClientRect === undefined ? undefined : panelBox(tray);
      const tr = v.resize(Math.round(box ? box.width : size?.width || 800), Math.round(size?.height || 260));
      const laneTray: Tray = { halfX: tr.halfX / LANES, halfZ: tr.halfZ };
      const lane = takeLane();
      // older resting throws in the lane leave, so a lane never holds more than PER_LANE
      const residents = lives.filter((l) => l.lane === lane);
      for (const old of residents.slice(0, Math.max(0, residents.length - (PER_LANE - 1)))) drop(old);
      tray.hidden = false;
      const obstacles = lives.filter((l) => l.lane === lane).flatMap((l) => restCircles(l.plan));
      const plan = planThrow(ev, { tray: laneTray, quality, obstacles });
      const sched = schedule({ now: deps.now(), t0: ev.t0, maxMs: deps.maxMs, duration: plan.dice.length ? plan.sim.duration : 0 });
      const l: Live = {
        ev, plan, sched, phase: 'rolling', lane, at: { x: lane * 2 * laneTray.halfX, z: 0 },
        look: deps.look(), quality, group: -1, timers: [], chip: null,
      };
      lives.push(l);
      mount(v, l);
      if (!plan.dice.length || sched.landAt <= deps.now()) {
        land(l);
        return;
      }
      v.render();
      syncFrame();
      // a page whose frames stop (a hidden tab) still lands on time
      l.timers.push(timers.set(() => land(l), Math.max(0, sched.landAt - deps.now())));
    },
    reveal(id) {
      const l = lives.find((x) => x.ev.id === id);
      if (l) land(l);
    },
    onLanded(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    throws: () => lives.map((l) => ({ id: l.ev.id, phase: l.phase, lane: l.lane })),
    clear() {
      for (const l of [...lives]) drop(l);
      stopFade();
      tray.hidden = true;
    },
    dispose() {
      for (const l of [...lives]) drop(l);
      stopFade();
      view?.dispose();
      view?.canvas.remove();
      view = null;
      tray.remove();
      listeners.clear();
    },
  };
}
