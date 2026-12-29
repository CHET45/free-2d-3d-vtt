// The fog of war on the server: every character's sight, kept while the campaign setting `fog` is on.
//
// Two speeds. Entity verdicts — does this character see this figurine or thing — are decided here, on the
// main thread, at the moment of the change, against the sight core (`createSightCore`: the BVH of the static triangles
// and the occluder boxes). Cells — which surfaces it sees and has explored — are decided in one worker thread that owns
// the cell table (server/fog-cells.ts, server/fog-worker.ts); they may trail by tens of milliseconds and only ever light
// or darken surfaces. A camera never enters it.
//
// Per character (sight belongs to a character; a viewer is the union of the characters it owns):
// - its eyes, one per figurine, from `Sight.stand` at where the figurine stands now (a path by `placeOnPath`, a carried
//   figurine through its carriers); a figurine whose feet are inside a solid is blind and the GM is told;
// - `live`: the keys 't:<id>' / 'o:<id>' it sees now; `lastSeen`: each thing's public view at the last moment it was
//   live, with its sample points; `ghosts`: a thing no longer live keeps that frozen view until it is live
//   again or the character sees the ghost's own points and the thing is not there; `met`: figurines ever live;
// - `visible` and `explored` cells from the worker, and `rev`, which counts their changes.
// A figurine of the character itself is always live to it; a thing in a figurine's hand takes its holder's verdict; a
// thing on an object carrier is judged by its own points where its carriers have it now.
//
// What moves things: `update` after every change of the world (synchronous: the verdicts are known before anything is
// sent), `move` for a figurine's own moves (a drag frame changes it as a target only; a final move moves its eyes, swept
// along the way), and a ticker at 4 Hz while anything sight-relevant moves on the server clock (paths, timed moves of
// objects and what they carry). In the dark (`CampaignSettings.dark` and the time of day, shared/dark.ts) an eye has a
// range, and past it only what a burning lamp lights is seen: a thing with the behaviour «Свет», a lamp the scene
// declares (`b.lamp`). `placeLamps` gathers them before anything is judged; a lamp in a figurine's hand burns where its
// eyes are, so it goes through no wall and stays, as the eyes do, while a drag lasts. Explored space, ghosts and met figurines are kept in campaign/fog/<scene>.bin
// (server/fog-store.ts), debounced, and survive a restart and a new cell table.
//
// On a 3D scene a player is sent the figurines and the things that are live to him, and no other (`createFollow` of
// server/follow.ts gives it to the world as `unseen`), the sides of the surfaces his characters see and have explored
// (`shape`, `sides`) and what they saw and see no more (`traces`): server/fog-tell.ts sends those. A met figurine out of
// sight stands in his order of turns as it looked then (`known`). The owner's rulings have their place each: `viewerChars` (a watcher without a character), `sweep` and
// `sweepTrail` (a figurine moved from A to B in one move, or led round corners).

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isDark, litBy, ownRange, seesPoint } from '../shared/dark.ts';
import type { Lamp } from '../shared/dark.ts';
import { faceNumber } from '../shared/encounter.ts';
import type { Character, Id, SceneObject, Token, Vec3 } from '../shared/model.ts';
import type { FileProblem, FogEyes, FogGhost, FogStatus, Notice } from '../shared/protocol.ts';
import { basesOf, objectPoseAt, readerOf, tokenFeet } from '../shared/objects/carry.ts';
import type { CarryRead } from '../shared/objects/carry.ts';
import { freshState, mechOf, orientedBox, withState } from '../shared/objects/mech.ts';
import { withMech } from '../shared/objects/legacy.ts';

/** A record with its mechanism in the old fields, as the rules of the pose read it. */
import { motionRuns } from '../shared/objects/motion.ts';
import { areaOutline } from '../shared/objects/zones.ts';
import { pathRuns } from '../shared/path.ts';
import type { SightBox } from '../shared/sight/boxes.ts';
import { CELL_RULES, CELL_SIZE } from '../shared/sight/cells.ts';
import { encodeIds } from '../shared/sight/codec.ts';
import { cellIds, gridOf, onceEach } from '../shared/sight/grid.ts';
import type { SightGrid } from '../shared/sight/grid.ts';
import { frameOf, occludersOf } from '../shared/sight/occluders.ts';
import type { FrameSource } from '../shared/sight/occluders.ts';
import { boxPoints } from '../shared/sight/points.ts';
import { createSightCore } from '../shared/sight/sight.ts';
import type { SightCore, Stance } from '../shared/sight/sight.ts';
import { indexTriangles } from '../shared/sight/tris.ts';
import { looksThrough, viewerKey, viewObject, viewToken } from '../shared/view.ts';
import type { Actor, KnownFigure, ObjectAbsent, ObjectPublic, TokenView } from '../shared/view.ts';
import { bitsFor, idsOf, setBit } from './fog-cells.ts';
import type { FromCells, Gaze, Load, ToCells } from './fog-cells.ts';
import { createGround } from './fog-ground.ts';
import type { Ground } from './fog-ground.ts';
import { decodeFog, encodeFog, FOG_FILE_BYTES, openFogStore } from './fog-store.ts';
import type { FogFile, FogOut, FogStore, GhostCard, PackedKeys, StoredGhost } from './fog-store.ts';
import { openCells } from './fog-worker.ts';
import type { CellLink } from './fog-worker.ts';
import { sweepTrail, walked } from './fog-walk.ts';
import type { Touched } from './ops.ts';
import type { SightStore } from './sight.ts';
import { readCapped } from './store/atomic.ts';
import type { World } from './world.ts';

export type FogVerdict = 'live' | 'ghost' | 'none';
/** A thing as a character last saw it: a figurine's or an object's public view, or a scene piece as its build has it. */
export type PublicView = TokenView | ObjectPublic | ObjectAbsent;
/** Whose verdict changed for some character: what a fanout would sync after the world's own changes. */
export interface FogTouched { tokens: Set<Id>; objects: Set<Id>; chars: Set<Id> }
export interface FogCells {
  cellsId: string; rev: number; visible: Uint32Array; explored: Uint8Array;
  /** Map parts (the sight file's `parts`) with a cell explored, with a cell seen now. */
  parts: { explored: string[]; visible: string[] };
}
/** The shape of the scene in voxels, and the sides that have a cell (shared/sight/grid.ts), encoded for the wire. */
export interface FogShape { cellsId: string; grid: SightGrid; cells: Uint8Array }
/** What a viewer's characters explored and see, as sides of the shape. Sorted, each once. */
export interface FogSides {
  cellsId: string; explored: Uint32Array; visible: Uint32Array;
  /** The map parts to draw: with something explored, or with no cell at all to explore. */
  parts: string[];
}
interface Seen {
  at: number; view: PublicView; points: Vec3[];
  /**
   * How it looked then, for the trace it leaves on a player's page (`traces`): a figurine's name and look (a player holds
   * no card of a character he does not see, and a name given since is news to him), 'thing' for an object. Absent for one
   * the fog drawn by hand covered at that moment: the player never got it.
   */
  card?: GhostCard;
}

/** What a viewer's characters explored, to ask about spots of the floors (server/fog-ground.ts). */
export interface FogKnown {
  /** Another one when `explored` or the table is. */
  rev: string;
  /** null while there is no table to ask, and then nothing is known. */
  ground: Ground | null;
  /** By cell; null: nothing at all. Put together at the first call: most who ask see by `rev` that nothing changed. */
  explored(): Uint8Array | null;
}

/** What a character knew at a moment (`Fog.keep`). The explored cells lie with the cells themselves under `as`. */
export interface FogKept {
  readonly char: Id; readonly as: string;
  readonly live: ReadonlySet<string>; readonly lastSeen: ReadonlyMap<string, Seen>; readonly ghosts: ReadonlyMap<string, Seen>; readonly met: ReadonlySet<Id>;
  /** Eyes whose cells had not been asked for yet. */
  readonly passed: readonly Gaze[];
}

/** The interface for the views and the GM's tools. */
export interface Fog {
  /** The campaign setting. */
  on(): boolean;
  /** After every change of the world, before it is sent: the verdicts follow it. */
  update(t: Touched, now: number): FogTouched;
  /**
   * A figurine's own move: `final` moves its eyes (swept along the way, or along `trail`, where the hand led it); a drag
   * frame changes it as a target only.
   */
  move(id: Id, final: boolean, now: number, trail?: readonly Vec3[]): FogTouched;
  /** GM and the owner of a figurine: live. Off: live (today's table). On without geometry: none (fail closed). */
  verdict(viewer: Actor, key: string): FogVerdict;
  /** Whether the viewer sees, from where his eyes are now, the place a figurine or a thing on its way goes to; true for one at rest. */
  seesEnd(viewer: Actor, key: string): boolean;
  ghost(viewer: Actor, key: string): { at: number; view: PublicView } | null;
  /** Every thing the viewer's characters (or this one) saw and see no more, as each looked at that moment. */
  traces(viewer: Actor, char?: Id): FogGhost[];
  met(viewer: Actor, token: Id): boolean;
  /**
   * A met figurine as the viewer's characters last saw it, its trace found empty or not; null for one they never saw,
   * and while the fog hides nothing.
   */
  known(viewer: Actor, token: Id): KnownFigure | null;
  /** Whether any eye of the viewer's characters has a clear line to `p` (casts, drag frames, props, ruler ends). */
  seesPoint(viewer: Actor, p: Vec3): boolean;
  /** The viewer's cells: the union of its characters'. null for the GM (everything) and while the fog is off. */
  cells(viewer: Actor): FogCells | null;
  /**
   * The shape of the scene for a page to shade: null when there is no geometry to make it of, 'wait' while the cells are
   * built, 'failed' when they could not be, or are more than can be numbered.
   */
  shape(): FogShape | 'wait' | 'failed' | null;
  /**
   * The sides the viewer's characters (or this one character) explored and see. A side whose parts lie on both sides of
   * a thin wall counts as soon as one of them does: the other way a dark strip would run along the wall of every room.
   * null while an answer about one of them is on its way, 'failed' when it was asked for in vain COUNT_TRIES times.
   */
  sides(viewer: Actor, char?: Id): FogSides | 'failed' | null;
  /** Changes whenever `sides` for the same arguments may. */
  sidesVer(viewer: Actor, char?: Id): string;
  /** What the viewer's characters explored; null for the GM and while the fog is off: everything. */
  explored(viewer: Actor): FogKnown | null;
  /** Worker results arrived for these characters. Returns the removal. */
  onCells(fn: (chars: Id[]) => void): () => void;
  /** Verdicts changed outside `update`/`move`: the ticker, a new geometry, the fog switched. Returns the removal. */
  onChange(fn: (t: FogTouched) => void): () => void;
  status(): FogStatus;
  onStatus(fn: (s: FogStatus) => void): () => void;
  /** «Сбросить туман»: forgets what the characters explored, met and last saw (null: every character). */
  reset(char: Id | null): void;
  /**
   * Figurines and things were put back as they stood `at` an earlier time: what the characters saw of them since is no
   * memory of this world. Where they have been and whom they met stays, unless `memory`, that time's own, is given: then
   * all the fog keeps is as it was then, also while the fog is off. `update` with all of them follows.
   */
  putBack(at: number, memory?: FogFile | null): void;
  /**
   * All the fog keeps of the scene now, as its file holds it, to be put back later (`decodeFog`, `putBack`); with the
   * fog off, what it keeps for the next time. null: too much to be read again, or its file does not read.
   */
  memory(): Promise<Uint8Array | null>;
  /**
   * The scene stands otherwise from now on: all of its memory goes, with the fog off as well. Throws while the file still
   * holds the old one: a later start would open by it what nobody has seen.
   */
  anew(): Promise<void>;
  /**
   * Whether the character can have come from one place to the other the way the hand led it, or by a short way round
   * (fog-walk.ts `walked`); true while there is nothing to tell by.
   */
  walked(from: Vec3, trail: readonly Vec3[], to: Vec3, up?: Vec3): boolean;
  /**
   * Whether nothing of the scene stands between a figurine and a figurine or a thing beside it (`t:<id>`, `o:<id>`), where
   * both are now: from its eyes, its chest or its feet to any part of the other. True while there is nothing to tell by.
   */
  arm(who: Id, key: string): boolean;
  /** The memory of a character as it is now, kept to be brought back by `back`; null while the fog keeps none of it. */
  keep(char: Id): FogKept | null;
  /**
   * The memory brought back to what `keep` took: what the character explored, met and saw since is forgotten, and it is
   * judged again from where its figurines stand. false: the kept memory is gone (a reset, a new worker of the cells),
   * and the memory stays as it is.
   */
  back(kept: FogKept): boolean;
  /** The kept memory is not needed any more. */
  drop(kept: FogKept): void;
  /** «глазами»: keeps the character's sight while watched, even an NPC the fog does not keep otherwise. */
  watch(char: Id, on: boolean): void;
  /** What one character sees, for «глазами»; null when the fog keeps nothing of it. */
  eyes(char: Id): FogEyes | null;
  /** Counts the changes of what `eyes(char)` gives; -1 when the fog keeps nothing of it. */
  eyesVer(char: Id): number;
  /** The centres of the cells (mm, three per cell), for drawing them on the GM page. */
  dir(): { cellsId: string; count: number; centres: Int32Array };
  /** Timings for the report and the tests. */
  stats(): {
    ticks: number; tickMs: number; tickMaxMs: number; cellsMs: number; cellsMaxMs: number; buildMs: number; fileBytes: number; saveMs: number;
    occluderRuns: number;
    /** `sides`: the last and the longest, and the bytes of the shape. */
    sidesMs: number; sidesMaxMs: number; shapeBytes: number;
    /** Entries of every character's memory of things: last seen views, ghosts, met figurines. */
    remembered: number;
  };
  /** Resolves when the worker has answered everything asked so far (tests). */
  settled(): Promise<void>;
  /** Tests only: the cells' worker dies as in a crash. */
  killCells(): Promise<void>;
  flush(): Promise<void>;
  /** The last try to write what the characters remember failed. */
  stuck(): boolean;
  flushSync(): void;
  close(): Promise<void>;
}

