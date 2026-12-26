// The lines of the chronicle (server/chronicle.ts): what each kind says. Shared, so that the GM's replay page reads
// the same types the server writes.

import type { MaskOp } from './mask.ts';
import type { AssetId, Id, Vec3 } from './model.ts';
import type { RollFigure, RollFrom, RollSaid, RollVis } from './protocol.ts';
import type { RollPart } from './dice.ts';
import type { Actor } from './view.ts';

// ── What a line says ─────────────────────────────────────────────────────────

/** A figurine as a line names it: its id and what it is called on the table (label, else the character's name). */
export interface ChronicleFigure { token: Id; name: string }

/** A change of a sheet: hit points, their maximum, temporary hit points, or one counter. */
export type VitalsChange =
  | { field: 'hp' | 'hpMax' | 'hpTemp'; from: number; to: number }
  | { field: 'counter'; id: Id; name: string; from: number; to: number; max?: { from: number | null; to: number | null } }
  | { field: 'counter:add'; id: Id; name: string; cur: number; max: number | null }
  | { field: 'counter:remove'; id: Id; name: string }
  | { field: 'counter:rename'; id: Id; from: string; to: string };

/** What changed on a thing of the scene that was there before and after a step. */
export interface ObjectChange {
  field: 'name' | 'hp' | 'hpMax' | 'rounds' | 'hidden' | 'gone' | 'broken' | 'carrier' | 'marks' | 'p';
  from: unknown;
  to: unknown;
}

/** A thing a step touched: `added` it appeared, `gone` it was removed, else `changes` say what changed, when anything shown did. */
export interface ChronicleObject { id: Id; name: string; gone?: true; added?: true; changes?: ObjectChange[] }

/**
 * Members of a line the chronicle joined from several requests of a burst (see `hold` of the options): `since`, server
 * clock, ms, when the first of them came (`at` is the last one's); `steps`, how many were joined. Absent on a line of one.
 */
export interface Joined { since?: number; steps?: number }

/** A figurine in a `snapshot` line; `hp`: a template's own hit points. */
export interface SnapshotToken {
  token: Id; char: Id; name: string; p: Vec3; ry: number; hidden: boolean; label: string | null;
  hp?: { hp: number; hpMax: number; hpTemp: number };
}
/** The hit points of a character with a figurine on the table, in a `snapshot` line. */
export interface SnapshotChar { char: Id; name: string; hp: number; hpMax: number; hpTemp: number }

