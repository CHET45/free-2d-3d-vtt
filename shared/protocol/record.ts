// The recording of a session: its state, its start and stop, the places the chronicle names.

import type { Vec3 } from '../model.ts';

export interface PlaySessionStatus {
  rev: number;
  active: boolean;
  id: string | null;
  startedAt: number | null;
  stoppedAt: number | null;
  hasStart: boolean;
  /** The other scenes the table was on in this session, by their titles: a return to the start leaves them as they are. */
  others?: string[];
  /** The table came here in the middle of the session: the start is the first time it came. */
  came?: true;
  /** The fog of war is on and the start has nothing of what was explored then: a return leaves that as it is. */
  fogStays?: true;
  /** While recording: lines do not reach the disk, `why` in Russian. `stopped`: no more is written until the session is started anew. */
  trouble?: { stopped: boolean; why: string };
}

/**
 * A place of the scene as the GM page knows it, GM places included, for the server's chronicle: the name and the world
 * point the place frames. GM only; never forwarded to anybody. `box`: a zone the place covers, world metres; a point inside
 * a box is named by the box alone, the smallest when boxes nest, before the nearest point is looked for.
 */
export interface ChroniclePlace { name: string; p: Vec3; box?: { min: Vec3; max: Vec3 } }

export interface RecordRequests {
  'session:control': { req: { action: 'start' | 'stop' | 'reset'; rev: number }; res: { status: PlaySessionStatus } };
  /** The GM page, on every connect: the places of the scene, so the chronicle can say where things happen. */
  'chronicle:places': { req: { places: ChroniclePlace[] };                           res: {} };
}

export interface RecordEvents {
  'session:state'(status: PlaySessionStatus): void;
}
