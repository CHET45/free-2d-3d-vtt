// The walls, doors and floors of a 2D map, and what a viewer sees past them.

import type { FloorsView } from '../map2d.ts';

/** A door of the 2D map as a viewer gets it. */
export interface DoorView {
  id: string;
  a: [number, number];
  b: [number, number];
  open: boolean;
  /** The GM alone opens it. */
  gm?: true;
  /** No player is told of it while it is closed. For the GM alone. */
  secret?: true;
  /** The floor above the map it is on. */
  floor?: string;
}

/**
 * What one viewer sees past the walls of the 2D map (server/walls.ts), whole each time: a player what his characters
 * see, the GM what all the characters of the players see together. The walls themselves are never sent to a player.
 */
export interface WallsView {
  /** The areas seen now, one round each figurine's eye, and in the dark the pieces of what is lit too: polygons in metres of the map. */
  areas: Array<Array<[number, number]>>;
  /**
   * In the dark, for each of `areas` the edges where the light ends and not a wall: runs of them, the point a run begins
   * at and how many edges it has. The page draws those soft.
   */
  fade?: number[][];
  /** What was seen up to now, the present included: a bit per cell of the map, row by row, the lowest bit first, in base64. */
  seen: { cols: number; rows: number; bits: string };
  /** Those the characters see now; the GM gets every door. */
  doors: DoorView[];
  /** A player without a figurine on the map may put his own down: the map has a point where they come in. */
  enter?: true;
  /** The same of the floors above the viewer knows of, the lowest first. */
  floors?: Array<Pick<WallsView, 'areas' | 'fade' | 'seen'> & { id: string }>;
}

/** The walls a viewer knows, metres: four numbers a piece, `x, z` of one end and of the other. */
export interface KnownWalls {
  walls: number[];
  /** Those one sees over. */
  low: number[];
  /** The ways through: of a door that is out of sight nobody says how it stands now. */
  doors: number[];
}

export interface WallRequests {
  /**
   * Opens or closes a door of the 2D map: the GM any, a player one his character sees and stands by, unless the GM kept
   * it to himself. What everybody sees after it comes as the event `walls`.
   */
  'door:set':       { req: { id: string; open: boolean };                                res: {} };
  /** GM only: every character forgets what of the map it saw before; what it sees now stays seen. */
  'walls:forget':   { req: {};                                                       res: {} };
  /**
   * GM only: a floor above the 2D map is shown to every player, or taken back from those whose characters have not been
   * there. Who knows of what comes as the event `floors`.
   */
  'floor:show':     { req: { id: string; on: boolean };                                res: {} };
  /** GM only: `WallsView` of this page shows what the characters of that player see; null: of all the players together. */
  'walls:as':       { req: { name: string | null };                                  res: {} };
  /**
   * The walls of the 2D map this viewer knows, for a page that raises them (engine/map3d); a page asks anew after each
   * event `walls` and `mask`. A player gets the pieces his characters saw, and no word of a closed secret door.
   * `floor`: those of a floor above; nothing when he does not know of it.
   */
  'walls:parts':    { req: { floor?: string };                                        res: KnownWalls };
}

export interface WallEvents {
  /** What this viewer sees past the walls of the 2D map changed; null: the map has no walls any more. */
  walls(v: WallsView | null): void;
  /** The floors above the 2D map this viewer knows of are others now; null: none. It comes before what stands on them. */
  floors(v: FloorsView | null): void;
}