/** One event of the session. `p` is always the raw world position, metres; `place` is filled when the GM page sent the places. */
export type ChronicleBody =
  /**
   * The first line of every file. `scene`: the id of the scene this file is played on, `title` its name, `campaign`
   * the GM's campaign-wide session number when set. `part` counts the files of the session from 1; `prev` names the
   * file before; `from`: the scene the session came from when the GM switched scenes while recording.
   */
  | { kind: 'session'; session: string; scene: string; title?: string; campaign?: number; part: number; prev?: string; from?: string; started: string }
  /** The GM went on to another scene while recording: the last line before `end`; the session goes on in the next file. */
  | { kind: 'scene:switch'; to: string; title: string }
  /** The last line of a session closed in order; a file without one ended with the server. */
  | { kind: 'end'; session: string }
  /**
   * The table when recording starts, right after the `session` line of the first file and of the part on the next scene:
   * every figurine where it stands, the hit points of the characters on the table, the round (null: no fight state).
   * What the replay starts from; a file without one is read off its later lines.
   */
  | { kind: 'snapshot'; tokens: SnapshotToken[]; chars: SnapshotChar[]; round: number | null }
  | { kind: 'connect'; role: Actor['role'] }
  /** `since`: when the link was lost, for a disconnect the chronicle wrote only once the player stayed away. */
  | { kind: 'disconnect'; role: Actor['role']; since?: number }
  /** The player was back within `hold.awayMs`: the disconnect and the connect as one line; `away`, ms. */
  | { kind: 'reconnect'; role: Actor['role']; away: number }
  | { kind: 'rename'; from: string; to: string; carried: number }
  // figurines
  | { kind: 'token:add'; token: Id; char: Id; name: string; p: Vec3; place?: string; hidden: boolean }
  | ({ kind: 'token:move'; token: Id; name: string; from: Vec3; to: Vec3; place?: string; cause?: 'cast' } & Joined)
  | { kind: 'token:remove'; token: Id; char: Id; name: string; p: Vec3; place?: string }
  | { kind: 'token:hide'; token: Id; name: string; hidden: boolean }
  | { kind: 'token:label'; token: Id; from: string | null; to: string | null }
  // characters and sheets
  | { kind: 'char:create'; char: Id; name: string; pc: boolean; owner: string | null }
  | { kind: 'char:delete'; char: Id; name: string }
  | { kind: 'char:owner'; char: Id; name: string; from: string | null; to: string | null }
  | { kind: 'char:edit'; char: Id; name: string; fields: string[]; from?: string; to?: string }
  | ({ kind: 'vitals'; char: Id; token?: Id; name: string; changes: VitalsChange[] } & Joined)
  // abilities
  | {
    kind: 'cast'; id: Id; ability: Id; title: string; caster: ChronicleFigure & { p: Vec3; place?: string }; targets: ChronicleFigure[];
    /**
     * Targets a viewer without a character did not see. `seen`: those of them some player saw, on a map with walls or in the
     * fog drawn by hand; absent in a record of a version before. `missed`: no player got the cast at all. `also`: who stood in
     * the area of a player's cast out of his sight.
     */
    unseen: ChronicleFigure[]; seen?: Id[]; also?: ChronicleFigure[]; missed?: true; point: Vec3; place?: string; audience: 'all' | 'gm'; dry: boolean; over: number | null;
    /** The seed of the animation, the facing the caster took and where it went, so that a replay plays it as it was. */
    seed?: number; face?: number | null; dest?: Vec3;
  }
  | { kind: 'cast:stop'; ids: Id[]; all: boolean }
  // the fight by turns, read off the stored state before and after a request
  | { kind: 'turn:start'; order: string[] }
  | { kind: 'turn:stop'; round: number }
  | { kind: 'turn:round'; round: number }
  | { kind: 'turn:active'; round: number; seq: number; entry: Id | null; name: string | null }
  | { kind: 'turn:enter'; entry: Id; name: string }
  | { kind: 'turn:leave'; entry: Id; name: string }
  | { kind: 'turn:init'; entry: Id; name: string; value: number | null }
  | { kind: 'turn:ready'; entry: Id; name: string }
  | { kind: 'turn:order'; order: string[] }
  // what the GM's helper did (shared/permissions.ts `mayHelp`), under his name
  /** `go`: a turn on or back, with an order of turns alone, or a round; `name`: whose turn it is now; `crossed`: a turn of another round, `round`; `passed`: figurines no player sees whose turn the step went over. */
  | { kind: 'help:turn'; go: 'turn' | 'turn-back' | 'round' | 'round-back'; round: number; crossed?: true; name: string | null; passed: string[] }
  | { kind: 'help:sound'; did: 'play'; asset: string; name: string }
  | { kind: 'help:sound'; did: 'volume'; volume: number }
  | { kind: 'help:sound'; did: 'stop' }
  // objects of the scene
  | { kind: 'object'; op: string; label: string | null; objects: ChronicleObject[] }
  | { kind: 'object:block'; on: boolean }
  // the scene relay
  | { kind: 'mark'; p: Vec3; place?: string; look: boolean }
  | { kind: 'reveal'; id: string; title: string; to: string[] | null }
  | { kind: 'hide'; id: string }
  | { kind: 'hide:all'; ids: string[]; traps: string[] }
  | { kind: 'trap'; id: string; title: string; keys: Array<[number, number]> }
  /** `starts`: server clock, ms, when every screen starts the action. */
  | { kind: 'anim'; name: string; starts: number }
  | { kind: 'look'; position: Vec3; target: Vec3 }
  | { kind: 'switch'; changes: Array<{ key: string; from: unknown; to: unknown }> }
  /** A roll, written the moment the server draws it: the formula, every term with its faces, the total, who may see it. */
  | { kind: 'roll'; id: Id; formula: string; label: string; said?: RollSaid; vis: RollVis; from: RollFrom | null; char: { id: Id; name: string } | null; figure?: RollFigure; parts: RollPart[]; total: number }
  /** A state of a scene object: the state left and the state taken. */
  | { kind: 'object:state'; id: Id; name: string; from: string | null; to: string }
  /**
   * A message of the journal; `names`: the players a private line of the GM went to, or the one a player wrote to
   * (`to: 'player'`).
   */
  | { kind: 'message'; to: 'all' | 'gm' | 'player'; text: string; names?: string[] }
  /** A picture or a text the GM showed; `to`: the names, null for everyone. */
  | { kind: 'picture'; asset?: AssetId; title: string; text?: string; to: string[] | null }
  /**
   * A change of the GM's fog drawn by hand (shared/mask.ts), as every screen got it. A recording that starts on a scene
   * with fog writes it after the `snapshot` line as a `fill` and an `add` per action.
   */
  | { kind: 'mask'; op: MaskOp }
  /** A line too long for the file: what it was and how long. */
  | { kind: 'oversize'; of: string; bytes: number };

export type ChronicleKind = ChronicleBody['kind'];

/** The members of the envelope; no kind may declare one, or its value would be lost to the envelope's. */
type EnvelopeKey = 'n' | 'at' | 't' | 'who' | 'player';
/** Fails to compile while a kind declares a member of the envelope. */
const NO_ENVELOPE_KEY: [Extract<AllKeys<ChronicleBody>, EnvelopeKey>] extends [never] ? true : never = true;
type AllKeys<U> = U extends unknown ? keyof U : never;
void NO_ENVELOPE_KEY;

/** Who did it: the actor of the request, or the server itself. */
export type ChronicleWho = Actor['role'] | 'server';

/**
 * A line as it stands in the file. `n`: its number in the session from 1. `at`: server clock, ms. `t`: the local time of
 * day, «19:03:12», for matching with a transcript. `player`: the player's display name when `who` is 'player'.
 */
export type ChronicleLine = ChronicleBody & { n: number; at: number; t: string; who: ChronicleWho; player?: string };