// ── The owner's open questions: the defaults, one place each ────────────────

/**
 * Whose sight the fog keeps: player characters and characters with an owner. An NPC is kept only while
 * the GM looks through its eyes (`watch`).
 */
export function keepsSight(c: Character): boolean {
  return c.kind === 'pc' || c.owner !== null;
}

/**
 * Owner question 1, default: a viewer sees through the characters it owns, and a watcher without a character (a screen
 * without a name, a player whose figurine is not placed) through none: it sees nothing. The screen for a television,
 * which the GM opens by a link of its own, looks through the characters of all the players at once.
 */
export function viewerChars(viewer: Actor, chars: Iterable<Character>): Id[] {
  const out: Id[] = [];
  if (viewer.role !== 'gm') for (const c of chars) if (looksThrough(viewer, c)) out.push(c.id);
  return out;
}

/** Worker deaths without a table built in between before the cells run on the main thread. */
const WORKER_TRIES = 4;
/** Failed counts of the cells in a row (a table, or the sight of one character) after which the players and the GM are told. */
const COUNT_TRIES = 3;

/** The most passed eyes one request to the worker carries: four swept moves' worth. */
const PASSED_MAX = 64;
/** More passed eyes than this wait for a request of their own: what is seen from where the figurine stands comes first. */
const PASSED_FIRST = 4;

// ── State ────────────────────────────────────────────────────────────────────

interface CharFog {
  id: Id;
  /** The fog keeps its eyes: kept by `keepsSight`, or watched. */
  keep: boolean;
  eyes: Map<Id, Stance>;
  /** Where each figurine's eyes were last put: a swept move starts here. */
  feet: Map<Id, { p: Vec3; up?: Vec3 }>;
  live: Set<string>;
  lastSeen: Map<string, Seen>;
  ghosts: Map<string, Seen>;
  met: Set<Id>;
  visible: Uint32Array;
  /** Over the ids of the table now; null until the worker gave it. */
  explored: Uint8Array | null;
  /** Explored keys from the file, until the worker gave the bits. */
  fileKeys: Float64Array | null;
  rev: number;
  /** The table its cells were last answered for. */
  answered: string;
  /** Counts every change of what `eyes` gives for it (verdicts, ghosts, met, cells, eyes). */
  ver: number;
  seq: number;
  inFlight: boolean;
  pending: { eyes: Gaze[]; passed: Gaze[] } | null;
  /** The last request asked before the last reset: what its answer added is not kept. */
  resetSeq: number;
  /** Requests failed in a row. */
  fails: number;
}

/** The table a memory file is made against: its name, size, keys, and the file read at start. */
interface MemoryAt { cellsId: string; count: number; keys: Float64Array; file: FogFile | null }

interface Target {
  /** Neither hidden, gone nor removed. */
  there: boolean;
  points: Vec3[];
  ignore?: string;
  /** A thing held in a figurine's hand: that figurine's key. */
  holder?: string;
  /** A lamp burns on it: it is lit wherever it is. */
  burns?: boolean;
  /** Per point, whether a lamp lights it, once asked. */
  lit?: boolean[];
}

const emptyTouched = (): FogTouched => ({ tokens: new Set(), objects: new Set(), chars: new Set() });
const sameVec = (a: Vec3 | null, b: Vec3 | null) => (a === null || b === null ? a === b : Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(a[2] - b[2]) < 1e-6);
const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Names a cell table: the geometry, the splitters it was cut by, the cell size and the rules, which the first ones left out. */
export function cellsIdOf(hash: string, splitters: readonly SightBox[], rules = CELL_RULES): string {
  return createHash('sha1').update(`${hash}|${CELL_SIZE}|${rules > 1 ? `${rules}|` : ''}${JSON.stringify(splitters)}`).digest('hex').slice(0, 16);
}

