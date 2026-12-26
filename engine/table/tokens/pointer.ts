// What a press, a drag, a tap, a click and a hover on the canvas mean for the figurines. The arbiter of the
// page owns the listeners, the tap test and the cursor; this module sees the scene through `PointerDeps`,
// so a test drives it with fakes.
//
// A figurine of the viewer drags at once. One that the viewer moves as the GM has to be selected first:
// the GM orbits the camera with the same button, and a stray orbit must not shove a figurine. A tap on
// the selected figurine takes it in hand, which is the tool mode `move-token`: unlike a drag, a carry
// leaves the camera free, so the view can be turned and a level switched before the figurine is put down.
//
// Without a mouse the arrows lead the selected figurine: the first one takes it in hand as a carry (the camera stays
// free), each one moves it a step across the floor (along the grid line nearest the view) as a drag to that spot would:
// it slides along what is in the way, and the others see it go. Enter leaves it there, Escape brings it back.

import * as THREE from 'three';
import type { Gesture, InputHandler, InputMode, Pointer } from '../../input-core.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { FACING_STEP, facingAlong } from './math.ts';
import { gridWay } from './screen.ts';
import { FT } from '../../../shared/units.ts';
import { ARROWS, enterOnStage, onStage } from '../../stage-keys.ts';
import type { TokenManagerOptions } from './types.ts';
import { t } from '../../../shared/i18n.ts';

/** Every spot a drag or a carry finds is a floor: players' figurines never climb walls by hand, the GM's neither. */
const FLOOR: Readonly<Vec3> = [0, 1, 0];
const upOf = (t: PointerToken): Vec3 => (t.up ? [t.up.x, t.up.y, t.up.z] : [0, 1, 0]);

/** A figurine as the pointer needs it. */
export interface PointerToken {
  name: string;
  hidden: boolean;
  own: boolean;
  canMove: boolean;
  blocked: string | null;
  /** Why its look is not shown as asked, for a viewer who may change it. */
  problem: string | null;
  /** Where it stands now. Live: copy it to keep it. */
  p: THREE.Vector3;
  ry: number;
  /** The normal under its feet now; +Y when absent. Live: copy it to keep it. */
  up?: THREE.Vector3;
  /** Client coordinates of its feet. */
  feetOnScreen(): [number, number];
}

/** The distance read-out: from where the figurine stood to where it is, or to the spot it would go to. */
export interface MeasureRequest {
  id: Id;
  from: THREE.Vector3;
  /** The surface the figurine stood on at `from`; +Y when absent. `to` is always a floor. */
  fromUp?: Vec3;
  to: THREE.Vector3;
  /** Where the label sits: over the head of the figurine at `to`, or just over the bare spot. */
  over: 'figure' | 'spot';
}

export interface PointerDeps {
  /** Milliseconds, monotonic. */
  now(): number;
  /** Calls `fn` once after `ms`; the function returned calls it off. */
  later(fn: () => void, ms: number): () => void;
  /** `touch`: a finger, which gets a wider reach than a mouse. */
  pick(clientX: number, clientY: number, touch: boolean): Id | null;
  /** A door under the pointer, beyond the edge of the figurine a pick would take there: what a click on it does. A drag takes the figurine. */
  door?(p: Pointer): (() => void) | null;
  /** The floor under a screen point; `from`: the arrows look for it, the way there is a drag's from this spot. */
  ground(clientX: number, clientY: number, from?: THREE.Vector3): THREE.Vector3 | null;
  token(id: Id): PointerToken | null;
  selected(): Id | null;
  /** Local, immediate: the token in hand follows without a glide; it stands on a floor. */
  put(id: Id, p: THREE.Vector3, ry: number): void;
  /** Start a glide back (cancel), onto the surface it was taken from. */
  back(id: Id, p: THREE.Vector3, ry: number, up?: Vec3): void;
  setHand(id: Id | null, how: 'drag' | 'carry' | null): void;
  setHover(id: Id | null): void;
  /** null hides the read-out. */
  measure(m: MeasureRequest | null): void;
  enterMode(mode: InputMode): void;
  leaveMode(id: string): void;
  hint(text: string): void;
  /** Whether a drag takes this figurine of the GM's though it is not the one selected. */
  grip?(id: Id): boolean;
  /** Client coordinates of a world point: where the arrows look for the floor of their next step. */
  onScreen?(p: THREE.Vector3): [number, number];
  /** Where the camera looks along the floor, a unit [x, z]. */
  ahead?(): [number, number];
  /** The arrows led the figurine's spot here: the view may follow it. */
  led?(p: THREE.Vector3): void;
  out: Pick<TokenManagerOptions, 'onSelect' | 'onGrab' | 'onMove' | 'onBack' | 'onRelease'>;
}

