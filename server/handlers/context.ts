// What the handlers of the requests work with. Each family of requests is a module of its own here, named as its family in
// shared/protocol/, and gives back a handler for every request of `…Requests`; session.ts opens the parts and hands them over
// as one object, `TableDeps`. State that belongs to one family lives in that family's module.

import type { Lang } from '../../shared/i18n.ts';
import type { Id, Token, Vec3 } from '../../shared/model.ts';
import type { Ack, Requests } from '../../shared/protocol.ts';
import type { Assets } from '../assets.ts';
import type { LiveCasts } from '../casts.ts';
import type { Drags } from '../drags.ts';
import type { Encounters } from '../encounters.ts';
import type { Fanout } from '../fanout.ts';
import type { Crossings } from '../fog-crossed.ts';
import type { Fog } from '../fog.ts';
import type { Follow } from '../follow.ts';
import type { Identity } from '../identity.ts';
import type { Helper } from '../helper.ts';
import type { Journal } from '../journal.ts';
import type { Library } from '../library.ts';
import type { OpEnv, OpResult, Touched } from '../ops.ts';
import type { Party } from '../party.ts';
import type { PlaySessions } from '../play-session.ts';
import type { PlayerKeys } from '../player-keys.ts';
import type { Recorder } from '../recorder.ts';
import type { RollAsks } from '../roll-asks.ts';
import type { Rolls } from '../rolls.ts';
import type { CastSaves } from '../cast-saves.ts';
import type { Shown } from '../shown.ts';
import type { SightStore } from '../sight.ts';
import type { Sketch } from '../sketch.ts';
import type { Sound } from '../sound.ts';
import type { TableIo, TableSocket } from '../table-types.ts';
import type { TvDoor } from '../tv-door.ts';
import type { Undo } from '../undo.ts';
import type { Backups } from '../store/backups.ts';
import type { Walls } from '../walls.ts';
import type { OpenWorld, World } from '../world.ts';

/**
 * What a request waits for after the lane: the files it changed. The lane holds only the synchronous part (check,
 * change, fan out); the answer follows the write outside it, so one slow file never holds the moves, rolls and casts of
 * every screen (still no answer before the file).
 */
export interface After {
  durable: boolean; wait: Promise<void> | null;
  /** The change outlives a stop of the computer from here on: only then is it one that was done (answers.ts `done`). Absent: at once. */
  kept?: Promise<void>;
}

export type Handler<E extends keyof Requests> = (s: TableSocket, req: Requests[E]['req'], after: After) => Promise<Ack<Requests[E]['res']>>;
/** A handler for every request of a family: one left out fails tsc. */
export type Family<R> = { [E in keyof R & keyof Requests]: Handler<E> };
export type Handlers = Family<Requests>;

export interface TableDeps extends Recorder, Drags,
  Pick<Identity, 'door' | 'players' | 'announceRoster' | 'enforceKeys' | 'handKeys' | 'announceKeys' | 'lockedOut' | 'forgetViewer' | 'evictScreens'>,
  Pick<Follow, 'tellSketch' | 'tellWalls' | 'followWalls' | 'followFog' | 'pushEyes' | 'fogTell' | 'eyesOf' | 'wallsAs'> {
  io: TableIo;
  clock(): number;
  /** The whole table to a page as it is seated now: its snapshot and what follows one. */
  greet(s: TableSocket): void;
  /** The televisions that wait for the GM to type their code. */
  tvDoor: TvDoor;
  /** The world of the table. */
  w: World;
  opened: OpenWorld;
  opEnv: OpEnv;
  backups: Backups;
  /** A line of the server's window. */
  log(line: string): void;
  /** The table speaks another language from now on. */
  onLang?(lang: Lang): void;
  keys: PlayerKeys;
  assets: Assets;
  library: Library;
  play: PlaySessions;
  journal: Journal;
  sound: Sound;
  /** What the page of the GM's helper is told. */
  helper: Helper;
  /** The GM's deck of pictures. */
  shown: Shown;
  encounters: Encounters;
  casts: LiveCasts;
  rolls: Rolls;
  rollAsks: RollAsks;
  castSaves: CastSaves;
  fan: Fanout;
  sight: SightStore;
  fog: Fog;
  /** The fog of war hides the scene from the players. */
  fogHides(): boolean;
  crossings: Crossings;
  walls: Walls;
  sketch: Sketch;
  /** The GM's steps, for his Ctrl+Z. */
  undo: Undo;
  /** The table was opened on a 2D map. */
  mapped: boolean;
  /** Where figurines enter the 3D scene, as the GM's page has it from the scene's code; null before the first one came. */
  entry: { at: Vec3 | null };
  /** Where the file of a level says they do; null: it does not, or the scene is no level. */
  entrance(): Vec3 | null;
  /** Who came from the scene before. */
  party: Party;
  /** What the table calls a figurine, for the journal: its label, else its character's name. */
  figureName(id: Id): string;
  /** A figurine back where it was before the hand took it, on every screen. */
  putBack(t: Token, to: Vec3): void;
  /** What an operation touched to every socket whose view changed, and what the game master is told to his screens. */
  deliver(t: Touched): void;
  /** Everything changed so far is on the disk. */
  durableNow(): Promise<void>;
  /** The end of an operation: a refusal, or its change delivered and, when the request is durable, its file waited for. */
  finish<T>(r: OpResult<T>, after: After): Promise<Ack<T>>;
}

export function refusal<T>(r: Extract<OpResult<T>, { ok: false }>): Ack<never> {
  const out: Ack<never> = { ok: false, code: r.code };
  if (r.msg !== undefined) out.msg = r.msg;
  if (r.issues !== undefined) out.issues = r.issues;
  if (r.current !== undefined) out.current = r.current;
  return out;
}

export const createFinish = ({ deliver, durableNow }: Pick<TableDeps, 'deliver' | 'durableNow'>): TableDeps['finish'] =>
  async (r, after) => {
    if (!r.ok) return refusal(r);
    deliver(r.touched);
    if (after.durable) after.wait = durableNow();
    return { ok: true, ...r.data };
  };
