// The pencil (shared/sketch.ts).

import type { Id } from '../model.ts';
import type { SketchChange, SketchPoint } from '../sketch.ts';

export interface SketchRequests {
  /**
   * The pencil (shared/sketch.ts): one line more, a colour of INKS and its points in metres, on a 3D scene with their heights. A player while
   * the GM lets the players draw (`Policy.playerDraw`). Refused 'limit' past SKETCH. Every screen, this one too, gets the
   * event `sketch` first.
   */
  'sketch:draw':    { req: { color: number; points: SketchPoint[] };                                       res: { id: Id } };
  /** Takes lines off: the GM any, a player his own; the others of `ids` stay. */
  'sketch:erase':   { req: { ids: Id[] };                                               res: { erased: number } };
  /** The GM: the whole drawing; a player: everything he drew. */
  'sketch:clear':   { req: {};                                                       res: { erased: number } };
}

export interface SketchEvents {
  /** Lines of the drawing on the 2D map new or seen otherwise, and those gone. */
  sketch(c: SketchChange): void;
}
