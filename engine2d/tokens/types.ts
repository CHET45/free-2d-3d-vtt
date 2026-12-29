// What the layer of figurines offers the rest of the flat map: its interface and the pose an effect gives a figurine.

import type { RingWay } from '../../engine/table/state/stride.ts';
import type { Id, Vec3 } from '../../shared/model.ts';
import type { DrawFrame } from '../app.ts';

/** What a figurine gives way to beside its rim. */
export type BesideDoor = (px: number, py: number) => { gap: number; tap: (() => void) | null } | null;

export interface TokenLayer2d {
  /** The figurine under a screen point (client pixels), or null. */
  pick(px: number, py: number, touch?: boolean): Id | null;
  /** Where a figurine is drawn now (the one in hand: under the hand), metres; null when it is not on this page. */
  at(id: Id): [number, number] | null;
  /** The same, but the one in hand: where it would land. What counts its way asks this. */
  landing(id: Id): [number, number] | null;
  /** Where a figurine stands by the table's state, the one in hand too (not where the hand holds it), metres. */
  rest(id: Id): [number, number] | null;
  /** The disc's radius, metres. */
  radius(id: Id): number;
  /** How high it stands over its floor, metres (Token.height); 0 on the floor or not on this page. */
  lift(id: Id): number;
  /** Where a figurine looks now, radians (0: down the picture). */
  facing(id: Id): number;
  /** Whether its disc is to be seen here now; false of one an effect made invisible or the fog closes: nothing on the map may tell of it. */
  shows(id: Id): boolean;
  /** Whether its name may stand by it here now: not while an effect took its plate or the fog closes it. What else stands by a figurine asks this. */
  named(id: Id): boolean;
  /** Every figurine drawn on this page now. */
  ids(): Id[];
  /** Rings round figurines in a colour (an aim's targets), by the name of who asks; an empty list clears them. */
  mark(by: string, ids: readonly Id[], color?: string): void;
  /**
   * What effects add to the figurines this frame (offset in metres, turn, scale, opacity, `chrome` false: no plate);
   * the whole set replaces the last one, an empty map ends them.
   */
  setPoses(poses: ReadonlyMap<Id, TokenPose2d>, channel?: string): void;
  /** Current displayed body, including all pose channels except an optional producer's own. */
  visual(id: Id, except?: string): { x: number; z: number; radius: number; facing: number; alpha: number } | null;
  /**
   * Puts a figurine on a spot as the hand does at the end of a drag: at once here, then to the server and `onDrop`.
   * `shown`: where it is drawn now, its disc glides from there.
   */
  land(id: Id, x: number, z: number, ry: number, shown?: { x: number; z: number }): void;
  /** After every final spot this page puts a figurine on, with the one it was taken from; returns the removal. */
  onDrop(fn: (id: Id, p: Vec3, from: [number, number]) => void): () => void;
  /** After each drawn frame of the figurines (positions may have moved). */
  onDraw(fn: (f: DrawFrame) => void): () => void;
  /** The plates that stand under their discs on this frame, CSS pixels: the chips of the lasting effects keep clear of them. */
  platesUnder(): ReadonlyArray<{ id: Id; x: number; y: number; w: number; h: number }>;
  /** Every plate to be read on this frame. */
  platesShown(): ReadonlyArray<{ id: Id; x: number; y: number; w: number; h: number }>;
  /** The figurine in hand (dragged) now, or null. */
  held(): Id | null;
  /** Where the figurine in hand was taken from, metres. */
  heldFrom(): [number, number] | null;
  /** Plates of the figurines this says hide (the GM's «Глазами игрока»: those under the fog); null shows them all. */
  hidePlates(fn: ((id: Id, x: number, z: number) => boolean) | null): void;
  /**
   * The door at a screen point, `gap` metres from it: past its own rim a figurine leaves a click, a tap and the hover to
   * a door nearer than the rim (engine2d/doors.ts); null for no door there. `tap` is null
   * for a door the viewer cannot open: it takes the hover alone.
   */
  yieldTo(fn: BesideDoor): void;
  /** A second line of the drag's read-out (the speed ring's «осталось …»); null for none. `warn`: over the speed; `way`: the drag as the speed counts it. */
  setNote(text: string | null, warn?: boolean, way?: RingWay): void;
  dispose(): void;
}

export interface TokenPose2d { dx: number; dz: number; turn: number; scale: number; alpha: number; chrome: boolean }
