// The whole table as one viewer gets it on connect, and what changes in it after.

import type { Encounter } from '../encounter.ts';
import type { AssetId, CampaignSettings, Id, PlayerKey, Settings } from '../model.ts';
import type { MaskState } from '../mask.ts';
import type { FloorsView } from '../map2d.ts';
import type { SketchView } from '../sketch.ts';
import type { AbilityView, CharView, EnvHead, ObjectView, TableView, TokenView, TurnView } from '../view.ts';
import type { SceneGoing } from './desk.ts';
import type { FileProblem } from './campaign.ts';
import type { CastEvent } from './casts.ts';
import type { DeckPicture, JournalEntry } from './journal.ts';
import type { HelpView, Knock, PlayersLink, RosterEntry, TvLink, Waiting } from './players.ts';
import type { PlaySessionStatus } from './record.ts';
import type { PropPayload, RevealPayload } from './relay.ts';
import type { AskedRoll, RollAsk } from './rolls.ts';
import type { TableSound } from './sound.ts';
import type { Traveller } from './tokens.ts';
import type { WallsView } from './walls.ts';

export interface Snapshot {
  /** Opaque runtime boundary, always supplied by the server; absent only in older in-memory fixtures. */
  worldEpoch?: string;
  /**
   * The mark of the world on this scene, kept over a restart of the server: another one means that the GM began the world
   * anew (a session started, a return to its start, an earlier arrangement), and what a page kept for the world before
   * (moves, hit points, conditions) is not for it. '' or absent: never begun anew.
   */
  world?: string;
  /** Recording controls, GM only. Gameplay state continues to persist while recording is stopped. */
  playSession?: PlaySessionStatus;
  protocol: number;
  /** Server clock at send time. */
  now: number;
  scene: string;
  /**
   * `keyed`: the table admits players by their personal links only; nobody types a name, creates or claims a character.
   * `tv`: this page is the screen for a television.
   */
  you: { role: 'gm' | 'player' | 'spectator'; name: string; keyed?: true; tv?: { sound: boolean } };
  reveals: RevealPayload[];
  props: PropPayload[];
  settings: Settings;
  /** GM only, else []. */
  roster: RosterEntry[];
  /** GM only, else null. */
  link: PlayersLink | null;
  /** GM only, else absent: the roster of players with their keys (campaign/players.json). */
  players?: PlayerKey[];
  /** GM only: the link of the screen for a television; absent: none was made. */
  tv?: TvLink;
  /** GM only: the browsers that wait for him; absent: none. */
  knocks?: Knock[];
  /** This page waits for the GM under a name; absent: it does not. */
  waiting?: Waiting;
  /**
   * With `waiting`: the page stands at the door, and nothing here is of the table (`door:watch`, server/door-gate.ts). Absent
   * for one that plays or watches while it waits.
   */
  door?: true;
  table: TableView;
  /** Still running, in this viewer's version. */
  casts: CastEvent[];
  /**
   * Figurines that came with the table from the scene before and wait for a spot of this one (`party:land`). A player is
   * told of the characters alone, and not of those the GM hides.
   */
  party?: Traveller[];
  /** GM only: the prepared encounters, the deleted ones that can be brought back among them; absent: none. */
  encounters?: Encounter[];
  /** GM only: the pictures he has prepared to show; absent: none. */
  deck?: DeckPicture[];
  /** GM only: a picture or a text he showed this evening has not been taken off the screens. */
  pictureUp?: true;
  /** What plays at the table; absent: from a server or a replay that has none. */
  sound?: TableSound;
  /** What this player may do for the GM; absent: nothing. */
  help?: HelpView;
  /** GM only: the tracks marked for his helper; absent: none. */
  marks?: AssetId[];
  /** The rolls the GM asks of this player that wait for an answer; absent: none. */
  asked?: AskedRoll[];
  /** GM only: his open requests for a roll with their answers; absent: none. */
  asks?: RollAsk[];
  /** GM only, else []. */
  problems: FileProblem[];
  /** Version of the block catalogue the server validates with; 0 before abilities can be cast. */
  fxCatalog: number;
  /** The newest lines of this viewer's journal, oldest first: of each kept kind at most LIMITS.journalHistory. None for a television. */
  journal: JournalEntry[];
  /**
   * The scene's fog drawn by hand (shared/mask.ts), the same for every viewer; an open base without actions is a scene
   * without it. Absent: from a server or a replay that has none, the same as open.
   */
  mask?: MaskState;
  /** What this viewer sees past the walls of the 2D map (`WallsView`); absent on a map without walls. */
  walls?: WallsView;
  /** The floors above the 2D map this viewer knows of; absent when there are none. */
  floors?: FloorsView;
  /** The drawing by hand on the 2D map, as this viewer gets it; absent when there is nothing. */
  sketch?: SketchView[];
}

/**
 * A change of what this socket may know. Apply: abilities, chars, tokens, objects, then gone tokens, chars, abilities,
 * objects, then env, then turn.
 */
export interface Delta {
  abilities?: AbilityView[];
  chars?: CharView[];
  tokens?: TokenView[];
  objects?: ObjectView[];
  gone?: { tokens?: Id[]; chars?: Id[]; abilities?: Id[]; objects?: Id[] };
  campaign?: CampaignSettings;
  /** The switch and, for the GM, the newest labels of the journal and of the redo list. Absent: unchanged. */
  env?: EnvHead;
  /** The fight as this socket may know it now; null: it ended. Absent: unchanged. */
  turn?: TurnView | null;
}

export interface SnapshotEvents {
  snapshot(s: Snapshot): void;
  delta(d: Delta): void;
  /** The map of the 2D scene on the table was saved: a page asks now which map is served, not at its next check. */
  scene(): void;
  /**
   * The table goes to another scene: this server closes now, and the next one answers at the same address. The new scene
   * may still fail to start, and then the old one comes back. `title`: its name, for the GM's pages alone.
   */
  'scene:leave'(title?: string, what?: 'campaign'): void;
  /** GM sockets: a change of scene is being made ready; null: it is over, and the table stays. */
  'scene:going'(going: SceneGoing | null): void;
}
