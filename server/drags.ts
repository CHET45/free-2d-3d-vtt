// The figurines players and the GM hold in their hands: where each was taken from, the way it was led, and the line of the
// chronicle its move leaves.

import type { Id, Token, Vec3 } from '../shared/model.ts';
import { point } from './chronicle.ts';
import type { ChronicleBody } from './chronicle.ts';
import { tokenName } from './chronicle-diff.ts';
import type { Crossings } from './fog-crossed.ts';
import type { Recorder } from './recorder.ts';
import type { TableSocket } from './table-types.ts';
import type { World } from './world.ts';

/** A move shorter than this, a turn on the spot, is no line of the chronicle. */
const MOVE_MIN_M = 0.01;
export const far = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) >= MOVE_MIN_M;

/** Spots kept of a drag round the walls: the eye looks from each when it ends. */
const TRAIL = 10;
/** The same under the fog of war of a 3D scene, where the way shows what the character passed. */
export const FOG_TRAIL = 48;

/** One more spot of a drag round the walls; a long way keeps every other one. */
export function goOn(trail: Vec3[], p: Vec3, max = TRAIL): void {
  const last = trail[trail.length - 1];
  if (last !== undefined && Math.hypot(last[0] - p[0], last[2] - p[2]) < 1) return;
  trail.push(point(p));
  if (trail.length > max) trail.splice(0, trail.length, ...trail.filter((_, i) => i % 2 === 1));
}

/**
 * A figurine in a hand: where it was taken, the screen that drags it, the spots it has been at on the way round the walls
 * or under the fog of war (one each metre or more), and where the last frame of the hand left it: to the last digit, since
 * `live` asks whether it still stands there.
 */
export interface Drag { from: Vec3; by: TableSocket; trail: Vec3[]; at: Vec3 }

/**
 * The figurines in hands. A drag sends many moves and only the final one is written. One that stands elsewhere than its
 * hand left it was moved by something else (a cast, a landing, an undo): that ended the drag, and it is none here.
 */
export interface InHand {
  get(id: Id): Drag | undefined;
  set(id: Id, drag: Drag): void;
  delete(id: Id): void;
  clear(): void;
  ids(): Id[];
}

export interface Drags {
  readonly dragFrom: InHand;
  readonly went: Map<Id, Vec3[]>;
  endDrag(id: Id, by: TableSocket): void;
  moveLine(t: Token, from: Vec3, to: Vec3, cause?: 'cast'): ChronicleBody;
}

export function createDrags(o: {
  world: Pick<World, 'token' | 'char'>;
  crossings: Pick<Crossings, 'note'>;
  /** The fog of war hides the scene from the players. */
  fogHides(): boolean;
  /**
   * A drag ended without its final move: every page is told where the figurine was left as of one put down. The frames
   * of a drag are sent so that one may be lost on its way, and a page that missed the last would show another place
   * than the table keeps until it loads anew.
   */
  left(t: Token): void;
} & Pick<Recorder, 'record' | 'safely' | 'placeOf'>): Drags {
  const { world: w, crossings, fogHides, record, safely, placeOf, left } = o;
  const held = new Map<Id, Drag>();
  const live = (id: Id): Drag | undefined => {
    const drag = held.get(id);
    const p = w.token(id)?.p;
    if (drag === undefined || p === undefined || drag.at.every((v, i) => v === p[i])) return drag;
    held.delete(id);
    return undefined;
  };
  const dragFrom: InHand = {
    get: live,
    set: (id, drag) => void held.set(id, drag),
    delete: (id) => void held.delete(id),
    clear: () => held.clear(),
    ids: () => [...held.keys()].filter((id) => live(id) !== undefined),
  };
  /** The ways of the drags that have ended, till the eyes have followed them. */
  const went = new Map<Id, Vec3[]>();
  /** A move line, with the place where the figurine went when the places are known. */
  const moveLine = (t: Token, from: Vec3, to: Vec3, cause?: 'cast'): ChronicleBody => {
    const line: ChronicleBody = { kind: 'token:move', token: t.id, name: tokenName(t, (id) => w.char(id)), from, to };
    const place = placeOf(to);
    if (place !== undefined) line.place = place;
    if (cause) line.cause = cause;
    return line;
  };
  /**
   * A drag that ends without its final move (a dropped page, a refused final move) ends where the figurine stands now:
   * the line is written for it, and the next move of the figurine starts from there, not from the old start. Only the
   * screen that drags ends its drag: another screen's refused move says nothing about it.
   */
  const endDrag = (id: Id, by: TableSocket) => {
    const drag = dragFrom.get(id);
    if (!drag || drag.by !== by) return;
    dragFrom.delete(id);
    const actor = by.data.actor;
    if (drag.trail.length > 0) went.set(id, drag.trail);
    const t = w.token(id);
    // the hand let go behind a wall: the eyes follow with the next change of the figurine
    if (t && actor.role === 'player' && fogHides()) crossings.note(t, drag.from, drag.trail, actor);
    if (t && far(drag.from, point(t.p))) safely(() => record(moveLine(t, drag.from, point(t.p)), actor), undefined);
    if (t) safely(() => left(t), undefined);
  };

  return { dragFrom, went, endDrag, moveLine };
}
