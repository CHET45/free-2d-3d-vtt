// The fog of war of a 3D scene with the sight geometry it needs, and the fog the GM draws by hand.

import type { AssetId, Id, Look, ObjectBody, Vec3 } from '../model.ts';
import type { MaskChange, MaskOp } from '../mask.ts';
import type { SightGrid } from '../sight/grid.ts';

/** The fog of war as the GM page shows it (server/fog.ts). */
export interface FogStatus {
  /** The campaign setting. */
  on: boolean;
  /** The server holds sight geometry of the build it serves; false while on: everything the fog could hide is hidden. */
  geometry: boolean;
  /**
   * The cell table: 'off' while the fog is off, then 'none' (no geometry), 'building', 'ready', or 'failed' when it could
   * not be counted: the players' scene is dark until a figurine of a character, a door, a light or the scene changes.
   */
  cells: 'off' | 'none' | 'building' | 'ready' | 'failed';
  /** The worker thread of the cells kept dying: they are counted on the server's main thread, which may then stall. */
  cellsOnMain: boolean;
  count: number;
  /** The characters whose sight the fog keeps. */
  chars: Array<{ id: Id; name: string }>;
  /** It is dark now (`CampaignSettings.dark` and the time of day): the characters see within their range and what is lit. */
  dark?: boolean;
  /** Figurines that stand inside a wall or a floor and see nothing. */
  blind: Array<{ token: Id; name: string }>;
  /** Characters whose sight could not be counted: their players' scene is dark, or as last counted, until the figurine, a door, a light or the scene changes. */
  uncounted?: Array<{ id: Id; name: string }>;
}

/** A player's figurine led through a wall of a 3D scene under the fog of war. */
export interface FogCrossing {
  token: Id;
  /** What the table calls the figurine. */
  name: string;
  /** The player who led it. */
  by: string;
  /** It was not led there but put on the scene behind the wall: «Вернуть» takes it off. */
  put?: true;
  /** Its player took it off since: nothing but the memory is left to bring back. */
  gone?: true;
}

/**
 * Why the scene stands covered with no shape: `wait`, the cells are being counted, mostly a matter of seconds; `blind`,
 * the server has no geometry of the scene till a page of the GM brings it; `failed`, the count did not come out. A page
 * covers the scene for a word it does not know too, and never uncovers it by itself.
 */
export type FogCover = 'wait' | 'blind' | 'failed';

/** Which sides of which voxels of the scene have a surface (shared/sight/grid.ts). */
export interface FogGrid {
  /** Names the table of cells: a `fog:seen` of another one is let go by. */
  cellsId: string;
  grid: SightGrid;
  /** The sides that have a cell, in the codec of shared/sight/codec.ts, as every set of sides below. */
  cells: ArrayBuffer | Uint8Array;
}

export interface FogSeen {
  cellsId: string;
  /** `whole`: in place of what the page holds; otherwise added to it. */
  explored: { whole: boolean; ids: ArrayBuffer | Uint8Array };
  /** All of what is seen now, every time. */
  visible: ArrayBuffer | Uint8Array;
  /** The parts of the map (`b.part`) to draw: with something explored, or with nothing that could be. */
  parts: string[];
  /** The traces, the whole list; absent: those the page holds stay. */
  ghosts?: FogGhost[];
}

/** What a character saw and sees no more, where and as it was at the last moment he saw it. */
export interface FogGhost {
  /** 't:<id>' | 'o:<id>'. */
  key: string;
  p: Vec3; ry: number; up?: Vec3;
  /** A figurine: the name and the look it had then. */
  figure?: { name: string; look: Look; portrait: AssetId | null };
  /** An object: its shape and its scale. */
  thing?: { body: Extract<ObjectBody, { kind: 'shape' }>; s: number };
}

/** What one character sees, for «глазами». Cell sets in the codec of shared/sight/codec.ts, explored as a bitset. */
export interface FogEyes {
  char: Id;
  cellsId: string;
  rev: number;
  visible: ArrayBuffer | Uint8Array;
  explored: ArrayBuffer | Uint8Array;
  /** 't:<id>' | 'o:<id>' it sees now. */
  live: string[];
  ghosts: Array<{ key: string; at: number }>;
  met: Id[];
  /** Its figurines: where each looks from, null when it sees nothing. */
  eyes: Array<{ token: Id; eye: Vec3 | null }>;
}