export function openFog(o: {
  world: World;
  sight: Pick<SightStore, 'current' | 'held' | 'occluders' | 'onChange'>;
  /** campaign/fog/<scene>.bin */
  file: string;
  tmpDir: string;
  log(line: string): void;
  notice(n: Notice): void;
  /** The memory file does not take its writes, among the GM's file problems; null: it does again. */
  onProblem?(p: FileProblem | null): void;
  clock(): number;
  /** false: the cell engine runs on this thread (tests). Default true. */
  thread?: boolean;
  /** Tests only: opens the link to the cells in place of `openCells`. */
  cellsLink?: (thread: boolean) => CellLink;
  /** Milliseconds the worker may take to pack the memory before this thread makes it (default 10 s). */
  packMs?: number;
  /** How long the fog waits for a geometry before the GM is told there is none, ms (20 000). */
  blindMs?: number;
  /** A flat map hides by its walls and has no sight geometry: the GM is not told that none comes. */
  flat?: boolean;
  /** Milliseconds a worker must stay up for its deaths to start counting again (default 30 s). */
  stableMs?: number;
  /** Milliseconds the worker may stay silent while an answer is owed before it is killed and started again (default 15 s). */
  answerMs?: number;
  /**
   * The same while a table is built (default 2 min): one build (the triangles, the cells, the explored space carried
   * over) sends nothing until it is ready, and the largest geometry accepted takes seconds on a slow machine.
   */
  buildAnswerMs?: number;
  /** Milliseconds before a failed count is asked for again; twice as long after each one more (default 500). */
  retryMs?: number;
  /** Milliseconds between the attempts to start the cells anew when even that failed (default 5000). */
  reopenMs?: number;
  tickMs?: number;
  saveMs?: number;
}): Fog {
  const w = o.world;
  const store: FogStore = openFogStore({ file: o.file, tmpDir: o.tmpDir, log: o.log, delayMs: o.saveMs, onProblem: o.onProblem, clock: o.clock });
  const cellsListeners = new Set<(chars: Id[]) => void>();
  const changeListeners = new Set<(t: FogTouched) => void>();
  const statusListeners = new Set<(s: FogStatus) => void>();
  const watched = new Map<Id, number>();

  let enabled = false;
  let link: CellLink | null = null;
  let core: SightCore | null = null;
  let coreHash: string | null = null;
  let src: FrameSource | null = null;
  let partIds: string[] = [];
  /** The occluder boxes the core and the worker hold, as JSON, and the rev of the store's they came from. */
  let occKey = '';
  let occRev = -1;
  /** Occluders of the last placing that stand on a timed move or a carrier, and the moment they were placed for. */
  let occPosed: Id[] = [];
  let occAt = 0;
  /** The dark now: how far a character sees by himself; null while it is not dark. */
  let dark: { range: number } | null = null;
  /** The lamps that burn in the dark, and what names them all for the core and for the worker. */
  let lamps: Array<Lamp<Vec3>> = [];
  let lampsKey = '';
  let sentLamps = '';
  /** Per figurine with a burning lamp in its hand: how far that lights, and where its feet were when the lamp was placed. */
  let bearers = new Map<Id, { r: number; feet: { o: Vec3; up?: Vec3 } }>();
  /** The cell table: the one wanted (geometry + splitters), the one built. */
  let wantId = '';
  let cellsId = '';
  let building = false;
  /** Failed builds of a table in a row; `broken`: COUNT_TRIES of them, or no thread to count on, till a table is ready. */
  let buildFails = 0;
  let broken = false;
  let sentHash: string | null = null;
  let count = 0;
  let cellPart: Uint16Array = new Uint16Array(0);
  let keys: Float64Array = new Float64Array(0);
  let centres: Int32Array = new Int32Array(0);
  /** Per cell, the side it lies on; and the shape sent to the pages. null for a scene too large to number. */
  let sideOf: Uint32Array = new Uint32Array(0);
  let shape: FogShape | null = null;
  let ground: Ground | null = null;
  /** Map parts (from 1, as in `cellPart`) without a cell: nothing in them can be explored, so they are never held back. */
  let bareParts: number[] = [];
  /** Splitters of the table built, and the boxes that changed since (their voxels count as unseen until the next table). */
  let builtSplitters: SightBox[] = [];
  let staleBoxes: SightBox[] = [];
  let file: FogFile | null = null;
  /** The geometry the file was made with, for the table it was counted in: until the first one is built. */
  let former: { hash: string; triangles: Float32Array; splitters: SightBox[] } | null = null;
  {
    const held = existsSync(o.file) ? o.sight.held() : null;
    if (held !== null) former = { hash: held.hash, triangles: held.triangles, splitters: o.sight.occluders().splitters };
  }
  let loading: Promise<void> | null = null;
  /**
   * The memory of a fog switched off, made on this thread when it is needed: until it is on disk, or the fog that was
   * switched on again has read it, nothing else may be written in its place.
   */
  let left: (() => FogFile) | null = null;
  let chars = new Map<Id, CharFog>();
  const blindTold = new Set<Id>();
  let ticker: ReturnType<typeof setInterval> | null = null;
  let waits: Array<() => void> = [];
  const st = { ticks: 0, tickMs: 0, tickMaxMs: 0, cellsMs: 0, cellsMaxMs: 0, buildMs: 0, occluderRuns: 0, sidesMs: 0, sidesMaxMs: 0, shapeBytes: 0 };

  // ── Reading the world ──────────────────────────────────────────────────────

  const reader = (): CarryRead => readerOf(w.env, w.tokens(), basesOf(src));

  /** The records, then every piece of the build that has none (it stands as built, in its first state). */
  function objectsNow(): SceneObject[] {
    const out = [...w.objects()];
    if (src === null) return out;
    const have = new Set(out.map((x) => x.id));
    for (const f of src.frames.values()) {
      if (have.has(f.key)) continue;
      const piece: SceneObject = {
        id: f.key, body: { kind: 'piece' }, tpl: null, base: null, name: f.key, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1,
        hidden: false, gone: false, solid: false, walk: false, wreck: null, since: 0, traits: {},
      };
      out.push(f.mech === undefined ? piece : withMech(piece, f.mech, freshState(f.mech, 0)));
    }
    return out;
  }
  /** The objects of one recompute by id (records and untouched pieces); dropped at the start of the next. */
  let objCache: Map<Id, SceneObject> | null = null;
  const objMap = (): Map<Id, SceneObject> => (objCache ??= new Map(objectsNow().map((x) => [x.id, x])));
  const objectNow = (id: Id): SceneObject | undefined => objMap().get(id);

  /** Where an object stands at `now` in record form: its timed move and its carriers applied. */
  function posed(r: CarryRead, x: SceneObject, now: number): SceneObject {
    const pose = objectPoseAt(r, x, now);
    if (pose === null) return x;
    return { ...x, p: pose.p, ry: pose.ry };
  }

  function frameFor(x: SceneObject): { origin: Vec3; min: Vec3; max: Vec3 } | null {
    if (x.body.kind === 'zone') {
      const ring = areaOutline(x.body.area);
      const xs = ring.map((q) => q[0]), zs = ring.map((q) => q[1]);
      return { origin: [0, 0, 0], min: [Math.min(...xs), 0, Math.min(...zs)], max: [Math.max(...xs), x.body.h, Math.max(...zs)] };
    }
    return src === null ? null : frameOf(x, src);
  }

  function target(r: CarryRead, key: string, now: number): Target {
    const id = key.slice(2);
    if (key.startsWith('t:')) {
      const t = w.token(id);
      if (t === undefined || core === null) return { there: false, points: [] };
      if (t.carrier?.kind === 'token') return { there: !t.hidden, points: [], holder: `t:${t.carrier.id}` };
      const feet = tokenFeet(r, id, now);
      if (feet === null) return { there: !t.hidden, points: [] };
      return { there: !t.hidden, points: core.stand(feet.o, { up: feet.up }).points, burns: bearers.has(id) };
    }
    const x = objectNow(id);
    if (x === undefined) return { there: false, points: [] };
    const there = !x.hidden && !x.gone;
    // in a hand: the holder's verdict; thrown into one, the thing is judged where it flies until it lands
    if (x.carrier?.kind === 'token' && !motionRuns(x.motion, now)) return { there, points: [], holder: `t:${x.carrier.id}` };
    const frame = frameFor(x);
    if (frame === null) return { there, points: [] };
    const b = orientedBox(posed(r, x, now), frame);
    return { there, points: boxPoints({ id: x.id, center: b.c, half: b.half, yaw: (b.ry * 180) / Math.PI }), ignore: x.id, burns: dark !== null && burning(x) };
  }

  // ── The dark ───────────────────────────────────────────────────────────────

  const burning = (x: SceneObject): boolean => x.traits.light?.on === true && !x.hidden && !x.gone && x.wreck === null;

  /**
   * The lamps that burn: the scene's own and the burning things, each where it is at `now`. What a player is not shown
   * (hidden, or in the hand of a hidden figurine) lights nothing, as on the pages. A lamp in a hand moves with the eyes
   * of its bearer (`moved`), not with a drag in progress: else a hand could light a room and look into it, and draw back.
   */
  function gatherLamps(r: CarryRead, now: number, moved: ReadonlySet<Id>): { lamps: Array<Lamp<Vec3>>; bearers: typeof bearers } {
    const out: Array<Lamp<Vec3>> = [];
    const hands: typeof bearers = new Map();
    const sees = core!;
    /** The figurine that holds a carried thing, itself or on what it carries; null: nobody. 'hidden': it is out of sight. */
    const holder = (x: SceneObject): Token | 'hidden' | null => {
      let at = motionRuns(x.motion, now) ? undefined : x.carrier;
      for (let n = 0; at !== undefined && n < 8; n++) {
        if (at.kind === 'token') {
          const t = w.token(at.id);
          return t === undefined || t.hidden ? 'hidden' : t;
        }
        const y = w.object(at.id);
        if (y === undefined || y.hidden || y.gone) return 'hidden';
        at = y.carrier;
      }
      return null;
    };
    const place = (id: string, x: SceneObject, lampR: number, at: () => Vec3 | null): void => {
      const by = holder(x);
      if (by === 'hidden') return;
      let p: Vec3 | null;
      if (by === null) {
        p = at();
      } else {
        const known = hands.get(by.id) ?? (moved.has(by.id) ? undefined : bearers.get(by.id));
        const feet = known?.feet ?? tokenFeet(r, by.id, now);
        if (feet === null) return;
        hands.set(by.id, { r: Math.max(lampR, hands.get(by.id)?.r ?? 0), feet: feet.up === undefined ? { o: feet.o } : { o: feet.o, up: feet.up } });
        p = sees.stand(feet.o, { up: feet.up }).eye;
      }
      if (p !== null) out.push({ id, at: p, r: lampR, of: x.id });
    };
    (o.sight.current()?.geometry.lamps ?? []).forEach((l, i) => {
      const id = `scene:${i}`;
      const x = l.key === undefined ? undefined : w.object(l.key);
      const f = l.key === undefined ? undefined : src?.frames.get(l.key);
      if (x === undefined || f === undefined) {
        out.push(l.key === undefined ? { id, at: l.at, r: l.r } : { id, at: l.at, r: l.r, of: l.key });
        return;
      }
      if (x.hidden || x.gone || x.wreck !== null) return;
      const off: Vec3 = [l.at[0] - f.origin[0], l.at[1] - f.origin[1], l.at[2] - f.origin[2]];
      place(id, x, l.r, () => orientedBox(posed(r, x, now), { origin: f.origin, min: off, max: off }).c);
    });
    for (const x of w.objects()) {
      if (!burning(x)) continue;
      place(x.id, x, x.traits.light!.r, () => {
        const at = posed(r, x, now);
        if (x.body.kind === 'zone') return [at.p[0], at.p[1] + Math.min(0.8, Math.max(0.2, x.body.h / 2)), at.p[2]];
        const frame = frameFor(x);
        if (frame === null) return null;
        const b = orientedBox(at, frame);
        // the flame is on top, and never so low that every bump of the floor casts a shadow; inside a wall it is the middle
        const top: Vec3 = [b.c[0], b.c[1] + Math.max(b.half[1] + 0.05, 0.3 - b.half[1]), b.c[2]];
        return sees.stand(top).blind ? b.c : top;
      });
    }
    return { lamps: out, bearers: hands };
  }

  /** The dark and its lamps as they are at `now`; true when anything of it changed, so that everybody sees anew. */
  function placeLamps(r: CarryRead, now: number, moved: ReadonlySet<Id>): boolean {
    const d = w.campaign.dark;
    const is = isDark(d, w.settings.light, o.sight.current()?.geometry.night === true ? 'night' : undefined);
    if (is !== (dark !== null)) statusChanged = true;
    dark = is ? { range: d!.range } : null;
    ({ lamps, bearers } = is ? gatherLamps(r, now, moved) : { lamps: [], bearers: new Map() });
    const key = is ? JSON.stringify([dark!.range, lamps, [...w.chars()].flatMap((c) => (c.nightSight ? [c.id, c.nightSight] : []))]) : '';
    if (sentLamps !== key && link !== null) {
      sentLamps = key;
      link.post({ t: 'lamps', list: lamps });
    }
    if (key === lampsKey) return false;
    lampsKey = key;
    return true;
  }

  /** How far a figurine sees by itself now; undefined: as far as the walls let it. A torch in its hand is at its eyes. */
  const rangeOf = (token: Id): number | undefined => (dark === null ? undefined : ownRange(dark.range, w.char(w.token(token)?.char ?? ''), bearers.get(token)?.r));
  const gaze = (eye: Vec3, range: number | undefined): Gaze => (range === undefined ? [eye[0], eye[1], eye[2]] : [eye[0], eye[1], eye[2], range]);
  const eyeOf = (g: Gaze): Vec3 => [g[0], g[1], g[2]];

  /** Whether the eye sees the spot: a clear line, and in the dark within its range or lit. */
  function seesSpot(g: Gaze, p: Vec3): boolean {
    const eye = eyeOf(g);
    return seesPoint(eye, g[3], p, () => litBy(p, lamps, (l, q) => core!.clear(l.at, q, l.of)), () => core!.clear(eye, p));
  }
  /** Whether the eye sees any of the target's points. */
  function seesTarget(g: Gaze, t: Target): boolean {
    const eye = eyeOf(g);
    if (g[3] === undefined) return core!.sees(eye, t.points, t.ignore);
    const known = (t.lit ??= []);
    return t.points.some((p, i) => seesPoint(
      eye, g[3], p,
      () => t.burns === true || (known[i] ??= litBy(p, lamps, (l, q) => core!.clear(l.at, q, t.ignore, l.of))),
      () => core!.clear(eye, p, t.ignore),
    ));
  }

  /** The public view of a thing now: where it stands at this moment, no path, no motion, no carrier, no act, its state at rest. */
  function viewNow(r: CarryRead, key: string, now: number): PublicView | null {
    const id = key.slice(2);
    if (key.startsWith('t:')) {
      const t = w.token(id);
      if (t === undefined) return null;
      // a frozen view has no way, no carrier and no act (nor its target): what the figurine did is no state of it; its aura
      // goes where it is, and is not seen in the fog
      const { path: _path, carrier: _carrier, up: _up, act: _act, aura: _aura, ...rest } = t;
      const feet = tokenFeet(r, id, now);
      const at: Token = feet === null ? { ...rest } : { ...rest, p: feet.o, ry: feet.ry };
      if (feet?.up !== undefined) at.up = feet.up;
      else if (feet === null && t.up !== undefined) at.up = t.up;
      return viewToken(at, 0, 'public');
    }
    const record = w.object(id);
    if (record === undefined) return objectNow(id) ? { view: 'absent', rev: 0, id, body: { kind: 'piece' } } : null;
    const { motion: _m, carrier: _c, ...rest } = posed(r, record, now);
    const state = mechOf(rest)?.state;
    // frozen: it stands in its state, no swing plays
    const still: SceneObject = state === undefined ? rest : withState(rest, { v: state.v, from: state.v, since: state.since });
    return viewObject(still, 0, 'public', false) as ObjectPublic | ObjectAbsent;
  }

  /** What a character sees of a thing at this moment, to keep. */
  function seenNow(key: string, view: PublicView, points: Vec3[], now: number): Seen {
    const seen: Seen = { at: now, view, points };
    if (!('p' in view) || w.masked(view.p)) return seen;
    if (key.startsWith('t:')) {
      const c = w.char((view as TokenView).char);
      if (c !== undefined) {
        const { label } = view as TokenView;
        const n = faceNumber(c.name, label);
        seen.card = { name: label ?? c.name, look: structuredClone(c.look), portrait: c.portrait, ...(n === null ? {} : { n }) };
      }
    } else {
      seen.card = 'thing';
    }
    return seen;
  }

  const allKeys = (): string[] => [...[...w.tokens()].map((t) => `t:${t.id}`), ...[...objMap().keys()].map((id) => `o:${id}`)];

  /** Keys of everything carried, through any chain, by a thing among `keys`. */
  function withCarried(set: Set<string>): void {
    const carriedBy = (c: { kind: string; id: Id } | undefined): boolean => {
      let at = c;
      for (let n = 0; at !== undefined && n < 8; n++) {
        if (set.has(`${at.kind === 'object' ? 'o' : 't'}:${at.id}`)) return true;
        at = at.kind === 'object' ? w.object(at.id)?.carrier : w.token(at.id)?.carrier;
      }
      return false;
    };
    for (const t of w.tokens()) if (t.carrier !== undefined && carriedBy(t.carrier)) set.add(`t:${t.id}`);
    for (const x of w.objects()) if (x.carrier !== undefined && carriedBy(x.carrier)) set.add(`o:${x.id}`);
  }

  /** The figurine or thing of a key is still in the world (a piece whose record went stands as built). */
  const exists = (key: string): boolean => (key.startsWith('t:') ? w.token(key.slice(2)) !== undefined : objectNow(key.slice(2)) !== undefined);

  /**
   * A thing gone from the world leaves the memory: its last seen view at once, and the figurine its place among the met
   * once no ghost of it is held (a ghost stays until its place is seen empty). Without this the memory and
   * its file would grow with every figurine and thing a campaign ever removed.
   */
  function forget(c: CharFog, key: string): void {
    c.lastSeen.delete(key);
    if (key.startsWith('t:') && !c.ghosts.has(key) && c.met.delete(key.slice(2))) {
      c.ver++;
      dirty = true;
    }
  }
  /** Something was removed: every character forgets what is gone (`forget`). */
  let goneSoon = false;
  /** Memories taken by `keep`, by the name their cells lie under. */
  const kepts = new Map<string, FogKept>();
  let keptSeq = 0;
  /** The names of the memories kept of these characters (null: of everyone), which are dropped. */
  function dropKept(of: readonly Id[] | null): string[] {
    const out = [...kepts.values()].filter((k) => of === null || of.includes(k.char)).map((k) => k.as);
    for (const as of out) kepts.delete(as);
    return out;
  }
  function forgetGone(): void {
    for (const c of chars.values()) {
      for (const key of [...c.lastSeen.keys()]) if (!exists(key)) forget(c, key);
      for (const id of [...c.met]) if (w.token(id) === undefined) forget(c, `t:${id}`);
    }
    for (const id of [...blindTold]) {
      if (w.token(id) !== undefined) continue;
      blindTold.delete(id);
      statusChanged = true;
    }
  }

  // ── Characters ─────────────────────────────────────────────────────────────

  function charFog(id: Id): CharFog {
    let c = chars.get(id);
    if (!c) {
      c = {
        id, keep: false, eyes: new Map(), feet: new Map(), live: new Set(), lastSeen: new Map(), ghosts: new Map(), met: new Set(),
        visible: new Uint32Array(0), explored: null, fileKeys: null, rev: 0, answered: '', ver: 0, seq: 0, inFlight: false, pending: null, resetSeq: 0, fails: 0,
      };
      chars.set(id, c);
    }
    return c;
  }

  /** The characters of the world: a state for every kept one, and for any with memory; gone characters are forgotten. */
  function syncChars(): Set<Id> {
    const changed = new Set<Id>();
    const alive = new Set<Id>();
    for (const c of w.chars()) {
      alive.add(c.id);
      const keep = keepsSight(c) || (watched.get(c.id) ?? 0) > 0;
      const had = chars.get(c.id);
      if (!keep && had === undefined) continue;
      const cf = charFog(c.id);
      if (cf.keep !== keep) {
        cf.keep = keep;
        changed.add(c.id);
        if (!keep) {
          cf.eyes.clear();
          cf.live.clear();
          cf.visible = new Uint32Array(0);
        }
      }
    }
    for (const id of [...chars.keys()]) {
      if (alive.has(id)) continue;
      chars.delete(id);
      link?.post({ t: 'reset', chars: [id, ...dropKept([id])] });
      changed.add(id);
    }
    if (changed.size > 0) statusChanged = true;
    return changed;
  }

  const nameOf = (t: Token) => t.label ?? w.char(t.char)?.name ?? t.id;

  /**
   * The character's eyes: the figurines in `moved` (and any not placed yet) where they stand now, the others where their
   * eyes were last put (a drag in progress moves no eyes), each stance checked again against the occluders now. True
   * when an eye moved, appeared or went.
   */
  function placeEyes(r: CarryRead, c: CharFog, now: number, moved: ReadonlySet<Id>): boolean {
    if (core === null || !c.keep) return false;
    let changed = false;
    const seen = new Set<Id>();
    for (const t of w.tokensOf(c.id)) {
      seen.add(t.id);
      const pinned = moved.has(t.id) ? undefined : c.feet.get(t.id);
      const now3 = pinned === undefined ? tokenFeet(r, t.id, now) : null;
      const feet = pinned !== undefined ? { o: pinned.p, up: pinned.up } : now3 === null ? null : { o: now3.o, up: now3.up };
      const stance: Stance = feet === null ? { eye: null, points: [], blind: true } : core.stand(feet.o, { up: feet.up });
      if (feet !== null) c.feet.set(t.id, { p: feet.o, up: feet.up });
      const was = c.eyes.get(t.id);
      if (was === undefined || !sameVec(was.eye, stance.eye)) changed = true;
      c.eyes.set(t.id, stance);
      if (stance.blind && !blindTold.has(t.id)) {
        blindTold.add(t.id);
        o.notice({ level: 'warn', code: 'fog', text: `Туман войны: фигурка «${nameOf(t)}» стоит внутри стены или пола и ничего не видит` });
        statusChanged = true;
      } else if (!stance.blind && blindTold.delete(t.id)) {
        statusChanged = true;
      }
    }
    for (const id of [...c.eyes.keys()]) {
      if (seen.has(id)) continue;
      c.eyes.delete(id);
      c.feet.delete(id);
      if (blindTold.delete(id)) statusChanged = true;
      changed = true;
    }
    return changed;
  }

  const eyesOf = (c: CharFog): Gaze[] => [...c.eyes].flatMap(([token, s]) => (s.eye === null ? [] : [gaze(s.eye, rangeOf(token))]));

  /**
   * Decides `keys` for the character with these eyes (the ghosts it holds too when `ghostsAll`): live ones refresh what
   * it last saw, a thing no longer live leaves a ghost, a ghost whose place the character sees empty goes.
   */
  function judge(
    r: CarryRead, c: CharFog, keyList: Iterable<string>, now: number, out: FogTouched, ghostsAll: boolean, tcache: Map<string, Target>,
    /** Keys a passed eye of a swept move saw a moment ago: live for that moment, so told either way. */
    glimpsed: ReadonlySet<string> = new Set(),
  ): void {
    if (core === null) return;
    const eyes = eyesOf(c);
    const tgt = (key: string): Target => {
      let t = tcache.get(key);
      if (!t) tcache.set(key, (t = target(r, key, now)));
      return t;
    };
    const own = (key: string): boolean => key.startsWith('t:') && w.token(key.slice(2))?.char === c.id;
    const liveOf = (key: string, depth = 0): boolean => {
      if (own(key)) return true;
      const t = tgt(key);
      if (!t.there) return false;
      if (t.holder !== undefined) return depth < 4 && liveOf(t.holder, depth + 1);
      return t.points.length > 0 && eyes.some((e) => seesTarget(e, t));
    };
    const touch = (key: string) => {
      c.ver++;
      const id = key.slice(2);
      if (key.startsWith('t:')) {
        out.tokens.add(id);
        const ch = w.token(id)?.char;
        if (ch !== undefined) out.chars.add(ch);
      } else {
        out.objects.add(id);
      }
    };
    const checked = new Set<string>();
    for (const key of keyList) {
      checked.add(key);
      const live = liveOf(key);
      if (live) {
        const view = viewNow(r, key, now);
        const t = tgt(key);
        const points = t.holder !== undefined ? tgt(t.holder).points : t.points;
        if (view !== null) c.lastSeen.set(key, seenNow(key, view, points, now));
        if (!c.live.has(key) || c.ghosts.has(key)) touch(key);
        c.live.add(key);
        if (c.ghosts.delete(key)) dirty = true;
        if (key.startsWith('t:') && !c.met.has(key.slice(2))) {
          c.met.add(key.slice(2));
          c.ver++;
          dirty = true;
        }
      } else if (c.live.delete(key) || glimpsed.has(key)) {
        const last = c.lastSeen.get(key);
        if (last !== undefined) c.ghosts.set(key, last);
        touch(key);
        dirty = true;
      }
    }
    // a ghost whose own points the character sees, with the thing not there: the place is seen empty
    for (const [key, g] of [...c.ghosts]) {
      if (!ghostsAll && !checked.has(key)) continue;
      if (c.live.has(key)) continue;
      if (g.points.some((p) => eyes.some((e) => seesSpot(e, p)))) {
        c.ghosts.delete(key);
        touch(key);
        dirty = true;
        if (!exists(key)) forget(c, key);
      }
    }
  }

  /**
   * The verdicts a passed eye gives (a swept move): what it sees is live for a moment (its last-seen view, met), and is
   * added to `into` for `judge` to decide at the end: still seen, told as newly live; not, a ghost.
   */
  function glimpse(r: CarryRead, c: CharFog, eye: Gaze, now: number, tcache: Map<string, Target>, into: Set<string>): void {
    if (core === null) return;
    for (const key of allKeys()) {
      if (c.live.has(key) || into.has(key)) continue;
      let t = tcache.get(key);
      if (!t) tcache.set(key, (t = target(r, key, now)));
      if (!t.there || t.holder !== undefined || t.points.length === 0 || !seesTarget(eye, t)) continue;
      const view = viewNow(r, key, now);
      if (view !== null) c.lastSeen.set(key, seenNow(key, view, t.points, now));
      into.add(key);
      if (key.startsWith('t:') && !c.met.has(key.slice(2))) {
        c.met.add(key.slice(2));
        c.ver++;
        dirty = true;
      }
    }
  }

  // ── Cells ──────────────────────────────────────────────────────────────────

  /**
   * Asks the worker for the character's cells; one request in flight, the latest wins, and the eyes of the requests it
   * replaced add up as passed eyes (at most PASSED_MAX, the newest). `whole`: the passed eyes go with this one, however many.
   */
  function askCells(c: CharFog, passed: Gaze[] = [], whole = false): void {
    if (link === null || !c.keep) return;
    const eyes = eyesOf(c);
    if (c.inFlight) {
      // the eyes of a request replaced before it went out were stood at too: they add to explored space
      const more = new Map([...(c.pending?.passed ?? []), ...(c.pending?.eyes ?? []), ...passed].map((g) => [String(g), g]));
      // the same eye asked again, as when a lamp or a door moved: once is enough
      for (const g of eyes) more.delete(String(g));
      c.pending = { eyes, passed: [...more.values()].slice(-PASSED_MAX) };
      return;
    }
    const later = !whole && passed.length > PASSED_FIRST;
    c.inFlight = true;
    c.pending = later ? { eyes: [], passed } : null;
    c.seq++;
    link.post({ t: 'see', char: c.id, seq: c.seq, eyes, passed: later ? [] : passed });
    guard();
  }

  /** Visible cells in the voxels of the boxes that changed are unseen until the next table (a door moved). */
  function withoutStale(ids: Uint32Array): Uint32Array {
    if (staleBoxes.length === 0 || ids.length === 0) return ids;
    const pad = CELL_SIZE;
    const boxes = staleBoxes.map((b) => {
      const r = Math.hypot(b.half[0], b.half[2]);
      return { x0: b.center[0] - r - pad, x1: b.center[0] + r + pad, y0: b.center[1] - b.half[1] - pad, y1: b.center[1] + b.half[1] + pad, z0: b.center[2] - r - pad, z1: b.center[2] + r + pad };
    });
    return ids.filter((i) => {
      const x = centres[i * 3] / 1000, y = centres[i * 3 + 1] / 1000, z = centres[i * 3 + 2] / 1000;
      return !boxes.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && z >= b.z0 && z <= b.z1);
    });
  }

  /** Asks for a failed count again in a while, twice as long after each failure. */
  function again(fails: number, fn: () => void): void {
    const my = gen;
    const t = setTimeout(() => {
      if (my === gen && enabled && core !== null && link !== null) fn();
    }, (o.retryMs ?? 500) * 2 ** (fails - 1));
    t.unref?.();
  }
  /** The characters whose sight was asked for in vain COUNT_TRIES times. */
  const uncounted = (): CharFog[] => [...chars.values()].filter((c) => c.keep && c.fails >= COUNT_TRIES);
  /** The GM was told of a count that does not come; once, till every count comes again. */
  let failTold = false;
  /** The players' scene stays dark for a count that does not come: the GM is told, and may switch the fog off. */
  function tellFailed(): void {
    statusChanged = true;
    if (failTold) return;
    failTold = true;
    o.notice({ level: 'warn', code: 'fog', text: 'Туман войны: не удалось посчитать, что видно персонажам. Их игроки видят сцену тёмной или такой, как раньше, пока туман включён; сервер попробует снова, когда сдвинется фигурка персонажа или изменятся двери, свет или сама сцена' });
  }
  function giveUp(): void {
    statusChanged = true;
    if (broken) return;
    broken = true;
    if (cellsId === '') tellFailed();
  }

  function onCellsMessage(m: FromCells): void {
    if (m.t === 'error') {
      o.log(`Туман войны: сбой в потоке клеток (${m.op ?? '?'}): ${m.msg}`);
      if (m.op === 'build') {
        // no table: it is asked for again, with the triangles and the file's keys, in a while and by the next change
        building = false;
        wantId = '';
        sentHash = null;
        statusChanged = true;
        if (++buildFails >= COUNT_TRIES) giveUp();
        else again(buildFails, () => { if (wantId === '') checkSplitters(); });
        flushStatus();
      }
      const c = m.char === undefined ? undefined : chars.get(m.char);
      if (c !== undefined && m.seq === c.seq) {
        c.fails++;
        if (c.fails === COUNT_TRIES) {
          c.ver++;
          tellFailed();
          flushStatus();
        } else if (c.fails < COUNT_TRIES) {
          again(c.fails, () => { if (chars.get(c.id) === c && c.fails > 0 && !c.inFlight) askCells(c); });
        }
        release(c);
      }
      wake();
      return;
    }
    if (m.t === 'packed') {
      packs.get(m.seq)?.done(m);
      return;
    }
    if (m.t === 'copied') {
      const c = chars.get(m.as);
      if (c === undefined || m.cellsId !== cellsId) return;
      c.explored = m.bits;
      c.rev++;
      c.ver++;
      saveSoon();
      for (const fn of cellsListeners) fn([c.id]);
      return;
    }
    if (m.t === 'ready') {
      building = false;
      buildFails = 0;
      broken = false;
      if (uncounted().length === 0) failTold = false;
      former = null;
      cellsId = m.cellsId;
      count = m.count;
      cellPart = m.cellPart;
      keys = m.keys;
      centres = m.centres;
      const grid = gridOf(keys);
      sideOf = grid === null ? new Uint32Array(0) : cellIds(grid, keys);
      shape = grid === null ? null : { cellsId, grid, cells: encodeIds(onceEach(sideOf)) };
      ground = grid === null ? null : createGround(cellsId, grid, sideOf, centres);
      const withCells = new Set(cellPart);
      bareParts = partIds.flatMap((_, i) => (withCells.has(i + 1) ? [] : [i + 1]));
      st.shapeBytes = shape?.cells.length ?? 0;
      if (grid === null && count > 0) {
        o.notice({ level: 'warn', code: 'fog', text: 'Туман войны: сцена слишком велика, чтобы открывать её по частям. У игроков она остаётся тёмной, пока туман включён' });
      }
      st.buildMs = m.ms;
      staleBoxes = [];
      // the file's keys are in a table now; later tables remap from the one before
      if (file !== null) file = { ...file, chars: [] };
      for (const e of m.explored) {
        const c = chars.get(e.id) ?? (w.char(e.id) ? charFog(e.id) : null);
        if (c === null) continue;
        c.explored = e.bits;
        c.fileKeys = null;
        c.rev++;
      }
      for (const c of chars.values()) {
        if (c.explored === null || c.explored.length !== Math.ceil(count / 8)) c.explored = bitsFor(count);
        c.fileKeys = null;
        c.visible = new Uint32Array(0);
      }
      if (m.dropped > 0) {
        const text = `Туман войны: клетки обзора построены заново, ${m.dropped} разведанных клеток не перенесены (новая геометрия, двери или обновление стола)`;
        o.log(text);
        o.notice({ level: 'warn', code: 'fog', text });
      }
      o.log(`Туман войны, клеток обзора: ${count} за ${Math.round(m.ms)} мс; разведанное перенесено, клеток: ${m.kept}`);
      statusChanged = true;
      saveSoon();
      // a newer table was asked for while this one was built
      if (wantId !== cellsId) build();
      for (const c of chars.values()) askCells(c);
      flushStatus();
      wake();
      return;
    }
    // seen
    const c = chars.get(m.char);
    st.cellsMs = m.ms;
    st.cellsMaxMs = Math.max(st.cellsMaxMs, m.ms);
    if (c !== undefined && m.cellsId === cellsId && m.cellsId !== '') {
      c.answered = cellsId;
      if (c.fails >= COUNT_TRIES) statusChanged = true;
      c.fails = 0;
      if (uncounted().length === 0) failTold = false;
      flushStatus();
      c.visible = withoutStale(m.visible);
      if (c.explored === null) c.explored = bitsFor(count);
      // asked before a reset: the worker forgot what it added then, and so does this mirror
      if (m.seq > c.resetSeq) for (const i of m.added) setBit(c.explored, i);
      c.rev++;
      c.ver++;
      if (m.added.length > 0) saveSoon();
    }
    // an answer to an older request than the last one asked: the last one is still coming
    if (c !== undefined && m.seq === c.seq) release(c);
    wake();
  }

  /** The last request of the character is answered (or failed): the one waiting goes out. */
  function release(c: CharFog): void {
    c.inFlight = false;
    if (c.pending !== null) {
      const p = c.pending;
      c.pending = null;
      askCells(c, p.passed, true);
    }
    for (const fn of cellsListeners) fn([c.id]);
  }

  function build(): void {
    if (link === null || core === null || building) return;
    const scene = o.sight.current();
    if (scene === null) return;
    const splitters = o.sight.occluders().splitters;
    building = true;
    const triangles = sentHash === scene.hash ? undefined : scene.triangles.slice();
    sentHash = scene.hash;
    // the file's keys go with every build until a table is ready (a failed build keeps them)
    let load: Load | undefined;
    if (file !== null && cellsId === '') {
      load = { cellsId: file.cellsId, chars: file.chars.map((c) => ({ id: c.id, keys: c.explored })) };
      if (former !== null && file.cellsId !== wantId) {
        const { hash, triangles, splitters } = former, { cellsId } = file;
        const rules = Array.from({ length: CELL_RULES }, (_, i) => i + 1).find((n) => cellsIdOf(hash, splitters, n) === cellsId);
        if (rules !== undefined) load.from = { triangles, splitters, rules };
      }
    }
    builtSplitters = splitters;
    const m: ToCells = { t: 'build', cellsId: wantId, hash: scene.hash, occluders: JSON.parse(occKey || '[]') as SightBox[], splitters, parts: (scene.geometry.parts ?? []).map((p) => ({ min: p.min, max: p.max })) };
    if (triangles !== undefined) m.triangles = triangles;
    if (load !== undefined) m.load = load;
    link.post(m, triangles === undefined ? [] : [triangles.buffer as ArrayBuffer]);
    statusChanged = true;
    // a «see» armed the short wait: the build behind it gets its own
    if (watchMs < buildWait()) unguard();
    guard();
  }

  // ── Geometry and occluders ────────────────────────────────────────────────

  /** The occluders as they stand at `now` (timed moves and carriers applied); true when they changed. */
  function placeOccluders(now: number): boolean {
    if (core === null || src === null) return false;
    st.occluderRuns++;
    const r = reader();
    const posedIds = new Set<Id>();
    const moving = objectsNow().map((x) => {
      if (x.motion === undefined && x.carrier === undefined) return x;
      posedIds.add(x.id);
      return posed(r, x, now);
    });
    const boxes = occludersOf(moving.filter((x) => w.object(x.id) !== undefined), src);
    occRev = o.sight.occluders().rev;
    occPosed = boxes.filter((b) => posedIds.has(b.id)).map((b) => b.id);
    occAt = now;
    const key = JSON.stringify(boxes);
    if (key === occKey) return false;
    occKey = key;
    core.setOccluders(boxes);
    link?.post({ t: 'occluders', boxes });
    return true;
  }

  /**
   * Whether an occluder placed through a timed move or a carrier may stand elsewhere now than when it was placed: its
   * move, or one of a carrier up its chain, ran after `occAt`, or a figurine of the chain is on a path or is `dragged`.
   * A finished move keeps its record until a pose is set by hand, and a carrier at rest moves nothing.
   */
  function occludersMoved(dragged: Id): boolean {
    for (const id of occPosed) {
      const x = w.object(id);
      if (x === undefined || motionRuns(x.motion, occAt)) return true;
      let at = x.carrier;
      for (let n = 0; at !== undefined; n++) {
        if (n >= 8) return true;
        if (at.kind === 'object') {
          const y = w.object(at.id);
          if (y === undefined || motionRuns(y.motion, occAt)) return true;
          at = y.carrier;
        } else {
          const t = w.token(at.id);
          if (t === undefined || t.id === dragged || pathRuns(t.path, occAt)) return true;
          at = t.carrier;
        }
      }
    }
    return false;
  }

  /** The splitters of the store against the table built: a new table when they changed. */
  function checkSplitters(): void {
    const scene = o.sight.current();
    if (scene === null) return;
    const splitters = o.sight.occluders().splitters;
    const id = cellsIdOf(scene.hash, splitters);
    if (id === wantId) return;
    wantId = id;
    if (cellsId !== '') {
      // the voxels of every box that came, went or moved are unseen until the new table arrives
      const before = new Set(builtSplitters.map((b) => JSON.stringify(b)));
      const after = new Set(splitters.map((b) => JSON.stringify(b)));
      staleBoxes = [...builtSplitters.filter((b) => !after.has(JSON.stringify(b))), ...splitters.filter((b) => !before.has(JSON.stringify(b)))];
      for (const c of chars.values()) c.visible = withoutStale(c.visible);
    }
    build();
  }

  /** The GM is told that no geometry serves only when none comes in a while: his page sends one right after a new level or a new build. */
  let blindTimer: ReturnType<typeof setTimeout> | null = null;
  function tellBlind(): void {
    calmBlind();
    if (o.flat) return;
    blindTimer = setTimeout(() => {
      blindTimer = null;
      if (o.sight.current() !== null) return;
      o.notice({ level: 'warn', code: 'fog', text: 'Туман войны включён, но стен этой сцены стол ещё не знает: всё, что туман может скрыть, скрыто, пока их не пришлёт страница ведущего' });
    }, o.blindMs ?? 20_000);
    blindTimer.unref?.();
  }
  /** A geometry came, or the fog is off: there is nothing to tell. */
  function calmBlind(): void {
    if (blindTimer !== null) clearTimeout(blindTimer);
    blindTimer = null;
  }

  /** The core follows the geometry that serves: rebuilt on a new one (about a second), null without (fail closed). */
  function placeGeometry(): boolean {
    const scene = o.sight.current();
    const hash = scene?.hash ?? null;
    if (hash === coreHash) return false;
    coreHash = hash;
    buildFails = 0;
    broken = false;
    statusChanged = true;
    if (scene === null) {
      core = null;
      src = null;
      partIds = [];
      occKey = '';
      // the worker stops seeing until a build: the next geometry, the same hash included, must build one
      wantId = '';
      link?.post({ t: 'drop' });
      for (const c of chars.values()) {
        c.visible = new Uint32Array(0);
        c.eyes.clear();
        c.live.clear();
      }
      if (enabled) tellBlind();
      return true;
    }
    calmBlind();
    const start = performance.now();
    core = createSightCore(indexTriangles(scene.triangles));
    src = { origin: scene.geometry.origin, frames: scene.frames };
    partIds = (scene.geometry.parts ?? []).map((p) => p.id);
    occKey = '';
    o.log(`Туман войны: ядро обзора за ${Math.round(performance.now() - start)} мс`);
    return true;
  }

  // ── The ticker ─────────────────────────────────────────────────────────────

  /** What moves on the server clock now: figurines on a path, objects in a timed move, and everything they carry. */
  function movingKeys(now: number): Set<string> {
    const set = new Set<string>();
    for (const t of w.tokens()) if (t.path !== undefined && pathRuns(t.path, now)) set.add(`t:${t.id}`);
    for (const x of w.objects()) if (motionRuns(x.motion, now)) set.add(`o:${x.id}`);
    if (set.size > 0) withCarried(set);
    return set;
  }

  let lastMoving = new Set<string>();
  function tick(): void {
    if (!enabled || core === null) return stopTicker();
    const start = performance.now();
    const now = o.clock();
    const moving = movingKeys(now);
    // the moment after the last move: once more where everything ended
    const keysNow = new Set([...moving, ...lastMoving]);
    lastMoving = moving;
    if (keysNow.size === 0) return stopTicker();
    const out = refresh(now, keysNow, new Set([...keysNow].filter((k) => k.startsWith('t:')).map((k) => k.slice(2))));
    st.ticks++;
    const ms = performance.now() - start;
    st.tickMs = ms;
    st.tickMaxMs = Math.max(st.tickMaxMs, ms);
    emitChange(out);
  }
  function startTicker(now: number): void {
    if (ticker !== null || !enabled) return;
    const moving = movingKeys(now);
    if (moving.size === 0) return;
    // a move over before the first tick is looked at where it ended all the same
    lastMoving = moving;
    ticker = setInterval(tick, o.tickMs ?? 250);
    ticker.unref?.();
  }
  function stopTicker(): void {
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
    lastMoving = new Set();
  }

  // ── The one recompute ──────────────────────────────────────────────────────

  let dirty = false;
  let statusChanged = false;
  /** The characters whose memory was put in the place of another (`bring`): the next recompute judges them from the start. */
  let due = new Set<Id>();

  /**
   * Recomputes after a change: the geometry, the occluders and the splitters first, then the eyes of the characters
   * (`eyesMoved`: figurines whose eyes go to where they stand now), then the verdicts of `keys` for everyone and of
   * everything for a character whose eyes moved or that is in `force` (a reset). `frame`: the figurine of a drag frame,
   * which skips the occluders and the splitters while the store's revision is the one placed and none of them moved.
   */
  function refresh(
    now: number, keyList: Set<string>, eyesMoved: ReadonlySet<Id>, passed?: { char: Id; token: Id; eyes: Vec3[] }, force?: ReadonlySet<Id>, frame?: Id,
  ): FogTouched {
    const out = emptyTouched();
    objCache = null;
    const geometry = placeGeometry();
    if (core === null) {
      // fail closed: every verdict below the GM and the owners went to none
      if (geometry) {
        for (const t of w.tokens()) {
          out.tokens.add(t.id);
          out.chars.add(t.char);
        }
        for (const x of w.objects()) out.objects.add(x.id);
      }
      flushStatus();
      return out;
    }
    // up to 25 frames a second per dragging player: the boxes, their JSON and the splitters' hash cost O(objects) each
    const still = frame !== undefined && !geometry && occKey !== '' && o.sight.occluders().rev === occRev && !occludersMoved(frame);
    const occluders = !still && (placeOccluders(now) || geometry);
    if (!still) checkSplitters();
    const r = reader();
    const membership = syncChars();
    // a drag frame moves no eyes, so it moves no lamp either
    const light = frame === undefined && placeLamps(r, now, eyesMoved);
    const way = passed === undefined ? [] : passed.eyes.map((e) => gaze(e, rangeOf(passed.token)));
    const tcache = new Map<string, Target>();
    let all: string[] | null = null;
    for (const c of chars.values()) {
      if (!c.keep) continue;
      const moved = placeEyes(r, c, now, eyesMoved) || membership.has(c.id);
      if (moved) c.ver++;
      const glimpsed = new Set<string>();
      if (passed !== undefined && passed.char === c.id) for (const e of way) glimpse(r, c, e, now, tcache, glimpsed);
      if (moved || occluders || geometry || light || force?.has(c.id) || due.has(c.id) || (passed !== undefined && passed.char === c.id)) {
        all ??= allKeys();
        judge(r, c, [...all, ...c.live], now, out, true, tcache, glimpsed);
        askCells(c, passed !== undefined && passed.char === c.id ? way : []);
      } else if (keyList.size > 0) {
        judge(r, c, keyList, now, out, false, tcache);
      }
    }
    due.clear();
    // after the verdicts: a thing removed in sight has left its ghost (or been seen gone) first
    if (goneSoon) {
      goneSoon = false;
      forgetGone();
    }
    if (dirty) saveSoon();
    dirty = false;
    startTicker(now);
    flushStatus();
    return out;
  }

  function keysOf(t: Touched): Set<string> {
    const set = new Set<string>();
    for (const id of t.tokens) set.add(`t:${id}`);
    for (const id of t.moved ?? []) set.add(`t:${id}`);
    for (const id of t.objects ?? []) set.add(`o:${id}`);
    if (t.env === true) for (const x of objectsNow()) set.add(`o:${x.id}`);
    // a character's figurines follow a change of the character (a new owner, a figurine hidden with it)
    for (const id of t.chars) for (const tok of w.tokensOf(id)) set.add(`t:${tok.id}`);
    withCarried(set);
    return set;
  }

  // ── Switching on and off ───────────────────────────────────────────────────

  /** Counts every switch on or off: what a switch started checks it after every wait and gives up when it changed. */
  let gen = 0;
  /** Switches run one after another: an off writes the memory and closes its worker before the next on reads it. */
  let switching: Promise<void> = Promise.resolve();
  /**
   * Worker deaths in a row: a worker that stayed up `stableMs` (default 30 s) starts the count again; at WORKER_TRIES the
   * cells run on the main thread (a worker that builds and dies at once must not restart every 0.2 s for ever).
   */
  let failures = 0;
  /**
   * `pack` requests waiting for their answer, with the link asked; null: no answer (the link died, or none came in
   * `packMs`), and the file is made on this thread from the copy taken when it was asked.
   */
  let packSeq = 0;
  const packs = new Map<number, { link: CellLink; done: (m: Extract<FromCells, { t: 'packed' }> | null) => void }>();
  /** Answers every pack waiting on `l` with null. */
  const dropPacks = (l: CellLink | null) => {
    for (const p of [...packs.values()]) if (l === null || p.link === l) p.done(null);
  };

  /**
   * The watchdog of the link: armed while an answer is owed (a build, a «see», a pack), started again by every message.
   * A worker alive but stuck would otherwise leave the cells as they are until the server restarts; killed, it takes
   * the path of a crash (`attach`), which starts a new one with the explored space.
   */
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  /** The wait the watchdog was armed with. */
  let watchMs = 0;
  const buildWait = () => o.buildAnswerMs ?? 120_000;
  const owed = (l: CellLink): boolean => building || [...chars.values()].some((c) => c.inFlight) || [...packs.values()].some((p) => p.link === l);
  function unguard(): void {
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = null;
  }
  function guard(): void {
    const l = link;
    if (watchdog !== null || l === null) return;
    const ms = building ? buildWait() : o.answerMs ?? 15_000;
    watchMs = ms;
    watchdog = setTimeout(() => {
      watchdog = null;
      if (link !== l || !owed(l)) return;
      o.log(`Туман войны: поток клеток не отвечает ${Math.round(ms / 1000)} с; останавливаю его и запускаю заново`);
      void l.kill().catch((e: unknown) => o.log(`Туман войны: поток клеток не остановлен: ${textOf(e)}`));
    }, ms);
    watchdog.unref?.();
  }

  /** Opens the cell link: a worker, or this thread after a failure to start one or too many deaths. */
  function openLink(): CellLink {
    const thread = (o.thread ?? true) && failures < WORKER_TRIES;
    try {
      return o.cellsLink?.(thread) ?? openCells({ thread });
    } catch (e) {
      o.log(`Туман войны: поток клеток не запущен (${textOf(e)}), клетки считаются в основном потоке`);
      return o.cellsLink?.(false) ?? openCells({ thread: false });
    }
  }

  /** Listens to a link; when it dies, the explored space goes to a new one as keys of the table it had. */
  function attach(l: CellLink): void {
    link = l;
    sentLamps = '';
    const up = performance.now();
    statusChanged = true;
    if (!l.thread && (o.thread ?? true)) o.log('Туман войны: поток клеток не держится, клетки считаются в основном потоке');
    // a link being closed by an off still answers the memory it was asked for
    l.onMessage((m) => {
      if (link === l) unguard();
      if (link === l || m.t === 'packed') onCellsMessage(m);
      if (link === l && owed(l)) guard();
    });
    l.onExit((why) => {
      // a memory asked of this link is made here, from the copy taken when asked, whoever holds the link now
      dropPacks(l);
      if (link !== l) return;
      unguard();
      if (performance.now() - up >= (o.stableMs ?? 30_000)) failures = 0;
      failures++;
      // the keys are labelled with the table they come from before that name is cleared
      file = memoryFileSync();
      link = null;
      dropKept(null);
      sentHash = null;
      cellsId = '';
      count = 0;
      building = false;
      buildFails = 0;
      broken = false;
      for (const c of chars.values()) {
        c.inFlight = false;
        c.pending = null;
        c.explored = null;
        c.fileKeys = file.chars.find((x) => x.id === c.id)?.explored ?? null;
      }
      statusChanged = true;
      flushStatus();
      const my = gen;
      let refused = false;
      const reopen = (wait: number): void => {
        const t = setTimeout(() => {
          if (my !== gen || !enabled || link !== null) return;
          try {
            attach(openLink());
          } catch (e) {
            if (!refused) o.log(`Туман войны: поток клеток не запущен заново (${textOf(e)}), пробую снова каждые 5 секунд`);
            refused = true;
            giveUp();
            flushStatus();
            return reopen(o.reopenMs ?? 5_000);
          }
          if (refused) o.log('Туман войны: поток клеток снова запущен');
          wantId = '';
          emitChange(refresh(o.clock(), new Set(), new Set()));
        }, wait);
        t.unref?.();
      };
      const wait = Math.min(5_000, 200 * 2 ** (failures - 1));
      o.log(`Туман войны: поток клеток остановился (${why}); запускаю заново через ${wait} мс`);
      reopen(wait);
    });
  }

  function start(): void {
    enabled = true;
    const my = ++gen;
    statusChanged = true;
    const run = switching.then(async () => {
      if (my !== gen) return;
      attach(openLink());
      const f = await store.load().catch((e: unknown) => {
        o.log(`Туман войны: память не прочитана: ${textOf(e)}`);
        return null;
      });
      if (my !== gen) return;
      if (f !== null) remember(f);
    });
    loading = run.finally(() => {
      if (my !== gen) return;
      loading = null;
      left = null;
      const out = refresh(o.clock(), new Set(), new Set());
      if (o.sight.current() === null) tellBlind();
      emitChange(out);
      wake();
    });
    switching = loading.catch(() => {});
  }

  /** The characters' memory from a file, over none. */
  function remember(f: FogFile): void {
    file = f;
    const seenOf = (g: StoredGhost): Seen => ({ at: g.at, view: g.view as PublicView, points: g.points, ...(g.card === undefined ? {} : { card: g.card }) });
    for (const c of f.chars) {
      if (w.char(c.id) === undefined) continue;
      const cf = charFog(c.id);
      cf.fileKeys = c.explored;
      for (const m of c.met) cf.met.add(m);
      for (const g of c.ghosts) cf.ghosts.set(g.key, seenOf(g));
      for (const g of c.known ?? []) cf.lastSeen.set(g.key, seenOf(g));
    }
    // figurines removed since
    goneSoon = true;
  }

  /** `putBack` with the fog on: what the characters saw since `at` goes, and with `f` all their memory is `f`'s. */
  function bring(at: number, f: FogFile | null, now: number): void {
    for (const c of chars.values()) {
      for (const seen of [c.ghosts, c.lastSeen]) for (const [key, s] of seen) if (f !== null || s.at > at) seen.delete(key);
      c.live.clear();
      c.ver++;
    }
    goneSoon = true;
    dirty = true;
    if (f === null) return;
    // the doors stand as they did then: the table of the cells is that time's own, and takes its keys as they are
    objCache = null;
    placeGeometry();
    if (core !== null) {
      placeOccluders(now);
      checkSplitters();
    }
    dropKept(null);
    for (const c of chars.values()) {
      c.met.clear();
      c.explored = count > 0 ? bitsFor(count) : null;
      c.fileKeys = null;
      c.visible = new Uint32Array(0);
      // nothing is known of it before the cells answer
      c.answered = '';
      c.resetSeq = c.seq;
      c.pending = null;
      c.rev++;
    }
    remember(f);
    due = new Set(chars.keys());
    link?.post({ t: 'load', cellsId: f.cellsId, chars: [...chars.values()].map((c) => ({ id: c.id, keys: c.fileKeys ?? new Float64Array(0) })) });
    // a table is there and takes them now; else they go with its build
    if (cellsId !== '') file = { ...f, chars: [] };
  }

  /** Off: the state goes now; the memory as it is now is written and the worker closed, then the next switch may run. */
  function stop(): Promise<void> {
    enabled = false;
    gen++;
    calmBlind();
    stopTicker();
    const l = link;
    // asked of the worker before anything is cleared; the answer comes while this switch waits
    const memory = chars.size > 0 ? memoryFile() : null;
    if (memory !== null) {
      const heads = memoryHeads();
      const at: MemoryAt = { cellsId, count, keys, file };
      left = () => memoryFrom(heads, at);
      // in place of a save on its way that would read the state cleared below
      store.schedule(left);
    }
    link = null;
    unguard();
    loading = null;
    core = null;
    coreHash = null;
    src = null;
    occKey = '';
    occRev = -1;
    occPosed = [];
    dark = null;
    lamps = [];
    lampsKey = '';
    bearers = new Map();
    wantId = '';
    cellsId = '';
    building = false;
    buildFails = 0;
    broken = false;
    failTold = false;
    sentHash = null;
    count = 0;
    chars = new Map();
    due.clear();
    dropKept(null);
    blindTold.clear();
    file = null;
    statusChanged = true;
    flushStatus();
    switching = switching.then(async () => {
      if (memory !== null) {
        const f = await memory;
        store.schedule(() => f);
      }
      await store.flush();
      if (!enabled && !store.unsaved()) left = null;
      dropPacks(l);
      await l?.close();
    }).catch((e: unknown) => o.log(`Туман войны: память при выключении не записана: ${textOf(e)}`));
    wake();
    return switching;
  }

  /** What the memory file keeps of a character but its explored keys. */
  interface Head { id: Id; met: Id[]; ghosts: StoredGhost[]; known?: StoredGhost[] }
  /** Met figurines and ghosts of every character with memory, as the file keeps them; explored keys left to the caller. */
  function memoryHeads(): Array<{ head: Head; c: CharFog }> {
    const stored = ([key, g]: readonly [string, Seen]): StoredGhost => ({ key, at: g.at, view: g.view, points: g.points, ...(g.card === undefined ? {} : { card: g.card }) });
    return [...chars.values()].map((c) => {
      const known = [...c.lastSeen].filter(([key, s]) => s.card !== undefined && s.card !== 'thing' && !c.ghosts.has(key) && w.token(key.slice(2))?.char !== c.id);
      return { head: { id: c.id, met: [...c.met].sort(), ghosts: [...c.ghosts].map(stored), ...(known.length > 0 ? { known: known.map(stored) } : {}) }, c };
    });
  }

  /**
   * The memory file: the explored keys packed and deflated by the worker (`pack`), which owns the bits and the keys, so
   * this thread only joins the parts; on this thread while no table is built or no worker answers.
   */
  function memoryFile(): FogOut | Promise<FogOut> {
    const l = link;
    if (l === null || cellsId === '' || building) return memoryFileSync();
    const heads = memoryHeads();
    // what the file is made of on this thread if no answer comes: an off may clear the state meanwhile
    const at: MemoryAt = { cellsId, count, keys, file };
    const seq = ++packSeq;
    const answer = new Promise<FogOut>((resolve) => {
      const timer = setTimeout(() => packs.get(seq)?.done(null), o.packMs ?? 10_000);
      timer.unref?.();
      packs.set(seq, { link: l, done: (m) => {
        clearTimeout(timer);
        packs.delete(seq);
        if (m === null || m.cellsId === '') return resolve(memoryFrom(heads, at));
        const packed = new Map(m.chars.map((c) => [c.id, c]));
        const out: FogOut = { cellsId: m.cellsId, chars: [] };
        for (const { head: h } of heads) {
          const k = packed.get(h.id);
          const explored: PackedKeys | Float64Array = k !== undefined ? { n: k.n, deflated: k.bytes } : new Float64Array(0);
          const n = k?.n ?? 0;
          if (n === 0 && h.ghosts.length === 0 && h.met.length === 0) continue;
          out.chars.push({ ...h, explored });
        }
        resolve(out);
      } });
    });
    l.post({ t: 'pack', seq });
    guard();
    return answer;
  }

  /** The memory file made on this thread from the mirror: before the first table, after a worker died, at exit. */
  function memoryFileSync(): FogFile {
    return memoryFrom(memoryHeads(), { cellsId, count, keys, file });
  }

  /** The memory file from these heads and the table they were taken with. */
  function memoryFrom(heads: ReturnType<typeof memoryHeads>, at: MemoryAt): FogFile {
    const out: FogFile = { cellsId: at.cellsId, chars: [] };
    for (const { head: h, c } of heads) {
      const explored = c.explored !== null && at.count > 0 && c.explored.length === Math.ceil(at.count / 8)
        ? keysOfBits(c.explored, at.keys)
        : c.fileKeys ?? new Float64Array(0);
      if (explored.length === 0 && h.ghosts.length === 0 && h.met.length === 0) continue;
      out.chars.push({ ...h, explored });
    }
    // keys from a file not yet given to a table keep the file's table name
    if ((at.cellsId === '' || at.count === 0) && at.file !== null) out.cellsId = at.file.cellsId;
    return out;
  }
  /** The keys of the cells set in `bits`, sorted (ids are sorted by key). */
  function keysOfBits(bits: Uint8Array, table: Float64Array): Float64Array {
    const ids = idsOf(bits);
    const out = new Float64Array(ids.length);
    for (let k = 0; k < ids.length; k++) out[k] = table[ids[k]];
    return out;
  }
  const saveSoon = () => {
    // while the memory is read there is nothing yet to write
    if (enabled && loading === null) store.schedule(() => left?.() ?? memoryFile());
  };

  // ── Notifications ──────────────────────────────────────────────────────────

  function emitChange(t: FogTouched): void {
    if (t.tokens.size + t.objects.size + t.chars.size === 0) return;
    for (const fn of changeListeners) fn(t);
  }
  /** 'failed': there is no table and no more trying till something changes, or the one there cannot be numbered. */
  function tableState(): 'building' | 'ready' | 'failed' {
    if (cellsId === '') return broken ? 'failed' : 'building';
    return shape === null ? 'failed' : building ? 'building' : 'ready';
  }
  function status(): FogStatus {
    const blind: FogStatus['blind'] = [];
    for (const id of blindTold) {
      const t = w.token(id);
      if (t) blind.push({ token: id, name: nameOf(t) });
    }
    const kept: FogStatus['chars'] = [];
    for (const c of chars.values()) if (c.keep) kept.push({ id: c.id, name: w.char(c.id)?.name ?? c.id });
    return {
      on: enabled, geometry: core !== null, cellsOnMain: enabled && link !== null && !link.thread && (o.thread ?? true),
      cells: !enabled ? 'off' : core === null ? 'none' : tableState(),
      count, chars: kept, blind, ...(enabled && uncounted().length > 0 ? { uncounted: uncounted().map((c) => ({ id: c.id, name: w.char(c.id)?.name ?? c.id })) } : {}), ...(enabled && dark !== null ? { dark: true } : {}),
    };
  }
  function flushStatus(): void {
    if (!statusChanged) return;
    statusChanged = false;
    const s = status();
    for (const fn of statusListeners) fn(s);
  }
  function wake(): void {
    const list = waits;
    waits = [];
    for (const fn of list) fn();
  }

  // ── Viewers ────────────────────────────────────────────────────────────────

  /** The characters of each viewer, until something changes: every figurine asks for every page. */
  const charsOf = new Map<string, Id[]>();
  const viewerFogs = (viewer: Actor): CharFog[] => {
    const key = viewerKey(viewer);
    let ids = charsOf.get(key);
    if (ids === undefined) charsOf.set(key, (ids = viewerChars(viewer, w.chars())));
    return ids.flatMap((id) => chars.get(id) ?? []);
  };
  /** The viewer's characters, or the one named. */
  const of = (viewer: Actor, char: Id | undefined): CharFog[] => (char === undefined ? viewerFogs(viewer) : [chars.get(char)].flatMap((c) => c ?? []));
  const ownsKey = (viewer: Actor, key: string): boolean => {
    if (!key.startsWith('t:')) return false;
    const t = w.token(key.slice(2));
    const c = t ? w.char(t.char) : undefined;
    return looksThrough(viewer, c);
  };

  /** Everything these characters know is told as changed, whatever it is after a memory was forgotten or brought back. */
  function knownBy(list: readonly CharFog[], into: Set<string>): void {
    for (const c of list) {
      for (const k of c.live) into.add(k);
      for (const k of c.ghosts.keys()) into.add(k);
      // one met leaves the order of turns, or comes back into it
      for (const id of c.met) into.add(`t:${id}`);
    }
  }
  function tellKnown(known: ReadonlySet<string>, out: FogTouched): void {
    for (const k of known) {
      const id = k.slice(2);
      if (k.startsWith('t:')) {
        out.tokens.add(id);
        const ch = w.token(id)?.char;
        if (ch !== undefined) out.chars.add(ch);
      } else {
        out.objects.add(id);
      }
    }
    dirty = false;
    saveSoon();
    emitChange(out);
  }

  // ── Start ──────────────────────────────────────────────────────────────────

  o.sight.onChange(() => {
    if (!enabled || loading !== null) return;
    // a GM page brought or dropped the geometry, or the occluders changed outside a request
    queueMicrotask(() => {
      if (!enabled) return;
      const now = o.clock();
      if (o.sight.occluders().rev === occRev && o.sight.current()?.hash === coreHash) return;
      emitChange(refresh(now, new Set(), new Set()));
    });
  });
  if (w.campaign.fog === true) start();

  return {
    on: () => enabled,
    update(t, now) {
      charsOf.clear();
      if (t.campaign && (w.campaign.fog === true) !== enabled) {
        if (w.campaign.fog === true) start();
        else void stop();
        return emptyTouched();
      }
      if (!enabled || loading !== null) return emptyTouched();
      if (t.env === true || [...t.tokens].some((id) => w.token(id) === undefined) || [...t.objects ?? []].some((id) => w.object(id) === undefined)) goneSoon = true;
      // a figurine added, patched, set down or carried off by the server: its eyes go where it stands
      return refresh(now, keysOf(t), new Set([...t.tokens, ...(t.moved ?? [])]));
    },
    move(id, final, now, trail = []) {
      if (!enabled || loading !== null || core === null) return emptyTouched();
      const t = w.token(id);
      const set = new Set([`t:${id}`]);
      withCarried(set);
      if (t === undefined || !final) return refresh(now, set, new Set(), undefined, undefined, id);
      const c = chars.get(t.char);
      if (c === undefined || !c.keep) return refresh(now, set, new Set([id]));
      const from = c.feet.get(id);
      const runs = t.path !== undefined && pathRuns(t.path, now);
      const passed = from !== undefined && !runs && t.carrier === undefined ? sweepTrail(core, from.p, trail, t.p, t.up ?? from.up) : [];
      return refresh(now, set, new Set([id]), passed.length > 0 ? { char: t.char, token: id, eyes: passed } : undefined);
    },
    verdict(viewer, key) {
      if (!enabled || viewer.role === 'gm' || ownsKey(viewer, key)) return 'live';
      if (core === null) return 'none';
      let ghost = false;
      for (const c of viewerFogs(viewer)) {
        if (c.live.has(key)) return 'live';
        ghost ||= c.ghosts.has(key);
      }
      return ghost ? 'ghost' : 'none';
    },
    seesEnd(viewer, key) {
      if (!enabled || viewer.role === 'gm' || ownsKey(viewer, key)) return true;
      if (core === null) return false;
      const now = o.clock();
      const id = key.slice(2);
      const runs = key.startsWith('t:') ? pathRuns(w.token(id)?.path, now) : motionRuns(objectNow(id)?.motion, now);
      if (!runs) return true;
      const t = target(reader(), key, Number.MAX_SAFE_INTEGER);
      return t.holder !== undefined || viewerFogs(viewer).some((c) => eyesOf(c).some((e) => seesTarget(e, t)));
    },
    ghost(viewer, key) {
      let best: Seen | null = null;
      for (const c of viewerFogs(viewer)) {
        const g = c.ghosts.get(key);
        if (g !== undefined && (best === null || g.at > best.at)) best = g;
      }
      return best === null ? null : { at: best.at, view: best.view };
    },
    traces(viewer, char) {
      if (!enabled || core === null) return [];
      const list = of(viewer, char);
      const last = new Map<string, Seen>();
      for (const c of list) {
        for (const [key, g] of c.ghosts) {
          if (g.card === undefined || list.some((x) => x.live.has(key)) || ownsKey(viewer, key)) continue;
          // a figurine of theirs taken off the scene: they know where it is not
          if (g.card !== 'thing' && list.some((x) => x.id === (g.view as TokenView).char)) continue;
          if (g.at > (last.get(key)?.at ?? -Infinity)) last.set(key, g);
        }
      }
      return [...last].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([key, { view, card }]): FogGhost[] => {
        if (!('p' in view)) return [];
        const at = { key, p: view.p, ry: view.ry };
        if (card !== 'thing') return [{ ...at, ...((view as TokenView).up === undefined ? {} : { up: (view as TokenView).up }), figure: card! }];
        const { body, s } = view as ObjectPublic;
        // an effect on the ground leaves nothing to remember it by, and the scene draws its own pieces
        return body.kind === 'shape' ? [{ ...at, thing: { body, s } }] : [];
      });
    },
    met(viewer, token) {
      if (!enabled || viewer.role === 'gm' || ownsKey(viewer, `t:${token}`)) return true;
      return viewerFogs(viewer).some((c) => c.met.has(token));
    },
    known(viewer, token) {
      if (!enabled || core === null || viewer.role === 'gm') return null;
      const key = `t:${token}`;
      let best: Seen | null = null;
      for (const c of viewerFogs(viewer)) {
        const s = c.met.has(token) ? c.lastSeen.get(key) ?? c.ghosts.get(key) : undefined;
        if (s?.card !== undefined && s.card !== 'thing' && s.at > (best?.at ?? -Infinity)) best = s;
      }
      return best === null ? null : (best.card as KnownFigure);
    },
    seesPoint(viewer, p) {
      if (!enabled || viewer.role === 'gm') return true;
      if (core === null) return false;
      return viewerFogs(viewer).some((c) => eyesOf(c).some((e) => seesSpot(e, p)));
    },
    cells(viewer) {
      if (!enabled || viewer.role === 'gm') return null;
      const list = viewerFogs(viewer);
      let visible: Uint32Array = new Uint32Array(0);
      const explored = bitsFor(count);
      let rev = 0;
      for (const c of list) {
        rev += c.rev;
        visible = visible.length === 0 ? c.visible : Uint32Array.from(new Set([...visible, ...c.visible])).sort();
        if (c.explored !== null && c.explored.length === explored.length) for (let i = 0; i < explored.length; i++) explored[i] |= c.explored[i];
      }
      const partsOf = (ids: Iterable<number>) => {
        const set = new Set<number>();
        for (const i of ids) if (cellPart[i] > 0) set.add(cellPart[i]);
        return [...set].sort((a, b) => a - b).map((k) => partIds[k - 1]).filter((x) => x !== undefined);
      };
      return { cellsId, rev, visible, explored, parts: { explored: partsOf(idsOf(explored)), visible: partsOf(visible) } };
    },
    shape: () => (!enabled || core === null ? null : cellsId === '' ? (broken ? 'failed' : 'wait') : shape ?? 'failed'),
    sidesVer(viewer, char) {
      if (!enabled) return '';
      return [cellsId, ...of(viewer, char).map((c) => `${c.id}:${c.ver}:${c.rev}:${c.answered}`)].join('|');
    },
    sides(viewer, char) {
      if (!enabled || core === null || cellsId === '' || shape === null) return null;
      const list = of(viewer, char).filter((c) => c.keep);
      if (list.some((c) => c.answered !== cellsId)) return list.some((c) => c.answered !== cellsId && c.fails >= COUNT_TRIES) ? 'failed' : null;
      const start = performance.now();
      const seen = bitsFor(count), known = bitsFor(count);
      for (const c of list) {
        for (const i of c.visible) setBit(seen, i);
        if (c.explored !== null && c.explored.length === known.length) for (let i = 0; i < known.length; i++) known[i] |= c.explored[i];
      }
      const cellsKnown = idsOf(known);
      const partsKnown = new Set<number>(bareParts);
      for (const i of cellsKnown) if (cellPart[i] > 0) partsKnown.add(cellPart[i]);
      const out: FogSides = {
        cellsId, explored: onceEach(cellsKnown.map((i) => sideOf[i])), visible: onceEach(idsOf(seen).map((i) => sideOf[i])),
        parts: [...partsKnown].sort((a, b) => a - b).flatMap((k) => partIds[k - 1] ?? []),
      };
      st.sidesMs = performance.now() - start;
      st.sidesMaxMs = Math.max(st.sidesMaxMs, st.sidesMs);
      return out;
    },
    explored(viewer) {
      if (!enabled || viewer.role === 'gm') return null;
      if (core === null || cellsId === '' || ground === null) return { rev: '', ground: null, explored: () => null };
      const list = viewerFogs(viewer).filter((c) => c.explored !== null && c.explored.length === Math.ceil(count / 8));
      const rev = [cellsId, ...list.map((c) => `${c.id}:${c.rev}`)].join('|');
      let all: Uint8Array | null | undefined;
      return {
        rev, ground,
        explored() {
          if (all !== undefined) return all;
          const sum = bitsFor(count);
          for (const c of list) for (let i = 0; i < sum.length; i++) sum[i] |= c.explored![i];
          return (all = sum.some((b) => b !== 0) ? sum : null);
        },
      };
    },
    onCells(fn) {
      cellsListeners.add(fn);
      return () => void cellsListeners.delete(fn);
    },
    onChange(fn) {
      changeListeners.add(fn);
      return () => void changeListeners.delete(fn);
    },
    status,
    onStatus(fn) {
      statusListeners.add(fn);
      return () => void statusListeners.delete(fn);
    },
    putBack(at, memory = null) {
      if (enabled && loading === null) return bring(at, memory, o.clock());
      const my = gen;
      if (enabled) {
        // the memory is being read: this one takes its place after that
        void switching.then(() => {
          if (my !== gen) return this.putBack(at, memory);
          bring(at, memory, o.clock());
          emitChange(refresh(o.clock(), new Set(allKeys()), new Set([...w.tokens()].map((t) => t.id))));
        });
        return;
      }
      if (memory === null) return;
      left = () => memory;
      switching = switching.then(async () => {
        store.schedule(() => memory);
        await store.flush();
        if (!enabled && my === gen && !store.unsaved()) left = null;
      });
    },
    async memory() {
      await switching;
      if (enabled || left !== null) {
        const bytes = encodeFog(enabled ? await memoryFile() : left!());
        return bytes.length > FOG_FILE_BYTES ? null : bytes;
      }
      const r = await readCapped(o.file, FOG_FILE_BYTES);
      if (r.state === 'missing') return encodeFog({ cellsId: '', chars: [] });
      if (r.state !== 'ok') return null;
      try {
        const bytes = new Uint8Array(r.bytes);
        decodeFog(bytes);
        return bytes;
      } catch {
        return null;
      }
    },
    reset(char) {
      if (!enabled || loading !== null) return;
      const list = char === null ? [...chars.values()] : [chars.get(char)].filter((c): c is CharFog => c !== undefined);
      // what the file held goes with the next table that is built
      if (file !== null) file = { ...file, chars: char === null ? [] : file.chars.filter((c) => c.id !== char) };
      // what each knew: told as changed, whatever it is after the reset
      const knew = new Set<string>();
      knownBy(list, knew);
      for (const c of list) {
        c.explored = count > 0 ? bitsFor(count) : null;
        c.fileKeys = null;
        c.visible = new Uint32Array(0);
        c.ghosts.clear();
        c.lastSeen.clear();
        c.met.clear();
        c.live.clear();
        // the request asked before and the eyes waiting to be asked belong to the forgotten memory
        c.resetSeq = c.seq;
        c.pending = null;
        c.rev++;
        c.ver++;
      }
      const kept = dropKept(char === null ? null : [char]);
      link?.post({ t: 'reset', chars: char === null ? null : [char, ...kept] });
      // judged again at once: what it sees now is live (and met) again before anything else happens
      const out = refresh(o.clock(), new Set(), new Set(), undefined, new Set(list.map((c) => c.id)));
      tellKnown(knew, out);
    },
    async anew() {
      await switching;
      if (enabled) {
        this.reset(null);
        // the file may remember those who have no figurine here now
        if (chars.size > 0) store.schedule(memoryFileSync);
        else store.forget();
      } else {
        left = null;
        store.forget();
      }
      await store.flush();
      if (store.unsaved()) throw new Error('память тумана войны не записывается');
    },
    arm(who, key) {
      const sight = core;
      if (!enabled || sight === null) return true;
      const r = reader(), now = o.clock();
      const feet = tokenFeet(r, who, now);
      const own = feet === null ? null : sight.stand(feet.o, { up: feet.up });
      objCache = null;
      const to = target(r, key, now);
      // from inside a solid, or to what the scene has no box of, nothing can be told
      if (own === null || own.eye === null || to.points.length === 0) return true;
      return [own.eye, ...own.points].some((p) => sight.sees(p, to.points, to.ignore));
    },
    walked: (from, trail, to, up) => (!enabled || core === null ? true : walked(core, from, trail, to, up)),
    keep(char) {
      const c = chars.get(char);
      if (!enabled || loading !== null || core === null || link === null || c === undefined || !c.keep) return null;
      const kept: FogKept = {
        char, as: `kept:${++keptSeq}`, live: new Set(c.live), lastSeen: new Map(c.lastSeen), ghosts: new Map(c.ghosts), met: new Set(c.met),
        passed: [...(c.pending?.passed ?? []), ...(c.pending?.eyes ?? [])],
      };
      kepts.set(kept.as, kept);
      // after every request asked so far: what those find is known by right
      link.post({ t: 'copy', from: char, as: kept.as, tell: false });
      return kept;
    },
    back(kept) {
      const c = chars.get(kept.char);
      if (!enabled || link === null || c === undefined || !kepts.has(kept.as)) return false;
      const knew = new Set<string>();
      knownBy([c], knew);
      c.live = new Set(kept.live);
      c.lastSeen = new Map(kept.lastSeen);
      c.ghosts = new Map(kept.ghosts);
      c.met = new Set(kept.met);
      knownBy([c], knew);
      c.visible = new Uint32Array(0);
      c.resetSeq = c.seq;
      c.pending = null;
      c.ver++;
      // the mirror follows with the answer, before the first cells of the eyes asked below
      link.post({ t: 'copy', from: kept.as, as: kept.char, tell: true });
      this.drop(kept);
      if (kept.passed.length > 0) askCells(c, [...kept.passed]);
      // things that went meanwhile
      goneSoon = true;
      const out = refresh(o.clock(), new Set(), new Set(), undefined, new Set([c.id]));
      tellKnown(knew, out);
      return true;
    },
    drop(kept) {
      if (kepts.delete(kept.as)) link?.post({ t: 'reset', chars: [kept.as] });
    },
    watch(char, on) {
      const was = chars.get(char)?.keep === true;
      const n = Math.max(0, (watched.get(char) ?? 0) + (on ? 1 : -1));
      if (n === 0) watched.delete(char);
      else watched.set(char, n);
      // a character the fog keeps anyway: looking through its eyes moves none (a drag in progress stays a drag)
      const moved = was ? new Set<Id>() : new Set([...w.tokensOf(char)].map((t) => t.id));
      if (enabled && loading === null) emitChange(refresh(o.clock(), new Set(), moved));
    },
    eyes(char) {
      const c = chars.get(char);
      if (!enabled || c === undefined) return null;
      const out: FogEyes = {
        char, cellsId, rev: c.rev, visible: encodeIds(c.visible), explored: c.explored ?? new Uint8Array(0), live: [...c.live].sort(),
        ghosts: [...c.ghosts].map(([key, g]) => ({ key, at: g.at })), met: [...c.met].sort(),
        eyes: [...c.eyes].map(([token, s]) => ({ token, eye: s.eye })),
      };
      return out;
    },
    eyesVer: (char) => (enabled ? chars.get(char)?.ver ?? -1 : -1),
    dir: () => ({ cellsId, count, centres }),
    stats: () => ({
      ...st, fileBytes: store.lastBytes(), saveMs: store.lastMs(),
      remembered: [...chars.values()].reduce((n, c) => n + c.lastSeen.size + c.ghosts.size + c.met.size, 0),
    }),
    settled() {
      const busy = () => loading !== null || building || [...chars.values()].some((c) => c.inFlight);
      if (!busy()) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const check = () => (busy() ? waits.push(check) : resolve());
        waits.push(check);
        // a load finishing wakes through its own path
        void loading?.then(() => setImmediate(wake));
      });
    },
    async flush() {
      // the memory may be on its way: read at the start, or put back while the fog is off
      await switching;
      await store.flush();
    },
    stuck: () => store.stuck(),
    flushSync() {
      if (left === null && enabled && chars.size > 0) store.schedule(memoryFileSync);
      store.flushSync(left ?? memoryFileSync);
    },
    async close() {
      if (enabled) await stop();
      else await switching;
      await store.close();
    },
    async killCells() {
      await link?.kill();
    },
  };
}

