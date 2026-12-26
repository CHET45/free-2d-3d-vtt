// What the parts of the layer of figurines share: the figurines on this page, the one in hand, what is marked and posed.

import type { RingWay } from '../../engine/table/state/stride.ts';
import type { TokenDisplay } from '../../engine/table/tokens/types.ts';
import type { createEdgeHold } from '../../engine/stage-keys.ts';
import type { PlateData } from '../../engine/table/tokens/plates.ts';
import type { Id } from '../../shared/model.ts';
import type { Place } from './sides.ts';
import type { BesideDoor, TokenPose2d } from './types.ts';

/** A figurine whose card has not arrived, or without a colour. */
export const BARE_COLOR = '#8a8f98';
export const SELECT_COLOR = '#ffd36b';

export interface Entry {
  d: TokenDisplay;
  /** Where it stands now, metres. */
  x: number;
  z: number;
  /** The disc is drawn so far off it still, on its way out of the hand. */
  ox: number;
  oz: number;
  ry: number;
  cells: number;
  r: number;
  plate: PlateData | null;
  picture: string | null;
  /** Feet over its floor (Token.height); 0: on it. */
  height: number;
  /** Where its plate stands (./sides.ts), the spot of the figurine and the zoom it was chosen for; absent: not chosen yet, all of it over the disc. */
  side?: Place & { x: number; z: number; scale: number };
}

export interface Drag {
  id: Id;
  /** Where it stood when taken. */
  from: [number, number];
  ry0: number;
  /** From the pointer's map point to the figurine's middle. */
  ox: number;
  oz: number;
  /** The spot it would land on now. */
  to: [number, number];
  /** Where the hand holds it. */
  hand: [number, number];
  ry: number;
  moved: boolean;
  /** A finger covers what lies under it: the read-out stands over it. */
  touch: boolean;
  /** Which edges slide the map under this finger (stage-keys.ts). */
  edge: ReturnType<typeof createEdgeHold>;
  /** Taken out of the hand by the pause of the table; the finger may still be down. */
  over?: true;
  /** Led by the arrows, not by a hand: Enter puts it down. */
  keys?: true;
}

export interface LayerState {
  readonly entries: Map<Id, Entry>;
  /** Rings round figurines, by the name of who asked. */
  readonly marks: Map<string, { ids: Set<Id>; color: string }>;
  /** The figurine in hand, of a pointer or of the keys. */
  drag: Drag | null;
  hovered: Id | null;
  /** What effects add to the figurines, all channels together. */
  poses: ReadonlyMap<Id, TokenPose2d>;
  /** The second line of the drag's read-out. */
  note: { text: string; warn: boolean; way: RingWay | null } | null;
  plateHidden: ((id: Id, x: number, z: number) => boolean) | null;
  /** The door under the pointer (engine2d/doors.ts). */
  beside: BesideDoor;
  live: boolean;
}

export const createState = (): LayerState => ({
  entries: new Map(), marks: new Map(), drag: null, hovered: null, poses: new Map(), note: null, plateHidden: null, beside: () => null, live: true,
});

/** Its disc is there to be seen, with its letter or face: no effect made it invisible on this page, and the fog leaves it. */
export const facesIn = ({ poses, plateHidden }: LayerState, e: Entry): boolean =>
  (poses.get(e.d.id)?.alpha ?? 1) > 0.01 && !(plateHidden?.(e.d.id, e.x, e.z) ?? false);

/** It goes without a name, and so does all else that stands by it: an effect has it, or the fog. */
export const bareIn = ({ poses, plateHidden }: LayerState, e: Entry): boolean => {
  const pose = poses.get(e.d.id);
  return (pose !== undefined && (!pose.chrome || pose.alpha <= 0.01)) || (plateHidden?.(e.d.id, e.x, e.z) ?? false);
};

/** Where a disc is drawn: under the hand, on its way out of it, else where the figurine stands. */
export const placeOf = ({ drag }: LayerState, e: Entry): [number, number] =>
  (drag?.id === e.d.id ? [drag.hand[0], drag.hand[1]] : [e.x + e.ox, e.z + e.oz]);

/** The figurines as they are drawn: the one under the pointer, the chosen one and the one in hand over the rest. */
export function inOrder({ entries, drag, hovered }: LayerState, chosen: Id | null): Entry[] {
  const rank = (e: Entry) => (drag?.id === e.d.id ? 3 : e.d.id === chosen ? 2 : e.d.id === hovered ? 1 : 0);
  return [...entries.values()].sort((a, b) => rank(a) - rank(b));
}