export interface TokenPointer {
  readonly layer: InputHandler;
  /** Escape: a drag in progress returns to its start. True when there was one. */
  cancelDrag(): boolean;
  /** Token being dragged or carried, or null. */
  inHand(): Id | null;
  /** The token may no longer be moved or its level hid: what holds it ends as cancelled. */
  cancel(id: Id): void;
  /** The page lost the keys: a figurine the arrows moved goes back, as one in a drag does. False when they moved none. */
  keysGone(): boolean;
  /** The token is gone: what holds it ends, and nothing is told to anyone. */
  drop(id: Id): void;
  /**
   * An arrow, `dx` right and `dy` down the screen: the selected figurine (or the one carried) is taken in hand and its
   * spot goes a step that way. False when the arrow is not for a figurine (none selected, another's).
   */
  step(dx: number, dy: number): boolean;
  /** Enter: the figurine the arrows lead is put on its spot. False when the arrows lead none. */
  place(): boolean;
  /** Where the finger carrying a figurine is now, client pixels, and where it pressed; null without one (a mouse's drag neither). */
  finger(): { x: number; y: number; from: Point } | null;
  /** The view moved under a finger that stands still: the figurine in it goes on to the floor under the finger now. */
  again(): void;
}

/** Positions of a figurine in hand go out no more often than this, ms; the one it rests on when the wait is over, the last one always. */
const MOVE_EVERY = 120;
const CARRY = 'move-token';
const CARRY_TIP = t('Щёлкните, куда поставить · Esc — отмена');
const NO_FLOOR = t('Сюда фигурку не поставить');
const NO_WAY = t('Дальше не пройти');
const KEY_TIP = t('Стрелки — шаг · Enter — поставить · Esc — отмена');
/** One press of an arrow: five feet, a cell of the rules. */
export const KEY_STEP_M = 5 * FT;
/** The pieces a step is looked for in. */
const PIECES = 6;
/** A step is refused when the floor it finds lies less than this share of it the asked way (a wall, an edge). */
const STEP_SHARE = 0.5;

interface Point { x: number; y: number }

interface Drag {
  id: Id;
  /** False once the gesture is over for this module, whatever the arbiter still sends. */
  live: boolean;
  /** The pointer left the tap radius: the table was told, the figurine is in hand. */
  grabbed: boolean;
  /** The figurine was put somewhere at least once. */
  moved: boolean;
  /** A position went out, so other screens hold it. */
  streamed: boolean;
}

function tipFor(tok: PointerToken, selected: boolean): string {
  const name = tok.hidden ? t`${tok.name} · скрыт` : tok.name;
  let tip = name;
  if (!tok.canMove) tip = tok.own && tok.blocked ? `${name} — ${tok.blocked}` : name;
  else if (selected) tip = t`${name} — щёлкните ещё раз, чтобы взять в руку`;
  else if (tok.own) tip = t`${name} — перетащите или щёлкните`;
  else tip = t`${name} — щёлкните, чтобы выбрать`;
  return tok.problem ? `${tip} · ${tok.problem}` : tip;
}

