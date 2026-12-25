// What a press, a drag, a tap, a click and a hover on the canvas mean for the figurines. The arbiter of the
// page owns the listeners, the tap test and the cursor; this module sees the scene through `PointerDeps`,
// so a test drives it with fakes.
//
// A figurine of the viewer drags at once. One that the viewer moves as the GM has to be selected first:
// the GM orbits the camera with the same button, and a stray orbit must not shove a figurine. A tap on
// the selected figurine takes it in hand, which is the tool mode `move-token`: unlike a drag, a carry
// leaves the camera free, so the view can be turned and a level switched before the figurine is put down.

import * as THREE from 'three';
import type { Gesture, InputHandler, InputMode } from '../../input-core.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { FACING_STEP, facingAlong } from './math.ts';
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
  /** `touch`: a finger, which gets a wider reach than a mouse. */
  pick(clientX: number, clientY: number, touch: boolean): Id | null;
  /** The floor under a screen point. */
  ground(clientX: number, clientY: number): THREE.Vector3 | null;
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
  out: Pick<TokenManagerOptions, 'onSelect' | 'onGrab' | 'onMove' | 'onRelease'>;
}

export interface TokenPointer {
  readonly layer: InputHandler;
  /** Escape: a drag in progress returns to its start. True when there was one. */
  cancelDrag(): boolean;
  /** Token being dragged or carried, or null. */
  inHand(): Id | null;
  /** The token may no longer be moved or its level hid: what holds it ends as cancelled. */
  cancel(id: Id): void;
  /** The token is gone: what holds it ends, and nothing is told to anyone. */
  drop(id: Id): void;
}

/** Positions of a figurine in hand go out no more often than this, ms; the last one always. */
const MOVE_EVERY = 120;
const CARRY = 'move-token';
const CARRY_TIP = t('Щёлкните, куда поставить · Esc — отмена');
const NO_FLOOR = t('Сюда фигурку не поставить');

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
  /** The press or drag the arbiter holds right now. */
  let drag: (Drag & { cancel(): void; silence(): void }) | null = null;
  let carried: Id | null = null;
  /** The carry ended with the figurine put down, not put back. */
  let placed = false;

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
      const from = t.p.clone();
      const fromUp = upOf(t);
      const ry = facingAlong(from.x, from.z, spot.x, spot.z, t.ry);
      placed = true;
      d.put(id, spot, ry);
      d.measure({ id, from, fromUp, to: spot, over: 'figure' });
      d.out.onMove(id, [spot.x, spot.y, spot.z], ry, true, [...FLOOR]);
      d.leaveMode(CARRY);
      return true;
    },
    hover(p) {
      const id = carried;
      const t = id === null ? null : d.token(id);
      if (id !== null && t) {
        const spot = d.pick(p.x, p.y, false) === id ? null : d.ground(p.x, p.y);
        d.measure(spot ? { id, from: t.p, fromUp: upOf(t), to: spot, over: 'spot' } : null);
      }
      return { tip: CARRY_TIP, cursor: 'crosshair' };
    },
    // any end but a placement puts the figurine back: Escape, another tool, a click on the figurine itself
    exit() {
      const id = carried;
      if (id === null) return;
      carried = null;
      d.setHand(null, null);
      if (placed) return;
      d.measure(null);
      d.out.onRelease(id);
    },
  };

  const startCarry = (id: Id): void => {
    carried = id;
    placed = false;
    d.out.onGrab(id);
    d.setHand(id, 'carry');
    d.enterMode(carry);
  };

  /** `offX`, `offY`: where on the figurine the pointer took hold, in pixels from its feet. */
  const startDrag = (id: Id, offX: number, offY: number): Gesture => {
    const start = new THREE.Vector3();
    const at = new THREE.Vector3();
    let startRy = 0;
    let startUp: Vec3 = [0, 1, 0];
    let ry = 0;
    /** Where the facing was last taken from: it turns only after a real step away from here. */
    let turnedX = 0;
    let turnedZ = 0;
    let lastSent = -Infinity;

    const finish = (): void => {
      state.live = false;
      if (drag === state) drag = null;
      if (state.grabbed) d.setHand(null, null);
    };

    const state: Drag & { cancel(): void; silence(): void } = {
      id,
      live: true,
      grabbed: false,
      moved: false,
      streamed: false,
      // Positions that went out are held by the server and by other screens: only a final move brings them back.
      // When none went out, the table hears a release and nothing was ever sent.
      cancel() {
        if (!state.live) return;
        finish();
        if (!state.grabbed) return;
        d.measure(null);
        if (state.moved) d.back(id, start, startRy, startUp);
        if (state.streamed) d.out.onMove(id, [start.x, start.y, start.z], startRy, true, startUp);
        else d.out.onRelease(id);
      },
      silence() {
        if (!state.live) return;
        finish();
        if (state.grabbed) d.measure(null);
      },
    };
    drag = state;

    return {
      move(p) {
        if (!state.live) return;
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
        const now = d.now();
        if (now - lastSent < MOVE_EVERY) return;
        lastSent = now;
        state.streamed = true;
        d.out.onMove(id, [at.x, at.y, at.z], ry, false, [...FLOOR]);
      },
      end(_p, how) {
        if (!state.live) return;
        if (how === 'cancel') return state.cancel();
        if (how === 'tap') {
          finish();
          d.measure(null);
          const t = d.token(id);
          if (!t) return;
          if (t.canMove && d.selected() === id) startCarry(id);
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
        return startDrag(id, p.x - fx, p.y - fy);
      },
      click(p) {
        d.measure(null);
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
        const id = d.pick(p.x, p.y, false);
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
    drop(id) {
      if (drag?.id === id) drag.silence();
      if (carried !== id) return;
      carried = null;
      d.setHand(null, null);
      d.measure(null);
      d.leaveMode(CARRY);
    },
  };
}