export interface FogRequests {
  /**
   * The GM page, on every connect: the hash of the sight geometry its build makes (shared/sight/file.ts) and the id of
   * that build (`build`: the `scene-build` meta of its HTML, tools/build-id.mjs; empty when it has none). `need`: the
   * server holds another geometry or none, and wants the bytes (`sight:put`). `stale`: the page is not of the build
   * the server serves now; it must not send or drop anything. `entry`: where figurines enter the scene (`b.spawn`).
   */
  'sight:check':    { req: { hash: string; build: string; entry?: Vec3 };             res: { need: boolean; stale: boolean } };
  /**
   * The GM page: the sight geometry of its build, as bytes; the server checks, keeps and writes it. Refused `stale` from
   * a page of another build (nothing changes); any other refusal drops the geometry the server held.
   */
  'sight:put':      { req: { data: Uint8Array; build: string };                      res: { hash: string; tris: number } };
  /**
   * The GM page whose build cannot give a geometry (`failed` to compute, `over` the limits, `empty`: nothing blocks
   * sight): the server holds none from now on and removes its file. Refused `stale` from a page of another build.
   */
  'sight:drop':     { req: { build: string; why: 'failed' | 'over' | 'empty' };      res: { dropped: boolean } };
  /** The frames of the scene's things alone (SGT2 bytes with an empty mesh): carrying works without a sight geometry. */
  'sight:frames':   { req: { data: Uint8Array; build: string };                      res: { written: boolean; frames: number } };
  /**
   * The GM page under ?debug: the geometry the server holds, for the overlay; null bytes while it holds none. The
   * browser's socket delivers binary as an ArrayBuffer: read it through `decodeSight` / `sightBytes`.
   */
  'sight:get':      { req: {};                                                       res: { hash: string | null; data: ArrayBuffer | Uint8Array | null } };
  /**
   * GM only: «глазами» — this socket gets `fog:eyes` for the character from now on (null: for nobody). Display only:
   * nothing else the socket is sent changes.
   */
  'fog:eyes':       { req: { char: Id | null };                                      res: {} };
  /**
   * GM only: the cells of the fog's table, for drawing what a character sees: the centre of every cell in millimetres,
   * three per cell, by id. `count` 0 while the table is not built.
   */
  'fog:dir':        { req: {};                                                       res: { cellsId: string; count: number; centres: ArrayBuffer | Uint8Array } };
  /** GM only: «Сбросить туман» — forgets what the character explored, met and saw last (null: every character). */
  'fog:reset':      { req: { char: Id | null };                                      res: {} };
  /**
   * GM only: the answer to a move through a wall (`fog:crossed`). `back`: the figurine goes back to where it was and its
   * character forgets what it learned since; otherwise it stays. `forgot` false after `back`: the server holds that
   * memory no more, and only the figurine went back.
   */
  'fog:crossed':    { req: { token: Id; back: boolean };                             res: { forgot: boolean } };
  /**
   * GM only: the scene's fog drawn by hand (shared/mask.ts) — one action more, the newest one taken back, or the whole
   * scene closed or opened. Every screen gets the change as the event `mask`, this one included; `changed` false: nothing
   * to do (an undo of an empty list), no event. `actions` and `points`: how much the mask holds now, of LIMITS.maskActions
   * and LIMITS.maskPoints. Refused 'limit' past them. `opId` (optional, 1 to LIMITS.maskOpId characters): the screen's
   * own id of the op, given back in the event `mask` it makes.
   */
  'mask:set':       { req: { op: MaskOp; opId?: string };                                res: { rev: number; changed: boolean; actions: number; points: number } };
}

export interface FogEvents {
  /** GM only: the state of the fog, on connect and on every change. */
  'fog:status'(s: FogStatus): void;
  /** GM only: figurines their players led through a wall under the fog of war, till he answers; the whole list. */
  'fog:crossed'(list: FogCrossing[]): void;
  /** GM only, to a socket that asked `fog:eyes`: what that character sees now. */
  'fog:eyes'(e: FogEyes): void;
  /**
   * The shape of a 3D scene under the fog of war, after the snapshot and whenever its cells were counted anew: to a
   * player's and a watcher's page, and to the GM's while it looks through a character. null: nothing to shade (the
   * fog is off), the scene is drawn whole; every snapshot is followed by one of these, so a page that comes back never
   * keeps the darkness of before. A word instead of the shape: the scene stays covered until the next one comes.
   */
  'fog:grid'(g: FogGrid | FogCover | null): void;
  /** What the viewer's characters explored and see, over the last `fog:grid`. */
  'fog:seen'(s: FogSeen): void;
  /**
   * Every screen that got a snapshot: a change of the scene's fog drawn by hand, to apply over the mask of the snapshot
   * (`rev` is one more than the revision held; the events come in order). A change with `rev` at or below the snapshot's
   * `mask.rev` is already in it and is ignored: a snapshot sent again (a scene switch, a reconnect) may overtake one.
   */
  mask(c: MaskChange): void;
}