export function createPointer(d: PointerDeps): TokenPointer {
  /** The press or drag the arbiter holds right now; `last`, the pointer it last moved with. */
  let drag: (Drag & { cancel(): void; silence(): void; last?: Pointer; gesture?: Gesture; press: Point }) | null = null;
  let carried: Id | null = null;
  /** The carry ended with the figurine put down, not put back. */
  let placed = false;
  /** Where the arrows took the carried figurine from; null while they have not moved it. */
  let led: { p: THREE.Vector3; up: Vec3; ry: number } | null = null;
  let steppedAt = -Infinity;

  const carry: InputMode = {
    id: CARRY,
    cursor: 'crosshair',
    click(p) {
      const id = carried;
      const t = id === null ? null : d.token(id);
      if (id === null || !t) return true;
      if (d.pick(p.x, p.y, !p.mouse) === id) {
        d.leaveMode(CARRY);
        return true;
      }
      const spot = d.ground(p.x, p.y);
      if (!spot) {
        d.hint(NO_FLOOR);
        return true;
      }
      putDown(id, t, spot);
      return true;
    },
    key(k) {
      if (k.handled) return false;
      const way = ARROWS[k.code];
      if (way) {
        if (!onStage()) return false;
        // a held key is faster than the spots go out: one left out would make a straight line of a corner
        return (k.repeat && d.now() - steppedAt < MOVE_EVERY) || step(way[0], way[1]);
      }
      if (k.code === 'Enter' || k.code === 'NumpadEnter') return enterOnStage() && place();
      return false;
    },
    hover(p) {
      const id = carried;
      const t = id === null ? null : d.token(id);
      if (id !== null && t) {
        const spot = d.pick(p.x, p.y, false) === id ? null : d.ground(p.x, p.y);
        d.measure(spot ? { id, from: led?.p ?? t.p, fromUp: led?.up ?? upOf(t), to: spot, over: 'spot' } : null);
      }
      return { tip: CARRY_TIP, cursor: 'crosshair' };
    },
    // any end but a placement puts the figurine back: Escape, another tool, a click on the figurine itself
    exit() {
      const id = carried;
      const back = led;
      led = null;
      if (id === null) return;
      carried = null;
      d.setHand(null, null);
      if (placed) return;
      d.measure(null);
      if (back === null) return d.out.onRelease(id);
      // its steps went out: the other screens hold them
      d.back(id, back.p, back.ry, back.up);
      d.out.onBack(id, [back.p.x, back.p.y, back.p.z], back.ry, back.up);
    },
  };

  /** The carried figurine is put on `spot`, facing the way it went: one final move, the end of the carry. */
  const putDown = (id: Id, t: PointerToken, spot: THREE.Vector3): void => {
    const from = led?.p ?? t.p.clone();
    const fromUp = led?.up ?? upOf(t);
    const ry = facingAlong(t.p.x, t.p.z, spot.x, spot.z, t.ry);
    placed = true;
    d.put(id, spot, ry);
    d.measure({ id, from, fromUp, to: spot, over: 'figure' });
    d.out.onMove(id, [spot.x, spot.y, spot.z], ry, true, [...FLOOR]);
    d.leaveMode(CARRY);
  };

  function step(dx: number, dy: number): boolean {
    // a hand holds one: the arrows wait for it
    if (drag?.grabbed) return true;
    const id = carried ?? d.selected();
    const t = id === null ? null : d.token(id);
    if (id === null || !t || !d.onScreen || !d.ahead) return false;
    if (!t.canMove) {
      // another's figurine is only looked at: the arrows move the view
      if (t.own && t.blocked) d.hint(t.blocked);
      return t.own;
    }
    if (carried === null) startCarry(id);
    const from = t.p.clone();
    // along the grid line nearest to where the camera looks: up the screen is away from it
    const [fx, fz] = gridWay(d.ahead());
    const mx = -fz * dx - fx * dy;
    const mz = fx * dx - fz * dy;
    // in short pieces, as a hand goes: past the jamb of a door the figurine comes back to the line it was led along
    let spot: THREE.Vector3 | null = null;
    for (let i = 1; i <= PIECES; i++) {
      const far = (KEY_STEP_M * i) / PIECES;
      const [sx, sy] = d.onScreen(new THREE.Vector3(from.x + mx * far, from.y, from.z + mz * far));
      spot = d.ground(sx, sy, spot ?? from) ?? spot;
    }
    if (!spot) {
      d.hint(NO_FLOOR);
      return true;
    }
    if ((spot.x - from.x) * mx + (spot.z - from.z) * mz < KEY_STEP_M * STEP_SHARE) {
      d.hint(NO_WAY);
      return true;
    }
    // after what slid it past a wall may have said
    if (led === null) d.hint(KEY_TIP);
    led ??= { p: from, up: upOf(t), ry: t.ry };
    steppedAt = d.now();
    const ry = facingAlong(from.x, from.z, spot.x, spot.z, t.ry);
    d.put(id, spot, ry);
    d.measure({ id, from: led.p, fromUp: led.up, to: spot, over: 'figure' });
    d.out.onMove(id, [spot.x, spot.y, spot.z], ry, false, [...FLOOR]);
    d.led?.(spot);
    return true;
  }

  function place(): boolean {
    const id = carried;
    const t = id === null ? null : d.token(id);
    if (id === null || !t || led === null) return false;
    putDown(id, t, t.p.clone());
    return true;
  }

  const startCarry = (id: Id): void => {
    carried = id;
    placed = false;
    d.out.onGrab(id);
    d.setHand(id, 'carry');
    d.enterMode(carry);
  };

  /** `offX`, `offY`: where on the figurine the pointer took hold, in pixels from its feet; `press`: where on the page. */
  const startDrag = (id: Id, offX: number, offY: number, press: Point): Gesture => {
    const start = new THREE.Vector3();
    const at = new THREE.Vector3();
    let startRy = 0;
    let startUp: Vec3 = [0, 1, 0];
    let ry = 0;
    /** Where the facing was last taken from: it turns only after a real step away from here. */
    let turnedX = 0;
    let turnedZ = 0;
    let lastSent = -Infinity;
    /** Calls off the position that waits to go out. */
    let waiting: (() => void) | null = null;

    const send = (): void => {
      waiting = null;
      lastSent = d.now();
      state.streamed = true;
      d.out.onMove(id, [at.x, at.y, at.z], ry, false, [...FLOOR]);
    };

    const finish = (): void => {
      state.live = false;
      waiting?.();
      waiting = null;
      if (drag === state) drag = null;
      if (state.grabbed) d.setHand(null, null);
    };

    const state: NonNullable<typeof drag> = {
      id,
      press,
      live: true,
      grabbed: false,
      moved: false,
      streamed: false,
      // Positions that went out are held by the server and by other screens: the table brings them back.
      // When none went out, the table hears a release and nothing was ever sent.
      cancel() {
        if (!state.live) return;
        finish();
        if (!state.grabbed) return;
        d.measure(null);
        if (state.moved) d.back(id, start, startRy, startUp);
        if (state.streamed) d.out.onBack(id, [start.x, start.y, start.z], startRy, startUp);
        else d.out.onRelease(id);
      },
      silence() {
        if (!state.live) return;
        finish();
        if (state.grabbed) d.measure(null);
      },
    };
    drag = state;

    const gesture: Gesture = {
      move(p) {
        if (!state.live) return;
        state.last = p;
        const t = d.token(id);
        if (!t) return state.silence();
        if (!t.canMove) return state.cancel();
        if (!state.grabbed) {
          state.grabbed = true;
          start.copy(t.p);
          at.copy(t.p);
          startRy = ry = t.ry;
          startUp = upOf(t);
          turnedX = start.x;
          turnedZ = start.z;
          d.out.onGrab(id);
          d.setHand(id, 'drag');
        }
        const spot = d.ground(p.x - offX, p.y - offY);
        // over the sky or a surface nothing stands on, it waits at the last spot that had a floor
        if (!spot) return;
        if (Math.hypot(spot.x - turnedX, spot.z - turnedZ) >= FACING_STEP) {
          ry = facingAlong(turnedX, turnedZ, spot.x, spot.z, ry);
          turnedX = spot.x;
          turnedZ = spot.z;
        }
        at.copy(spot);
        state.moved = true;
        d.put(id, at, ry);
        d.measure({ id, from: start, fromUp: startUp, to: at, over: 'figure' });
        const wait = lastSent + MOVE_EVERY - d.now();
        if (wait <= 0) {
          waiting?.();
          send();
        } else {
          // no further move may come: a hand at rest keeps the figurine where others still have to see it
          waiting ??= d.later(send, wait);
        }
      },
      end(p, how) {
        if (!state.live) return;
        if (how === 'cancel') return state.cancel();
        if (how === 'tap') {
          finish();
          d.measure(null);
          const t = d.token(id);
          if (!t) return;
          const door = d.door?.(p) ?? null;
          if (door !== null) door();
          else if (t.canMove && d.selected() === id) startCarry(id);
          else d.out.onSelect(id);
          return;
        }
        finish();
        if (!state.grabbed) return;
        if (state.moved) {
          d.out.onMove(id, [at.x, at.y, at.z], ry, true, [...FLOOR]);
        } else {
          d.measure(null);
          d.out.onRelease(id);
        }
      },
    };
    state.gesture = gesture;
    return gesture;
  };

  return {
    layer: {
      down(p) {
        // Alt+click belongs to the marks; «Мимо клеток» of a tablet is no key
        if (p.alt && !p.kept) return null;
        const id = d.pick(p.x, p.y, !p.mouse);
        const t = id === null ? null : d.token(id);
        if (id === null || !t) return null;
        if (!t.canMove) {
          if (t.own && t.blocked) d.hint(t.blocked);
          return null;
        }
        if (!t.own && d.selected() !== id && d.grip?.(id) !== true) return null;
        const [fx, fy] = t.feetOnScreen();
        return startDrag(id, p.x - fx, p.y - fy, { x: p.x, y: p.y });
      },
      click(p) {
        d.measure(null);
        const door = d.door?.(p) ?? null;
        if (door !== null) {
          door();
          return true;
        }
        const id = d.pick(p.x, p.y, !p.mouse);
        if (id !== null) {
          d.out.onSelect(id);
          return true;
        }
        // not used: the place under the pointer, if any, still gets this click
        if (d.selected() !== null) d.out.onSelect(null);
        return false;
      },
      hover(p) {
        // over a door the things under the figurines say what it is
        const id = d.door?.(p) ? null : d.pick(p.x, p.y, false);
        const t = id === null ? null : d.token(id);
        if (id === null || !t) {
          d.setHover(null);
          return null;
        }
        d.setHover(id);
        const selected = d.selected() === id;
        return { tip: tipFor(t, selected), cursor: t.canMove && (t.own || selected || d.grip?.(id) === true) ? 'grab' : 'pointer' };
      },
    },
    cancelDrag() {
      if (!drag?.grabbed) return false;
      drag.cancel();
      return true;
    },
    inHand: () => (drag?.grabbed ? drag.id : carried),
    cancel(id) {
      if (drag?.id === id) drag.cancel();
      if (carried === id) d.leaveMode(CARRY);
    },
    keysGone() {
      if (carried === null || led === null) return false;
      d.leaveMode(CARRY);
      return true;
    },
    drop(id) {
      if (drag?.id === id) drag.silence();
      if (carried !== id) return;
      carried = null;
      led = null;
      d.setHand(null, null);
      d.measure(null);
      d.leaveMode(CARRY);
    },
    step,
    place,
    finger() {
      const p = drag?.grabbed && drag.live ? drag.last : undefined;
      return p && drag && !p.mouse ? { x: p.x, y: p.y, from: drag.press } : null;
    },
    again() {
      const p = drag?.grabbed && drag.live ? drag.last : undefined;
      if (p) drag?.gesture?.move(p);
    },
  };
}
