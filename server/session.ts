// The table's side of Socket.IO: who connects as whom, what each socket may send and how fast, and the one path
// every request takes: read, check, change the world, fan out, wait for the file when the request is
// durable, acknowledge. Also /upload and /media, the roster, the tunnel link, problems and notices for the GM.

import { mkdir, readdir, rm } from 'node:fs/promises';
import type http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import type { SchemaHooks } from '../shared/hooks.ts';
import { nameKey, newId } from '../shared/ids.ts';
import { isPlainObject } from '../shared/checkers.ts';
import type { Lang } from '../shared/i18n.ts';
import type { Issue } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import { motionRuns } from '../shared/objects/motion.ts';
import type { AssetMeta, Id, Token, Vec3 } from '../shared/model.ts';
import type { Switches } from '../shared/permissions.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Ack, ClientEvents, FileProblem, Notice, PlayersLink, Requests, RollVis, RosterEntry, ServerEvents, Snapshot } from '../shared/protocol.ts';
import { runtimeWrite } from '../shared/epoch.ts';
import { createReaders, readHandshake } from '../shared/validate.ts';
import { NO_PRINT, openNameBinds, printOf } from './name-binds.ts';
import type { Print } from './name-binds.ts';
import { addressOf, createBucket, createConnectRate, MAKES } from './rate.ts';
import { openSound } from './sound.ts';
import { createAnswers } from './answers.ts';
import { createNameDoor } from './name-door.ts';
import type { Want } from './name-door.ts';
import { maskPoints } from '../shared/mask.ts';
import { cellsOf } from '../shared/map-cells.ts';
import { mayMoveToken } from '../shared/permissions.ts';
import { knowsChar, owns, tokenHidden } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { openAssets } from './assets.ts';
import type { Assets } from './assets.ts';
import { createLiveCasts } from './casts.ts';
import { capFrames, frameSelfCheck } from './frames.ts';
import { point } from './chronicle.ts';
import type { ChronicleBody, ChronicleCarry } from './chronicle.ts';
import { openPlaySessions } from './play-session.ts';
import type { PlaySessions } from './play-session.ts';
import { captureWorld, castLine, changeLines, maskLines, snapshotLine, thingsLines, tokenName } from './chronicle-diff.ts';
import { createFanout, moveFor } from './fanout.ts';
import { openFog } from './fog.ts';
import type { Fog, FogTouched } from './fog.ts';
import { createFogTell } from './fog-tell.ts';
import { createCrossings } from './fog-crossed.ts';
import type { Fanout } from './fanout.ts';
import { createJournal, pictureFor } from './journal.ts';
import { openLayouts } from './layouts.ts';
import type { Layouts } from './layouts.ts';
import { openLibrary } from './library.ts';
import { constructThing, dropPendingZones, makeThing, objectSet, takeFromStash } from './object-ops.ts';
import type { ConstructCheck } from './object-ops.ts';
import { catalogOf, CONSTRUCT_ABILITY, CONSTRUCT_LIST, d20Face, makeOf } from '../shared/objects/traits/jjk/construct.ts';
import { modifier } from '../shared/sheet-calc.ts';
import {
  abilityRemark, abilityBlock, abilityDelete, abilityNew, abilitySave, abilityStatus, campaignPatch, castResolve, charClaim, charCreate, charDelete, charPatch, charRelease,
  emptyTouched, initiativeRolled, renameOwner, tokenAdd, tokenMove, tokenPatch, tokenRemove, turnSet,
} from './ops.ts';
import type { OpEnv, OpResult, Touched } from './ops.ts';
import { openPlayerKeys, passOf, PLAYERS_FILE, ROSTER_UNSETTLED } from './player-keys.ts';
import type { Pass } from './player-keys.ts';
import { fitWorld } from './map-fit.ts';
import type { FloorShift } from './map-fit.ts';
import { settled } from './settle.ts';
import { maskSet } from './mask-ops.ts';
import { openSketch } from './sketch.ts';
import type { SketchPoint } from '../shared/sketch.ts';
import { openWalls } from './walls.ts';
import type { WallMap } from './walls.ts';
import { openRelay } from './relay.ts';
import { createRolls, REAL_TIMERS } from './rolls.ts';
import { openSight } from './sight.ts';
import type { SightStore } from './sight.ts';
import type { RollListener, Timers } from './rolls.ts';
import { openBackups } from './store/backups.ts';
import { takeLock } from './store/lock.ts';
import type { StoreEnv } from './store/collection.ts';
import { openWorld } from './world.ts';
import type { World } from './world.ts';

export type RateClass = 'move' | 'drop' | 'path' | 'edit' | 'cast' | 'list' | 'rename' | 'ticket' | 'time' | 'roll' | 'say';

export interface SocketData {
  actor: Actor;
  /** The digest of the personal key this page joined with (server/player-keys.ts); never the key itself. */
  pass?: Pass;
  /** The digest of the browser's secret, by which a typed name knows it (server/name-binds.ts). */
  print?: Print;
  /** The key of the name whose binds hold this browser already. */
  bound?: string;
  /** The name this page waits for the GM under (server/name-door.ts). */
  want?: Want;
  /** A page older than PROTOCOL_REFUSAL: it gets its snapshot, which turns it stale, and every packet it sends is refused. */
  outdated?: boolean;
  since: number;
  /** Server clock when the last packet of any kind (a pong included) came in. */
  heard: number;
  buckets: Record<RateClass | 'any', { tokens: number; at: number }>;
  /** Times of dropped packets within the last 10 s. */
  drops: number[];
  /** Ends of drags over the bucket, oldest first, one per figurine: let through one by one. */
  held?: Map<string, { go(): void; ack: ((r: unknown) => void) | null }>;
  holding?: ReturnType<typeof setTimeout>;
  lastMark: number;
  /** 'c:<id>' | 't:<id>' | 'a:<id>' | 'o:<id>' → '<level>:<rev>'. */
  seen: Map<string, string>;
}

export type TableIo = Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>;
export type TableSocket = Socket<ClientEvents, ServerEvents, Record<string, never>, SocketData>;

export interface TableServer {
  /** The authenticated GM control API, also used by command-line hosts. */
  readonly playSession: PlaySessions;
  readonly io: TableIo;
  http(req: IncomingMessage, res: ServerResponse, path: string): boolean;
  setLink(link: PlayersLink): void;
  /** The language the GM set for the pages of new players. */
  lang(): Lang;
  /** Whether a player's key or its digest (`passHex`) admits to the table; anybody while no personal links are given. */
  admits(by: { key?: unknown; passHex?: unknown }): boolean;
  /** The pictures and models of the campaign, and their removal (server/storage.ts). */
  readonly assets: Pick<Assets, 'list' | 'drop' | 'ingest'>;
  /** Earlier arrangements of the scene on the table. */
  readonly layouts: Layouts;
  /** The 2D map on the table was read anew: its walls and its size, for what the players see. */
  mapRead(m: WallMap): void;
  /** The 2D map on the table was saved: every page asks for it at once. */
  sceneSaved(): void;
  /** `sceneProblems` answers something else now: the GM's pages get the list anew. */
  problemsChanged(): void;
  /** Russian lines for the console: counts, each problem with file and first issue, reveals still shown. */
  report(): string[];
  /** Stops accepting and writes everything, in at most about 3 s. */
  close(): Promise<void>;
  /** The 2D map is `kx` times wider and `kz` times higher now: what stands on it keeps its spot of the picture. */
  fitMap(kx: number, kz: number, floors?: FloorShift | null): Promise<void>;
  /** Whether a figurine or a thing stands on a floor over the 2D map. */
  floorTaken(id: string): boolean;
  /** Runs the change of the map's size: until it is over nobody looks round on a map half changed. */
  resizing<T>(run: () => Promise<T>): Promise<T>;
  /** Writes what is waiting, synchronously, and keeps serving: after an error nobody caught. */
  flushSync(): void;
  /** Writes what is waiting, synchronously, for a process that is exiting. */
  closeSync(): void;
  /** Every roll the moment the server draws it, with its visibility (for the chronicle). Returns the removal. */
  onRoll(fn: RollListener): () => void;
  /** Every roll the moment it is shown to its audience. Returns the removal. */
  onRollShown(fn: RollListener): () => void;
  /** The sight geometry of the scene and the occluders of the objects' states; no geometry until a file or a GM page brings one. */
  readonly sight: SightStore;
  /** Every character's sight while the campaign setting `fog` is on (server/fog.ts). */
  readonly fog: Fog;
}

/** Tests only. */
export interface TableServerProbe {
  /** Called before a request is read; what it throws is taken as a failure of the handler. */
  op?(event: keyof Requests): void;
  /** Called whenever the chronicle reads lines off a request; what it throws is taken as a failure of the chronicle. */
  chronicle?(): void;
  /** Awaited before a durable request waits for its files: a slow disk. */
  disk?(): Promise<void>;
  /** Awaited among the files' last writes of `close`: a slow disk at the end. */
  closing?(): Promise<void>;
  /** How long `close` waits for the last writes; CLOSE_MS when absent. */
  closeMs?: number;
}

export const RATES: Record<RateClass | 'any', { perSec: number; burst: number }> = {
  any: { perSec: 60, burst: 120 },
  move: { perSec: 25, burst: 25 },
  /** Ends of drags: each may move the eyes of a player on a map with walls. One over the bucket waits (`hold`). */
  drop: { perSec: 5, burst: 10 },
  /** A move along a path: one reliable message of up to LIMITS.pathPoints points to every screen that holds the figurine. */
  path: { perSec: 2, burst: 4 },
  edit: { perSec: 15, burst: 30 },
  cast: { perSec: 2, burst: 4 },
  /** A list of the library, each read of which costs the whole folder: as often as casts, beside them. */
  list: { perSec: 2, burst: 4 },
  /** Another name is another viewer, with lines of the pencil of his own. */
  rename: { perSec: 0.5, burst: 20 },
  ticket: { perSec: 1, burst: 5 },
  time: { perSec: 5, burst: 10 },
  roll: { perSec: 3, burst: 6 },
  say: { perSec: 1, burst: 5 },
};

type Role = Actor['role'];
const GM: readonly Role[] = ['gm'];
const TABLE: readonly Role[] = ['gm', 'player'];

/** Complete by type: a request without a line fails tsc. */
export const REQUEST_SPEC: { [E in keyof Requests]: { roles: ReadonlyArray<Role>; rate: RateClass; durable: boolean } } = {
  'session:control': { roles: GM, rate: 'edit', durable: true },
  'rename': { roles: ['player', 'spectator'], rate: 'rename', durable: true },
  'players:set': { roles: GM, rate: 'edit', durable: true },
  'player:admit': { roles: GM, rate: 'edit', durable: false },
  'char:create': { roles: TABLE, rate: 'edit', durable: true },
  'char:patch': { roles: TABLE, rate: 'edit', durable: true },
  'char:claim': { roles: TABLE, rate: 'edit', durable: true },
  'char:release': { roles: TABLE, rate: 'edit', durable: true },
  'char:delete': { roles: GM, rate: 'edit', durable: true },
  'token:add': { roles: TABLE, rate: 'edit', durable: true },
  'token:move': { roles: TABLE, rate: 'move', durable: false },
  'token:patch': { roles: TABLE, rate: 'edit', durable: true },
  'token:remove': { roles: TABLE, rate: 'edit', durable: true },
  'ability:new': { roles: GM, rate: 'edit', durable: true },
  'ability:save': { roles: GM, rate: 'edit', durable: true },
  'ability:block': { roles: GM, rate: 'edit', durable: true },
  'ability:delete': { roles: GM, rate: 'edit', durable: true },
  'ability:status': { roles: GM, rate: 'edit', durable: true },
  'ability:remark': { roles: GM, rate: 'edit', durable: true },
  'asset:ticket': { roles: TABLE, rate: 'ticket', durable: false },
  'asset:list': { roles: GM, rate: 'edit', durable: false },
  'cast': { roles: TABLE, rate: 'cast', durable: false },
  'cast:stop': { roles: GM, rate: 'edit', durable: false },
  'campaign:patch': { roles: GM, rate: 'edit', durable: true },
  'file:resolve': { roles: GM, rate: 'edit', durable: true },
  'turn:set': { roles: GM, rate: 'edit', durable: true },
  // a player handles the things «Созидание» made for his characters (server/object-ops.ts `playerRefusal`)
  'object:set': { roles: TABLE, rate: 'edit', durable: true },
  'object:lib': { roles: GM, rate: 'edit', durable: false },
  'construct': { roles: TABLE, rate: 'cast', durable: true },
  'construct:list': { roles: TABLE, rate: 'list', durable: false },
  'stash:take': { roles: TABLE, rate: 'cast', durable: true },
  'make': { roles: TABLE, rate: 'cast', durable: true },
  'roll': { roles: TABLE, rate: 'roll', durable: false },
  'roll:landed': { roles: TABLE, rate: 'edit', durable: false },
  'chronicle:places': { roles: GM, rate: 'edit', durable: false },
  'say': { roles: TABLE, rate: 'say', durable: false },
  'journal:service': { roles: GM, rate: 'edit', durable: false },
  'picture:show': { roles: GM, rate: 'edit', durable: false },
  'picture:hide': { roles: GM, rate: 'edit', durable: false },
  'sound:play': { roles: GM, rate: 'edit', durable: false },
  'sound:set': { roles: GM, rate: 'edit', durable: false },
  'sound:stop': { roles: GM, rate: 'edit', durable: false },
  'sight:check': { roles: GM, rate: 'edit', durable: false },
  'sight:put': { roles: GM, rate: 'edit', durable: false },
  'sight:get': { roles: GM, rate: 'edit', durable: false },
  'sight:drop': { roles: GM, rate: 'edit', durable: false },
  'sight:frames': { roles: GM, rate: 'edit', durable: false },
  'fog:eyes': { roles: GM, rate: 'edit', durable: false },
  'fog:dir': { roles: GM, rate: 'edit', durable: false },
  'fog:reset': { roles: GM, rate: 'edit', durable: false },
  'fog:crossed': { roles: GM, rate: 'edit', durable: false },
  'mask:set': { roles: GM, rate: 'edit', durable: true },
  'door:set': { roles: TABLE, rate: 'edit', durable: false },
  'walls:forget': { roles: GM, rate: 'edit', durable: false },
  'walls:as': { roles: GM, rate: 'edit', durable: false },
  'stairs:go': { roles: TABLE, rate: 'edit', durable: false },
  'floor:show': { roles: GM, rate: 'edit', durable: false },
  'walls:parts': { roles: TABLE, rate: 'edit', durable: false },
  'sketch:draw': { roles: TABLE, rate: 'edit', durable: false },
  'sketch:erase': { roles: TABLE, rate: 'edit', durable: false },
  'sketch:clear': { roles: TABLE, rate: 'edit', durable: false },
};

/**
 * Requests whose changes the chronicle does not read off the world before and after. A move writes its own line when the
 * drag ends; the rest change nothing of the table, or change it from disk.
 */
const UNCOMPARED: ReadonlySet<keyof Requests> = new Set<keyof Requests>([
  'session:control', 'players:set', 'player:admit',
  // «Созидание», a take from a stash and a make read the library before they change the world, and read their lines off themselves
  'token:move', 'asset:ticket', 'asset:list', 'object:lib', 'construct', 'construct:list', 'stash:take', 'make', 'file:resolve', 'chronicle:places', 'say', 'journal:service', 'picture:show', 'picture:hide',
  'sound:play', 'sound:set', 'sound:stop',
  'sight:check', 'sight:put', 'sight:get', 'sight:drop', 'sight:frames', 'fog:eyes', 'fog:dir', 'fog:reset', 'fog:crossed',
  // the fog drawn by hand writes its own line, the op as the screens got it
  'mask:set',
  'door:set', 'walls:forget', 'walls:as', 'floor:show', 'stairs:go', 'walls:parts', 'sketch:draw', 'sketch:erase', 'sketch:clear',
]);

/** A move shorter than this, a turn on the spot, is no line of the chronicle. */
const MOVE_MIN_M = 0.01;
/** A message to a page shorter than this goes as it is. */
const SQUEEZE_BYTES = 2048;
const far = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) >= MOVE_MIN_M;

/** The scene relay's events: `mark` keeps its own interval, the GM's events count against the 'any' bucket only. */
const LEGACY: Record<string, { roles: ReadonlyArray<Role>; rate: RateClass | null }> = {
  time: { roles: ['gm', 'player', 'spectator'], rate: 'time' },
  mark: { roles: TABLE, rate: null },
  reveal: { roles: GM, rate: null },
  hide: { roles: GM, rate: null },
  hideAll: { roles: GM, rate: null },
  anim: { roles: GM, rate: null },
  look: { roles: GM, rate: null },
  settings: { roles: GM, rate: null },
  prop: { roles: GM, rate: null },
  propKeys: { roles: GM, rate: null },
};

/** A page of an older build that keeps sending what nobody listens to any more is cut off, and reloads. */
const MAX_DROPS = 300;
const DROP_WINDOW_MS = 10_000;
/** Between two held ends of drags of one page, and how many figurines may wait so (`hold`). */
const DROP_GAP_MS = 200;
const HELD_MOST = 32;
/** The first protocol whose pages read the handshake's refusal 'protocol' and turn stale on it. */
const PROTOCOL_REFUSAL = 8;
const CLOSE_MS = 3_000;
/** Spots kept of a drag round the walls: the eye looks from each when it ends. */
const TRAIL = 10;
/** The same under the fog of war of a 3D scene, where the way shows what the character passed. */
const FOG_TRAIL = 48;

const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

function sizeOf(data: unknown): number {
  if (typeof data === 'string') return Buffer.byteLength(data);
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return data.byteLength;
  return 0;
}

/**
 * A GM page on another site of this computer would carry the GM's cookie: its Origin gives it away. The page's origin is
 * this server's Host, or the public site in front of it (`--public-url`): a proxy may pass its own Host, not the site's.
 */
export function gmOriginOk(origin: string, host: string | undefined, site?: string): boolean {
  try {
    const from = new URL(origin);
    return from.host === host || (site !== undefined && from.origin === site);
  } catch {
    return false;
  }
}

/**
 * A page of another site, open in a browser that reaches this server, would join the table as a player. `forwarded`: the
 * proxy's `X-Forwarded-Host`, which no page can set; `sites`: the public site and the tunnel.
 */
export function playerOriginOk(origin: string, host: string | undefined, forwarded: string | undefined, sites: ReadonlyArray<string | null | undefined>): boolean {
  return [host, ...(forwarded ?? '').split(',').map((h) => h.trim())].some((h) => h !== undefined && h !== '' && gmOriginOk(origin, h))
    || sites.some((s) => {
      try {
        return typeof s === 'string' && new URL(s).origin === new URL(origin).origin;
      } catch {
        return false;
      }
    });
}

/** Known members only: a hand-edited asset index may carry keys nobody is to receive. */
function metaOf(m: AssetMeta): AssetMeta {
  const out: AssetMeta = { id: m.id, kind: m.kind, bytes: m.bytes, name: m.name, by: m.by, at: m.at };
  if (m.w !== undefined) out.w = m.w;
  if (m.h !== undefined) out.h = m.h;
  if (m.tris !== undefined) out.tris = m.tris;
  return out;
}

function badInput(issues: Issue[]): Ack<never> {
  const list = issues.slice(0, LIMITS.issuesPerFile);
  return list.length > 0 ? { ok: false, code: 'bad-input', msg: list[0].msg, issues: list } : { ok: false, code: 'bad-input' };
}

function refusal<T>(r: Extract<OpResult<T>, { ok: false }>): Ack<never> {
  const out: Ack<never> = { ok: false, code: r.code };
  if (r.msg !== undefined) out.msg = r.msg;
  if (r.issues !== undefined) out.issues = r.issues;
  if (r.current !== undefined) out.current = r.current;
  return out;
}

async function emptyFolder(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(dir)) await rm(path.join(dir, name), { recursive: true, force: true });
}

/** Attaches Socket.IO, /upload and /media to an existing HTTP server. Used by server.mjs and by the tests. */
export async function createTableServer(o: {
  server: http.Server;
  scene: string;
  campaignDir: string;
  stateDir: string;
  hooks: SchemaHooks;
  isGmCookie(cookieHeader: string | undefined): boolean;
  /** The table stands behind the Cloudflare tunnel it opened: CF-Connecting-IP names the visitor (rate.ts). */
  cloudflare?: boolean;
  clock?(): number;
  pollMs?: number;
  log(line: string): void;
  probe?: TableServerProbe;
  /** The deadline of a roll; tests fire it by hand. */
  timers?: Timers;
  /** The chronicle in campaign/chronicle/; false: none. Sizes for the tests of rotation. */
  chronicle?: false | { maxFileBytes?: number; maxFiles?: number };
  /**
   * The build id of the GM page served now (tools/build-id.mjs): only a page of this build may change the sight
   * geometry. Left out (tests), every GM page may.
   */
  sightBuild?: () => Promise<string | null>;
  /** Milliseconds between two looks at the served build besides the GM page's requests (production: a rebuild while running). */
  sightBuildEvery?: number;
  /** Tests only: stands in for the start-up check of the per-connection frame caps (server/frames.ts). */
  frameCheck?: () => Promise<string | null>;
  /** Tests only: the fog's cells on this thread (false) instead of a worker; its ticker's and its file's pauses. */
  fogThread?: boolean;
  fogTickMs?: number;
  fogSaveMs?: number;
  /** The scene's name (scenes/<id>/meta.json) for the session line of the chronicle. */
  sceneTitle?: string;
  /**
   * What pages draw the scene (server.mjs: '2d' with a map.json, else '3d'). The 3D pages draw no fog drawn by hand, so on
   * a '3d' scene one that closes something is a warning among the GM's file problems. Absent: unknown, no warning.
   */
  sceneKind?: '2d' | '3d';
  /** The walls and the size of the 2D map on the table; `mapRead` tells of every later one. */
  map?: WallMap;
  /** The scene's own files the server holds outside the table (server/scene-data.ts), among the GM's file problems. */
  sceneProblems?: () => FileProblem[];
  /** The session the scene before was recording when the GM switched to this one: recording goes on at once. */
  carry?: ChronicleCarry;
  /** The port it will listen on, for the lock of the campaign folder (store/lock.ts). */
  port?: number;
  /** And the address, when it listens on one alone. */
  host?: string;
  /** The origin of the public site in front of the server (server.mjs publicOrigin): GM pages from it are this server's. */
  publicOrigin?: string;
}): Promise<TableServer> {
  // one server per campaign folder; the start that cannot take it throws before it touches a file
  const lock = await takeLock(o.campaignDir, { scene: o.scene, port: o.port, host: o.host });
  try {
    return await openTable(o, lock.release);
  } catch (e) {
    lock.release();
    throw e;
  }
}

async function openTable(o: Parameters<typeof createTableServer>[0], unlock: () => void): Promise<TableServer> {
  const clock = o.clock ?? Date.now;
  let worldEpoch = newId();
  let lane: Promise<unknown> = Promise.resolve();
  const queued = (fn: () => unknown | Promise<unknown>) => {
    const next = lane.then(fn);
    lane = next.catch((e: unknown) => o.log(`Сбой очереди стола: ${textOf(e)}`));
    return next;
  };
  const runtime = path.join(o.campaignDir, '.runtime');
  try {
    // what a run that ended in the middle of a write left behind
    await emptyFolder(path.join(runtime, 'tmp'));
    await emptyFolder(path.join(runtime, 'uploads'));
  } catch (e) {
    o.log(`Не удалось очистить ${path.relative(o.campaignDir, runtime) || runtime}: ${textOf(e)}`);
  }
  let revs = clock();
  const env: StoreEnv = {
    campaignDir: o.campaignDir,
    tmpDir: path.join(runtime, 'tmp'),
    backups: openBackups(path.join(o.campaignDir, 'backups'), clock),
    clock,
    nextRev: () => ++revs,
    log: o.log,
    pollMs: o.pollMs ?? 700,
  };
  const keys = await openPlayerKeys(env);
  const binds = await openNameBinds(env, (n) => notice(n));
  // the server-wide limit is the GM's; every connection reads at most the open cap until it is an authenticated GM;
  // without the transport hooks (server/frames.ts) everyone keeps the open cap
  const frameProblem = await (o.frameCheck ?? frameSelfCheck)();
  const io: TableIo = new Server(o.server, {
    serveClient: false, maxHttpBufferSize: frameProblem === null ? LIMITS.frameBytes.gm : LIMITS.frameBytes.whole, destroyUpgrade: false,
    // a long message (the snapshot, a layer of fog) goes squeezed; no dictionary is kept between messages, it would
    // hold memory for every link
    perMessageDeflate: { threshold: SQUEEZE_BYTES, serverNoContextTakeover: true, clientNoContextTakeover: true },
  });
  const frameCaps = capFrames(io as unknown as Server, o.log, frameProblem);
  const sockets = () => io.of('/').sockets.values();
  const notice = (n: Notice) => {
    io.to('gm').emit('notice', n);
  };

  let world: World | null = null;
  let fanout: Fanout | null = null;
  let worldProblems: () => FileProblem[] = () => [];
  const assetProblems = new Map<string, FileProblem>();
  let relayProblems: () => FileProblem[] = () => [];
  let mapProblems: () => FileProblem[] = () => [];
  const problems = () => [...worldProblems(), ...mapProblems(), ...relayProblems(), ...keys.problems(), ...assetProblems.values(), ...(o.sceneProblems?.() ?? [])].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const emitProblems = () => {
    io.to('gm').emit('problems', problems());
  };

  const fileProblem = (file: string, p: FileProblem | null) => {
    if (p) assetProblems.set(file, p);
    else assetProblems.delete(file);
    emitProblems();
  };
  const assets = await openAssets({
    campaignDir: o.campaignDir,
    hooks: o.hooks,
    env,
    onAdded: (m) => {
      io.to('gm').emit('asset:added', metaOf(m));
    },
    onNotice: notice,
    onProblem: fileProblem,
  });
  const sound = await openSound(env, (s) => io.emit('sound', s), notice);
  let play: PlaySessions | null = null;
  const journal = createJournal({ clock, sockets, log: o.log, knows: (a, id) => knowsChar(w, a, id) });
  /** A line of the session: to the chronicle, and to the journal, which takes the rounds and the GM's service lines of it. */
  const record = (body: ChronicleBody, by: Actor | null) => {
    play?.append(body, by);
    journal.line(body, by);
  };
  let chronicleFailed = false;
  /**
   * Runs what the chronicle reads off a request, which the journal reads too, so it runs without a chronicle as well; a
   * fault in it costs the lines and nothing else: the request answers as it would without them. Told to the console
   * once per run.
   */
  function safely<T>(fn: () => T, fallback: T): T {
    try {
      o.probe?.chronicle?.();
      return fn();
    } catch (e) {
      // without a chronicle only the journal lost its lines
      const who = play?.file() ? 'Летопись' : 'Журнал';
      if (!chronicleFailed) o.log(`${who}: сбой при чтении события, строки пропущены: ${e instanceof Error && e.stack ? e.stack : textOf(e)}`);
      chronicleFailed = true;
      return fallback;
    }
  }
  const placeOf = (p: Vec3) => play?.place(p);
  /**
   * Where a figurine stood when its drag began, and the screen that drags it: a drag sends many moves and only the final
   * one is written. `trail`: where the figurine has been on the way round the walls or under the fog of war, a spot each
   * metre or more.
   */
  const dragFrom = new Map<Id, { from: Vec3; by: TableSocket; trail: Vec3[] }>();
  /** The ways of the drags that have ended, till the eyes have followed them. */
  const went = new Map<Id, Vec3[]>();
  /** A move line, with the place where the figurine went when the places are known. */
  const moveLine = (t: Token, from: Vec3, to: Vec3, cause?: 'cast'): ChronicleBody => {
    const line: ChronicleBody = { kind: 'token:move', token: t.id, name: tokenName(t, (id) => world?.char(id)), from, to };
    const place = placeOf(to);
    if (place !== undefined) line.place = place;
    if (cause) line.cause = cause;
    return line;
  };
  /** Whether a wall of the map stops the actor's figurine on a way. */
  let stopped = (_a: Actor, ..._way: Vec3[]): boolean => false;
  /** Whether the actor knows of the floor a height is on. */
  let knowsFloor = (_a: Actor, _y: number): boolean => true;
  /** A spot a player asks for on a 2D map, at a height he may know of (server/walls.ts `settle`). */
  let settle = (_a: Actor, p: Vec3, _from?: Vec3): Vec3 => p;
  /** A figurine back where it was before the hand took it, on every screen. */
  let putBack = (_t: Token, _to: Vec3): void => {};
  /** One more spot of a drag round the walls; a long way keeps every other one. */
  const goOn = (trail: Vec3[], p: Vec3, max = TRAIL): void => {
    const last = trail[trail.length - 1];
    if (last !== undefined && Math.hypot(last[0] - p[0], last[2] - p[2]) < 1) return;
    trail.push(point(p));
    if (trail.length > max) trail.splice(0, trail.length, ...trail.filter((_, i) => i % 2 === 1));
  };
  /**
   * A drag that ends without its final move (a dropped page, a refused final move) ends where the figurine stands now:
   * the line is written for it, and the next move of the figurine starts from there, not from the old start. Only the
   * screen that drags ends its drag: another screen's refused move says nothing about it.
   */
  const endDrag = (id: Id, by: TableSocket) => {
    const drag = dragFrom.get(id);
    if (!drag || drag.by !== by) return;
    dragFrom.delete(id);
    const actor = by.data.actor;
    if (drag.trail.length > 0) went.set(id, drag.trail);
    const t = world?.token(id);
    // the hand let go behind a wall: the eyes follow with the next change of the figurine
    if (t && actor.role === 'player' && fogHides()) crossings.note(t, drag.from, drag.trail, actor);
    if (t && far(drag.from, point(t.p))) safely(() => record(moveLine(t, drag.from, point(t.p)), actor), undefined);
  };
  const library = openLibrary({ dir: path.join(o.campaignDir, 'library'), tmpDir: env.tmpDir, backups: env.backups, log: o.log });
  const { relay, settings } = await openRelay({
    stateFile: path.join(o.stateDir, `${o.scene}.json`),
    io,
    getSettings: () => world!.settings,
    applySettings: (patch) => {
      world!.setSettings({ ...world!.settings, ...patch });
      const t = { ...emptyTouched(), settings: true };
      // the night may be dark (`CampaignSettings.dark`)
      const judged = fog.update(t, clock());
      fanout!.sync(t);
      followFog(judged);
      pushEyes();
    },
    env,
    knows: (a, p) => knowsFloor(a, p[1]),
    settle: (a, p) => settle(a, p),
    chronicle: { append: record, place: (p) => play?.place(p) },
    dispatch: (fn) => { void queued(fn); },
  });
  relayProblems = () => relay.problems();
  relay.onProblems(emitProblems);
  const opened = await openWorld({
    campaignDir: o.campaignDir, scene: o.scene, hooks: o.hooks, settings, assets: (id) => assets.get(id), clock, pollMs: o.pollMs, log: o.log,
    ...(o.sceneKind !== undefined ? { sceneKind: o.sceneKind } : {}),
  });
  const w = opened.world;
  world = w;
  worldProblems = () => opened.problems();
  const sight = await openSight({
    file: path.join(o.campaignDir, 'sight', `${o.scene}.bin`), tmpDir: env.tmpDir, log: o.log, objects: () => w.objects(),
    build: o.sightBuild, buildEvery: o.sightBuildEvery,
  });
  const fan = createFanout(w, sockets);
  fanout = fan;
  const drawnFog = { rev: () => w.maskRev, closed: (x: number, z: number) => w.maskedOnce(x, z) };
  const walls = await openWalls({ scene: o.scene, env, world: w, fog: drawnFog, onNotice: notice });
  const sketch = await openSketch({
    scene: o.scene, env, onNotice: notice,
    fog: drawnFog,
    known: (a, floor) => walls.known(a, floor), floorOf: (y) => walls.floorOf(y),
  });
  mapProblems = () => [...walls.problems(), ...sketch.problems()];
  walls.onProblems(emitProblems);
  sketch.onProblems(emitProblems);
  const tellSketch = () => {
    for (const s of sockets()) {
      const change = sketch.changes(s.data.actor, s);
      if (change !== null) s.emit('sketch', change);
    }
  };
  walls.setMap(o.map ?? null);
  knowsFloor = (a, y) => walls.knows(a, y);
  if (o.map !== undefined) settle = (a, p, from) => walls.settle(a, p, from);
  walls.follow(new Set());
  walls.meet();
  /** The view past the walls each socket holds, as its text; absent before its snapshot. */
  const sentWalls = new WeakMap<TableSocket, string>();
  /** GM pages looking with the characters of one player («Глазами игрока»): his `nameKey`. */
  const wallsAs = new WeakMap<TableSocket, string>();
  const sentFloors = new WeakMap<TableSocket, string>();
  const tellWalls = () => {
    for (const s of sockets()) {
      if (!sentWalls.has(s)) continue;
      const floors = walls.floors(s.data.actor);
      const known = JSON.stringify(floors);
      if (known !== sentFloors.get(s)) {
        sentFloors.set(s, known);
        s.emit('floors', floors);
      }
      const view = walls.view(s.data.actor, wallsAs.get(s));
      const text = JSON.stringify(view);
      if (text === sentWalls.get(s)) continue;
      sentWalls.set(s, text);
      s.emit('walls', view);
    }
    // the page knows more of the map: more of the drawing too
    tellSketch();
  };
  stopped = (a, ...way) => walls.holds(a) && walls.stops(way);
  putBack = (t, to) => {
    const r = tokenMove(w, { role: 'gm' }, { id: t.id, p: to, final: true, ...(t.up ? { up: t.up } : {}) }, opEnv);
    if (!r.ok) return;
    const judged = fog.move(t.id, true, clock());
    fan.moved(r.data.token, true, null);
    followFog(judged);
    if (r.touched.objects !== undefined || r.touched.tokens.size > 0) deliver(r.touched);
  };
  const everything = (): Touched => ({ ...emptyTouched(), tokens: new Set([...w.tokens()].map((t) => t.id)), objects: new Set([...w.objects()].map((x) => x.id)) });
  /**
   * After anything that may have moved an eye: a page paints what it sees first, then gets or loses the figurines there.
   * `now`: what is seen changed already (a door, another map).
   */
  const followWalls = (now = false) => {
    const moved = walls.follow(new Set(dragFrom.keys()), went);
    went.clear();
    if (moved || now) {
      tellWalls();
      fan.sync(everything());
    }
    walls.meet();
  };
  const fog = openFog({
    world: w, sight, file: path.join(o.campaignDir, 'fog', `${o.scene}.bin`), tmpDir: env.tmpDir, log: o.log, notice, clock,
    thread: o.fogThread, tickMs: o.fogTickMs, saveMs: o.fogSaveMs, onProblem: (p) => fileProblem(`fog/${o.scene}.bin`, p),
  });
  // a flat map has its own sight, by its walls: the fog of war is a 3D scene's
  const fogHides = () => o.sceneKind !== '2d' && fog.on();
  /** Somebody of ordinary height at the spot would show: a low thing before the feet hides nothing. */
  const spotSeen = (a: Actor, p: Vec3) => fog.seesPoint(a, p) || fog.seesPoint(a, [p[0], p[1] + 1, p[2]]);
  w.setWalls({
    floorOf: (y) => walls.floorOf(y),
    active: () => walls.active() || fogHides(),
    unseen: (a, p, key) => walls.unseen(a, p)
      || (a.role !== 'gm' && fogHides() && (key === undefined ? !spotSeen(a, p) : fog.verdict(a, key) !== 'live' || !fog.seesEnd(a, key))),
    known: (a, id) => walls.lastSeen(a, id) ?? (fogHides() ? fog.known(a, id) : null),
  });
  /** After the fog judged anew: who sees a figurine or a thing now gets it, who lost it from sight loses it. */
  const followFog = (t: FogTouched) => {
    if (fogHides() && t.tokens.size + t.objects.size + t.chars.size > 0) fan.sync({ ...emptyTouched(), ...t });
  };
  /** GM sockets looking through a character's eyes («глазами»), with the version of what they were sent last. */
  const eyesOf = new Map<TableSocket, { char: Id; ver: number }>();
  const pushEyes = () => {
    for (const [s, e] of eyesOf) {
      const ver = fog.eyesVer(e.char);
      if (ver === e.ver) continue;
      e.ver = ver;
      const view = fog.eyes(e.char);
      if (view !== null) s.emit('fog:eyes', view);
    }
    fogTell.tell();
  };
  /** What the pages shade a 3D scene by. */
  const fogTell = createFogTell<TableSocket>({
    sockets, fog, hides: fogHides,
    eyes(s) {
      if (s.data.actor.role !== 'gm') return { viewer: s.data.actor };
      const looks = eyesOf.get(s);
      return looks === undefined ? null : { viewer: s.data.actor, char: looks.char };
    },
  });
  /** Where figurines enter the 3D scene, as the GM's page has it from the scene's code; null before the first one came. */
  let entry: Vec3 | null = null;
  /** Figurines led through a wall, till the GM answers. */
  const crossings = createCrossings({ fog, world: w, name: (id) => figureName(id), tell: (list) => io.to('gm').emit('fog:crossed', list) });
  /** Whether the fog was on and had its geometry: with either everybody may see otherwise. */
  let fogWas = '';
  fog.onStatus((st) => {
    if (!st.on) crossings.clear(null);
    io.to('gm').emit('fog:status', st);
    fogTell.tell();
    const is = `${st.on}|${st.geometry}`;
    if (is === fogWas) return;
    fogWas = is;
    if (o.sceneKind !== '2d') fan.sync(everything());
  });
  fog.onCells(pushEyes);
  // the ticker, a new geometry, a reset
  fog.onChange((t) => {
    followFog(t);
    pushEyes();
  });
  const casts = createLiveCasts();
  const rolls = createRolls({ clock, sockets, timers: o.timers, log: o.log, char: (id) => w.char(id), knows: (a, id) => knowsChar(w, a, id) });
  rolls.onRoll((e) => record(
    { kind: 'roll', id: e.id, formula: e.formula, label: e.label, vis: e.vis, from: e.from, char: e.char, parts: e.parts, total: e.total },
    e.role === 'gm' ? { role: 'gm' } : { role: 'player', name: e.by, key: nameKey(e.by) },
  ));
  // the journal line of a roll appears when the roll is shown, to the same audience
  rolls.onShown((e, origin) => {
    journal.roll(e, origin);
    // a roll of initiative puts its number into the order of turns, while the GM keeps one; a player's that nobody else
    // saw does not: the GM could not tell where the number comes from
    const touched = e.from?.kind === 'init' && e.char !== null && (e.vis !== 'me' || e.role === 'gm') ? initiativeRolled(w, e.char.id, e.total) : null;
    if (touched) deliver(touched);
  });
  /** What the table calls a figurine, for the journal: its label, else its character's name. */
  const figureName = (id: Id) => {
    const t = w.token(id);
    return t ? tokenName(t, (c) => w.char(c)) : '';
  };
  const readers = createReaders(o.hooks);
  // carrying composes with the frames of the scene's pieces: the sight geometry's, else the frames-only file (server/sight.ts)
  const frames = () => sight.frames();
  const opEnv: OpEnv = { now: clock, newId, random: Math.random, hooks: o.hooks, frames };
  const switches = (): Switches => ({ settings: w.settings, policy: w.campaign.policy });
  let link: PlayersLink = { url: null, reach: 'here' };

  opened.onOutside((t, n) => {
    // the occluders and the fog follow the change before it is sent
    if (t.objects !== undefined || t.env === true) sight.refresh();
    crossings.settle();
    const judged = fog.update(t, clock());
    fan.sync(t);
    followFog(judged);
    followWalls();
    pushEyes();
    if (n) notice(n);
    if (t.chars.size > 0 || t.campaign) door.settle();
  });
  opened.onProblems(emitProblems);

  // ── Identity ───────────────────────────────────────────────────────────────

  const players = () => [...sockets()].filter((s) => s.data.actor.role !== 'gm');

  /** Names on the line, with how many screens each has open. */
  function roster(): RosterEntry[] {
    const byKey = new Map<string, RosterEntry>();
    for (const s of players()) {
      const a = s.data.actor;
      if (a.role !== 'player') continue;
      const entry = byKey.get(a.key);
      if (entry) entry.screens++;
      else byKey.set(a.key, { name: a.name, screens: 1 });
    }
    return [...byKey.values()];
  }
  const announceRoster = () => {
    io.to('gm').emit('roster', roster());
  };

  /**
   * After every change of the roster: a page that joined by a key the roster no longer holds for its name, and, while the
   * table admits by links only, every page that joined without one, is told why and cut off. It comes back by its link.
   */
  function enforceKeys(): void {
    const keyed = keys.keyed();
    for (const s of players()) {
      const { actor, pass } = s.data;
      const fine = pass !== undefined ? actor.role === 'player' && keys.holds(pass, actor.name) : !keyed;
      if (fine) continue;
      s.emit('bye', 'key');
      s.disconnect(true);
    }
  }
  const announceKeys = () => {
    io.to('gm').emit('players', keys.list());
  };
  keys.onChange((n) => {
    enforceKeys();
    announceKeys();
    if (n) notice(n);
  });
  keys.onProblems(() => {
    emitProblems();
    // a roster file that turned up broken closes the table as a first player would: typed names and nameless pages go
    enforceKeys();
  });
  /** While the table admits players by their links, a player's name is the roster's: no rename, no creating or claiming. */
  const lockedOut = (s: TableSocket): Promise<Ack<never>> | null =>
    (keys.keyed() && s.data.actor.role !== 'gm' ? Promise.resolve({ ok: false, code: 'forbidden' }) : null);

  const door = createNameDoor({
    binds, sockets, clock,
    keyed: () => keys.keyed(),
    open: () => keys.keyed() || w.campaign.policy.anyDevice,
    owners: () => new Set([...w.chars()].flatMap((c) => (c.owner === null ? [] : [nameKey(c.owner)]))),
    become(s, name) {
      for (const id of [...dragFrom.keys()]) endDrag(id, s);
      const was = s.data.actor;
      s.data.actor = name === null ? { role: 'spectator' } : { role: 'player', name, key: nameKey(name) };
      delete s.data.bound;
      forgetViewer(was, s);
      if (name !== null) record({ kind: 'rename', from: was.role === 'player' ? was.name : '', to: name, carried: 0 }, was);
      evictScreens(s);
      s.emit('snapshot', snapshotFor(s));
      fogTell.begin(s);
      followWalls();
      announceRoster();
    },
    tellGm: (list) => void io.to('gm').emit('knocks', list),
  });
  /** Origins refused so far, each told once: a proxy that hides the site's name would leave its GM without a word. */
  const foreign = new Set<string>();
  function ownOrigin(headers: IncomingMessage['headers']): boolean {
    const { origin, host } = headers;
    if (typeof origin !== 'string') return true;
    const forwarded = headers['x-forwarded-host'];
    if (playerOriginOk(origin, host, Array.isArray(forwarded) ? forwarded.join(',') : forwarded, [o.publicOrigin, link.url])) return true;
    if (!foreign.has(origin) && foreign.size < 20) {
      foreign.add(origin);
      o.log(`Страница с чужого адреса ${origin.slice(0, 200)} не пущена за стол. Если это ваш адрес, запустите сервер с --public-url`);
    }
    return false;
  }

  /** A screen left or took another name: what was worked out for the old one goes with it, unless another screen has it. */
  function forgetViewer(was: Actor, s: TableSocket): void {
    const same = (a: Actor): boolean => a.role === was.role && (a.role !== 'player' || (was.role === 'player' && a.key === was.key));
    if (![...sockets()].some((x) => (x !== s || x.connected) && same(x.data.actor))) sketch.leave(was);
  }

  /**
   * A seventh screen of one name pushes out the one silent longest: half-dead sockets of a phone must not lock
   * its player out, and a live laptop that joined first must not go before them. The page is told why, so it
   * does not come back on its own and push out another.
   */
  function evictScreens(socket: TableSocket): void {
    const a = socket.data.actor;
    if (a.role === 'spectator') {
      // nameless screens push out the oldest nameless one instead of filling the players' places; those who wait for
      // the GM's word are counted apart, so that no crowd of watchers pushes a player out of the door
      const waits = (s: TableSocket): boolean => s.data.want !== undefined;
      const watchers = players()
        .filter((s) => s !== socket && s.data.actor.role === 'spectator' && waits(s) === waits(socket))
        .sort((x, y) => Number(door.refused(y)) - Number(door.refused(x)) || x.data.since - y.data.since);
      while (watchers.length >= (waits(socket) ? LIMITS.knocks : LIMITS.spectators)) {
        const out = watchers.shift()!;
        out.emit('bye', 'watchers');
        out.disconnect(true);
      }
      return;
    }
    if (a.role !== 'player') return;
    const same = players()
      .filter((s) => s !== socket && s.data.actor.role === 'player' && s.data.actor.key === a.key)
      .sort((x, y) => x.data.heard - y.data.heard || x.data.since - y.data.since);
    while (same.length >= LIMITS.screensPerName) {
      const out = same.shift()!;
      out.emit('bye', 'screens');
      out.disconnect(true);
    }
  }

  const connects = createConnectRate(clock);
  /** Characters of the players: another name is another count of `maxOwned`, so all of them together have a pace. */
  const makes = createBucket(MAKES, clock);

  io.use((socket, next) => {
    const auth = readHandshake(socket.handshake.auth);
    // the GM is never held back; a player's page that is comes again by itself
    if (!(auth.role === 'gm' && o.isGmCookie(socket.handshake.headers.cookie)) && !connects.admit(addressOf(socket.handshake.address, socket.handshake.headers, { cloudflare: o.cloudflare === true, proxied: o.publicOrigin !== undefined }))) {
      return next(new Error('busy'));
    }
    // a page of another version (an old one from the cache) would send requests of a form this server no longer reads.
    // One that reads the refusal is refused; an older one would hang on «Нет связи» (Socket.IO never retries after a
    // refusal): it joins, the other protocol of its snapshot turns its store stale, and the gate refuses all it sends
    const p = auth.protocol;
    if (p !== PROTOCOL && p !== null && p >= PROTOCOL_REFUSAL) return next(new Error('protocol'));
    const outdated = p !== PROTOCOL;
    const headers = socket.handshake.headers;
    let actor: Actor;
    let pass: Pass | undefined;
    const print = printOf(auth.device);
    /** A name that owns characters, asked for from a browser it does not know: a watcher until the GM answers. */
    let wants: string | null = null;
    if (auth.role !== 'gm' && !ownOrigin(headers)) return next(new Error('forbidden'));
    if (auth.role === 'gm') {
      if (!o.isGmCookie(headers.cookie)) return next(new Error('forbidden'));
      if (typeof headers.origin === 'string' && !gmOriginOk(headers.origin, headers.host, o.publicOrigin)) return next(new Error('forbidden'));
      actor = { role: 'gm' };
    } else if (keys.keyed()) {
      // the roster names the player; a typed name means nothing, and nobody watches without a link
      pass = auth.key === null ? undefined : passOf(auth.key);
      const name = pass === undefined ? null : keys.nameOf(pass);
      if (name === null) return next(new Error('key'));
      actor = { role: 'player', name, key: nameKey(name) };
      if (players().filter((s) => s.data.actor.role === 'player').length >= LIMITS.sockets) return next(new Error('full'));
    } else {
      if (auth.name !== '' && door.shut(auth.name, print)) wants = auth.name;
      actor = auth.name === '' || wants !== null ? { role: 'spectator' } : { role: 'player', name: auth.name, key: nameKey(auth.name) };
      if (actor.role === 'player' && players().filter((s) => s.data.actor.role === 'player').length >= LIMITS.sockets) return next(new Error('full'));
    }
    const now = clock();
    const bucket = (cls: RateClass | 'any') => ({ tokens: RATES[cls].burst, at: now });
    socket.data = {
      actor,
      ...(pass !== undefined ? { pass } : {}),
      print,
      outdated,
      since: now,
      heard: now,
      buckets: {
        any: bucket('any'), move: bucket('move'), drop: bucket('drop'), path: bucket('path'), edit: bucket('edit'), cast: bucket('cast'), list: bucket('list'), rename: bucket('rename'), ticket: bucket('ticket'),
        time: bucket('time'), roll: bucket('roll'), say: bucket('say'),
      },
      drops: [],
      lastMark: 0,
      seen: new Map(),
    };
    if (wants !== null) door.ask(socket, wants);
    next();
  });

  // ── The gate in front of every packet ──────────────────────────────────────

  function take(socket: TableSocket, cls: RateClass | 'any'): boolean {
    const b = socket.data.buckets[cls];
    const now = clock();
    b.tokens = Math.min(RATES[cls].burst, b.tokens + (Math.max(0, now - b.at) / 1000) * RATES[cls].perSec);
    b.at = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  function drop(socket: TableSocket, ack: ((r: unknown) => void) | null, code: 'forbidden' | 'rate'): void {
    const now = clock();
    const drops = socket.data.drops;
    drops.push(now);
    while (drops.length > 0 && now - drops[0] > DROP_WINDOW_MS) drops.shift();
    if (drops.length > MAX_DROPS) {
      socket.disconnect(true);
      return;
    }
    try {
      ack?.({ ok: false, code });
    } catch {
      // the sender's acknowledgement cannot fail the server
    }
  }

  /**
   * An end of a drag over its bucket is never lost, or the figurine would stay in the hand: it waits, a newer one of the
   * same figurine takes its place, and one goes through per DROP_GAP_MS.
   */
  function hold(socket: TableSocket, id: string, go: () => void, ack: ((r: unknown) => void) | null): boolean {
    const held = (socket.data.held ??= new Map());
    if (!held.has(id) && held.size >= HELD_MOST) return false;
    release(socket, id);
    held.set(id, { go, ack });
    socket.data.holding ??= setTimeout(function step() {
      const [first] = held;
      delete socket.data.holding;
      if (first === undefined || !socket.connected) return;
      held.delete(first[0]);
      if (held.size > 0) socket.data.holding = setTimeout(step, DROP_GAP_MS).unref();
      first[1].go();
    }, DROP_GAP_MS).unref();
    return true;
  }
  /** A held end that a newer place of the figurine overtook: answered as done, never played. */
  function release(socket: TableSocket, id: string): void {
    const was = socket.data.held?.get(id);
    if (was === undefined) return;
    socket.data.held?.delete(id);
    try {
      was.ack?.({ ok: true });
    } catch {
      // the sender's acknowledgement cannot fail the server
    }
  }

  function gate(socket: TableSocket, packet: unknown[], next: () => void): void {
    const event = String(packet[0]);
    const last = packet[packet.length - 1];
    // the answer to `time` is a number: a refusal in its place would spoil the page's clock, a missing one only
    // costs that sample
    const ack = packet.length > 1 && typeof last === 'function' && event !== 'time' ? (last as (r: unknown) => void) : null;
    if (socket.data.outdated) {
      // never a drop: a page cut off for its sends would show «Нет связи» instead of «Обновите страницу»
      try {
        ack?.({ ok: false, code: 'stale', msg: 'Страница устарела — обновите её (Ctrl+F5).' });
      } catch {
        // the sender's acknowledgement cannot fail the server
      }
      return;
    }
    const a = socket.data.actor;
    const spec = Object.hasOwn(REQUEST_SPEC, event) ? REQUEST_SPEC[event as keyof Requests] : Object.hasOwn(LEGACY, event) ? LEGACY[event] : null;
    if (!spec || !spec.roles.includes(a.role)) return drop(socket, ack, 'forbidden');
    if (!take(socket, 'any')) return drop(socket, ack, 'rate');
    if (a.role === 'gm' || spec.rate === null) return next();
    const raw = packet[1];
    // a move along a path is a deliberate act with a large message, never a frame of a drag: a bucket of its own
    const pathed = event === 'token:move' && typeof raw === 'object' && raw !== null && (raw as { path?: unknown }).path !== undefined;
    if (pathed) return take(socket, 'path') ? next() : drop(socket, ack, 'rate');
    const final = event === 'token:move' && typeof raw === 'object' && raw !== null && (raw as { final?: unknown }).final === true;
    const moved = event === 'token:move' && isPlainObject(raw) && typeof raw.id === 'string' ? raw.id : '';
    // a final move is never lost to the bucket; intermediate frames over it go silently
    if (final) {
      if (!socket.data.held?.size && take(socket, 'drop')) return next();
      return hold(socket, moved, next, ack) ? undefined : drop(socket, ack, 'rate');
    }
    if (!take(socket, spec.rate)) return drop(socket, event === 'token:move' ? null : ack, 'rate');
    if (moved !== '') release(socket, moved);
    next();
  }

  // ── Requests ───────────────────────────────────────────────────────────────

  /** What an operation touched to every socket whose view changed, and what the game master is told to his screens. */
  // ── Flights out of a hidden hand ───────────────────────────────────────────
  /**
   * One delivery timer per flight that left a carrier's hand (Motion.left): a player who may not know that carrier gets
   * the thing only when it lands (shared/view.ts objectLevelIn), so the fanout looks at it again at that moment, as a
   * roll is shown at its moment. The timer changes nothing in the world.
   */
  const flightTimers = o.timers ?? REAL_TIMERS;
  const flights = new Map<Id, unknown>();
  function watchFlights(t: Touched): void {
    if (t.objects === undefined) return;
    const now = clock();
    for (const id of t.objects) {
      const was = flights.get(id);
      if (was !== undefined) {
        flightTimers.clear(was);
        flights.delete(id);
      }
      const m = w.object(id)?.motion;
      if (m?.left === undefined || !motionRuns(m, now)) continue;
      flights.set(id, flightTimers.set(() => {
        flights.delete(id);
        fan.sync({ ...emptyTouched(), objects: new Set([id]) });
      }, m.t0 + m.dur - now + 1));
    }
  }

  function deliver(t: Touched): void {
    for (const id of dragFrom.keys()) if (!w.token(id)) dragFrom.delete(id);
    // a door that closed, a state that hides: the occluders follow every change of the objects, and the fog follows
    // them and the change before anything is sent
    if (t.objects !== undefined || t.env === true) sight.refresh();
    crossings.settle();
    // a figurine changed while a hand holds it: its eyes go where the hand has it
    for (const id of fogHides() ? [...t.tokens, ...(t.moved ?? [])] : []) {
      const drag = dragFrom.get(id), tok = w.token(id);
      const by = drag?.by.data.actor;
      if (drag && tok && by?.role === 'player') crossings.note(tok, drag.from, drag.trail, by);
    }
    const judged = fog.update(t, clock());
    fan.sync(t);
    followFog(judged);
    followWalls();
    watchFlights(t);
    pushEyes();
    // the switches live in the relay state: an operation that changed them writes it as the settings event does
    if (t.settings) relay.saveSettings();
    for (const n of t.notices ?? []) notice(n);
    // a character changed hands, or the switch for unknown browsers turned
    if (t.chars.size > 0 || t.campaign) door.settle();
  }

  /** Before the table is replaced whole: casts, flights and drags of the old one end. */
  const clearRuntime = () => {
    worldEpoch = newId();
    relay.beginWorld(worldEpoch);
    const stopped = casts.stop(null);
    fan.castStop(stopped, true);
    dragFrom.clear();
    crossings.clear(null);
    for (const timer of flights.values()) flightTimers.clear(timer);
    flights.clear();
  };
  const resync = () => {
    sight.refresh();
    fog.update({ ...emptyTouched(), chars: new Set([...w.chars()].map(c=>c.id)), tokens: new Set([...w.tokens()].map(t=>t.id)), objects: new Set([...w.objects()].map(x=>x.id)), settings:true,turn:true,env:true }, clock());
    walls.follow(new Set());
    walls.meet();
    for (const socket of sockets()) {
      socket.emit('snapshot', snapshotFor(socket));
      fogTell.begin(socket);
    }
    pushEyes();
    door.settle();
  };
  play = openPlaySessions({
    dir: o.campaignDir, scene: o.scene, title: o.sceneTitle, world: w, hooks: o.hooks, clock, log: o.log, frames, relay,
    chronicle: o.chronicle, notice, changed: () => void io.to('gm').emit('session:state', play!.status()),
    clearRuntime() {
      clearRuntime();
      rolls.close(); journal.clear();
    },
    walls: () => (walls.active() ? walls : null), resync,
  });
  const layouts = openLayouts({
    scene: o.scene, world: w, hooks: o.hooks, backups: env.backups, clock, frames, relay: relay.checkpoint, clearRuntime, resync,
    restored(now, was) {
      play?.append(snapshotLine(now, w), null);
      for (const line of thingsLines(was, w)) play?.append(line, null);
      for (const line of maskLines(w.mask())) play?.append(line, null);
    },
  });

  /**
   * What a request waits for after the lane: the files it changed. The lane holds only the synchronous part (check,
   * change, fan out); the answer follows the write outside it, so one slow file never holds the moves, rolls and casts of
   * every screen (still no answer before the file).
   */
  interface After { durable: boolean; wait: Promise<void> | null }
  const durableNow = (): Promise<void> => {
    const files = w.durable();
    const disk = o.probe?.disk;
    return disk ? disk().then(() => files) : files;
  };

  async function finish<T>(r: OpResult<T>, after: After): Promise<Ack<T>> {
    if (!r.ok) return refusal(r);
    deliver(r.touched);
    if (after.durable) after.wait = durableNow();
    return { ok: true, ...r.data } as Ack<T>;
  }

  // the check of a quick making is the caster's roll: 1d20 + Intelligence, no proficiency
  const makeCheck = (s: TableSocket, ability: Id, vis: RollVis | undefined): ConstructCheck => ({ char, item, dc }) => {
    const mod = modifier(char.stats[3] ?? 10);
    const name = ability === CONSTRUCT_ABILITY ? 'Созидание' : (w.ability(ability)?.name ?? 'Созидание');
    const r = rolls.rollFor(s, {
      formula: `1d20${mod > 0 ? `+${mod}` : mod < 0 ? `-${-mod}` : ''}`,
      label: `${name} «${item.name}»: Интеллект, Сл ${dc}`,
      vis: vis ?? 'all', from: { kind: 'ability', ref: ability }, char: char.id,
    });
    const natural = r.event === null ? null : d20Face(r.event.parts);
    return r.event === null || natural === null ? null : { total: r.event.total, natural };
  };
  type Handlers = { [E in keyof Requests]:(s: TableSocket, req: Requests[E]['req'], after: After) => Promise<Ack<Requests[E]['res']>> };
  const handlers: Handlers = {
    'session:control': async (s, req) => {
      const result = await play!.control(s.data.actor, req);
      io.to('gm').emit('session:state', play!.status());
      return result;
    },
    'rename': async (s, req, after) => {
      const locked = lockedOut(s);
      if (locked) return locked;
      const a = s.data.actor;
      const fromKey = a.role === 'player' ? a.key : '';
      const toKey = nameKey(req.to);
      if (door.shut(req.to, s.data.print ?? NO_PRINT)) {
        door.ask(s, req.to);
        door.settle();
        return { ok: false, code: 'waiting' };
      }
      // a watcher who takes a name takes a player's place
      if (a.role !== 'player' && players().filter((x) => x.data.actor.role === 'player').length >= LIMITS.sockets) return { ok: false, code: 'limit', msg: 'за столом больше нет места' };
      delete s.data.want;
      let carried = 0;
      let touched = emptyTouched();
      const othersUse = players().some((x) => x !== s && x.data.actor.role === 'player' && x.data.actor.key === toKey);
      if (req.carry && fromKey !== '' && fromKey !== toKey && !othersUse) {
        const r = renameOwner(w, fromKey, req.to);
        if (r.ok) {
          carried = r.data.carried;
          touched = r.touched;
        }
      }
      record({ kind: 'rename', from: a.role === 'player' ? a.name : '', to: req.to, carried }, a);
      s.data.actor = { role: 'player', name: req.to, key: toKey };
      forgetViewer(a, s);
      evictScreens(s);
      // a permission that moved with the name is saved and told as a change of the settings is
      deliver(touched);
      tellWalls();
      fan.resync(s, s.data.actor);
      // another name may know other lines: its own hidden rolls and messages
      journal.sendHistory(s);
      announceRoster();
      door.settle();
      after.wait = durableNow();
      return { ok: true, name: req.to, carried };
    },
    // the write is waited for here, not in `after`: a hand edit that won the race turns the answer into a refusal
    'players:set': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const r = keys.apply(req.op);
      if (!r.ok) return r;
      enforceKeys();
      announceKeys();
      // a hand edit landed between the check and the write: the file keeps it and the GM is told, never a silent loss
      if ((await r.wait) === 'parked') return { ok: false, code: 'conflict', msg: ROSTER_UNSETTLED };
      return { ok: true };
    },
    'player:admit': async (_s, req) => (door.answer(req.id, req.ok) ? { ok: true } : { ok: false, code: 'not-found' }),
    'char:create': (s, req, after) => {
      const locked = lockedOut(s);
      if (locked) return locked;
      const player = s.data.actor.role !== 'gm';
      if (player && !makes.has()) return Promise.resolve({ ok: false, code: 'rate' });
      const r = charCreate(w, s.data.actor, req, opEnv);
      if (player && r.ok) makes.take();
      return finish(r, after);
    },
    'char:patch': (s, req, after) => finish(charPatch(w, s.data.actor, req, opEnv), after),
    'char:claim': (s, req, after) => lockedOut(s) ?? finish(charClaim(w, s.data.actor, req.id), after),
    'char:release': (s, req, after) => lockedOut(s) ?? finish(charRelease(w, s.data.actor, req.id, opEnv), after),
    'char:delete': (s, req, after) => finish(charDelete(w, s.data.actor, req.id, opEnv), after),
    'token:add': async (s, req, after) => {
      const a = s.data.actor;
      if (a.role === 'gm') return finish(tokenAdd(w, a, req, opEnv), after);
      // whoever stands there counts though the player does not see him yet: he will, once he stands beside him, and the
      // party comes in one after another
      const at = walls.entrance(a, [...w.tokens()].filter((t) => !t.hidden).map((t) => t.p));
      const spot = (p: Vec3): Vec3 => (at !== 'any' && at !== null ? [...at] : p);
      const held = new Set([...w.tokens()].map((t) => t.id));
      const r = tokenAdd(w, a, { ...req, at: req.at.map(spot) }, opEnv, at !== null);
      if (r.ok && a.role === 'player' && fogHides()) {
        const now = [...w.tokens()];
        const mine = (t: Token): boolean => {
          const c = w.char(t.char);
          return c !== undefined && owns(a, c) && !tokenHidden(w, a, t);
        };
        const near = now.filter((t) => held.has(t.id) && mine(t)).map((t) => ({ id: t.id, p: dragFrom.get(t.id)?.from ?? point(t.p) }));
        for (const t of now) if (!held.has(t.id)) crossings.put(t, near, entry, a);
      }
      return finish(r, after);
    },
    'token:move': async (s, req) => {
      const was = w.token(req.id);
      const from = was ? dragFrom.get(req.id)?.from ?? point(was.p) : null;
      const whose = was ? w.char(was.char) : undefined;
      let straight = true;
      if (was && whose && from && !tokenHidden(w, s.data.actor, was) && mayMoveToken(s.data.actor, was, whose).ok) {
        const here = point(was.p);
        if (req.path) straight = !stopped(s.data.actor, from, ...req.path.segs.flatMap((x) => x.points));
        // the hand leads it round the walls: each frame goes on from where the figurine stands, one past a wall is let go by
        else if (!req.final) {
          if (stopped(s.data.actor, here, req.p)) return { ok: true };
        } else straight = !stopped(s.data.actor, from, req.p);
        if (!straight && (req.path || stopped(s.data.actor, here, req.p))) {
          dragFrom.delete(req.id);
          putBack(was, from);
          return { ok: false, code: 'wall' };
        }
      }
      const r = tokenMove(w, s.data.actor, req, opEnv);
      if (!r.ok) {
        if (req.final) endDrag(req.id, s);
        // the mover's screen goes back to where the figurine really is
        const t = w.token(req.id);
        const c = t ? w.char(t.char) : undefined;
        if (t && c && !tokenHidden(w, s.data.actor, t)) s.emit('token:move', moveFor(w, s.data.actor, t, true, clock()));
        return refusal(r);
      }
      if (from && fogHides() && s.data.actor.role === 'player' && (req.final || req.path)) {
        const way = req.path ? req.path.segs.flatMap((x) => x.points) : dragFrom.get(req.id)?.trail ?? [];
        crossings.note(r.data.token, from, way, s.data.actor);
      }
      // the fog first: a final move (or a path) moves the figurine's eyes, a drag frame only the figurine
      const judged = fog.move(req.id, req.final || req.path !== undefined, clock(), req.path ? [] : dragFrom.get(req.id)?.trail);
      // a path starts at the server's moment, which the mover learns as everyone does: its own screen plays it too
      fan.moved(r.data.token, req.final, req.path ? null : s);
      followFog(judged);
      if (from && !req.final) {
        let drag = dragFrom.get(req.id);
        if (drag === undefined) dragFrom.set(req.id, (drag = { from, by: s, trail: [] }));
        if (walls.holds(s.data.actor)) goOn(drag.trail, r.data.token.p);
        else if (fogHides()) goOn(drag.trail, r.data.token.p, FOG_TRAIL);
      } else if (from) {
        const trail = dragFrom.get(req.id)?.trail ?? [];
        if (!straight && trail.length > 0) went.set(req.id, trail);
        dragFrom.delete(req.id);
        const to = point(r.data.token.p);
        if (far(from, to)) safely(() => record(moveLine(r.data.token, from, to), s.data.actor), undefined);
      }
      // stepping off a carrier, or what the figurine holds following it, is a change of the views, not a move alone
      if (r.touched.objects !== undefined || r.touched.tokens.size > 0) deliver(r.touched);
      else if (r.touched.turn) fan.sync(r.touched);
      if (req.final || req.path) followWalls();
      else walls.meet(req.id);
      pushEyes();
      return { ok: true };
    },
    'token:patch': (s, req, after) => finish(tokenPatch(w, s.data.actor, req, opEnv), after),
    'token:remove': (s, req, after) => {
      const off = s.data.actor.role === 'player' && fogHides() ? req.ids.flatMap((id) => w.token(id) ?? []) : [];
      const r = tokenRemove(w, s.data.actor, req.ids, opEnv);
      // from the hand it goes back to where it was taken: the way of the hand is nobody's word
      for (const t of off) if (w.token(t.id) === undefined) crossings.left(t, dragFrom.get(t.id)?.from ?? point(t.p));
      return finish(r, after);
    },
    'ability:new': (s, req, after) => finish(abilityNew(w, s.data.actor, req, opEnv), after),
    'ability:save': (s, req, after) => finish(abilitySave(w, s.data.actor, req, opEnv), after),
    'ability:block': (s, req, after) => finish(abilityBlock(w, s.data.actor, req, opEnv), after),
    'ability:delete': (s, req, after) => finish(abilityDelete(w, s.data.actor, req.id), after),
    'ability:status': (s, req, after) => finish(abilityStatus(w, s.data.actor, req), after),
    'ability:remark': (s, req, after) => finish(abilityRemark(w, s.data.actor, req.id, req.op, opEnv), after),
    'asset:ticket': async (s, req) => assets.ticket(s.data.actor, req.kind, req.bytes, switches()),
    'asset:list': async (s) => (s.data.actor.role === 'gm' ? { ok: true, items: assets.list().map(metaOf) } : { ok: false, code: 'forbidden' }),
    'cast': async (s, req) => {
      const was = w.token(req.caster);
      const from = was ? point(was.p) : null;
      const r = castResolve(w, s.data.actor, req, opEnv, casts.running(clock()));
      if (!r.ok) return refusal(r);
      // the GM's dry preview plays on his screens only and changes nothing: no event of the session
      if (req.dry !== true) {
        safely(() => {
          record(castLine(r.data.cast.gm, w, { place: placeOf, dry: false }), s.data.actor);
          const m = r.data.moved;
          if (m && from && far(from, point(m.p))) record(moveLine(m, from, point(m.p), 'cast'), s.data.actor);
        }, undefined);
      }
      casts.add(r.data.cast);
      // a cast that moved its caster (a commit) moves its eyes as a final move does
      const judged = r.data.moved ? fog.move(r.data.moved.id, true, clock()) : null;
      fan.cast(r.data.cast, r.data.moved);
      if (judged) followFog(judged);
      if (req.dry !== true) journal.cast(r.data.cast, figureName);
      // Spending a counter can change only the sheet; its owner pages still need the new value immediately.
      if (r.touched.turn || r.touched.objects !== undefined || r.touched.notices !== undefined || r.touched.tokens.size > 0 || r.touched.chars.size > 0) deliver(r.touched);
      if (r.data.moved) followWalls();
      const ev = r.data.cast.gm;
      return { ok: true, id: ev.id, at: ev.at, audience: ev.gm?.audience ?? 'all' };
    },
    'cast:stop': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const stopped = casts.stop(req.id);
      fan.castStop(stopped, req.id === null);
      if (stopped.length > 0) record({ kind: 'cast:stop', ids: stopped.map((c) => c.gm.id), all: req.id === null }, s.data.actor);
      // a zone is stored at the commit with its moment ahead: a cast stopped before then takes it back
      if (stopped.length > 0) deliver(dropPendingZones(w, stopped.map((c) => c.gm.id), opEnv));
      return { ok: true };
    },
    'campaign:patch': (s, req, after) => finish(campaignPatch(w, s.data.actor, req), after),
    'file:resolve': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const v = req.file === PLAYERS_FILE ? await keys.resolve(req.action) : await opened.resolve(req.file, req.action);
      return v.ok ? { ok: true } : { ok: false, code: v.code };
    },
    'turn:set': (s, req, after) => finish(turnSet(w, s.data.actor, req.op, opEnv), after),
    'object:set': (s, req, after) => finish(objectSet(w, s.data.actor, req.op, opEnv), after),
    'object:lib': (s, req) => library.run(s.data.actor, req.op),
    'construct': async (s, req, after) => {
      const items = await library.items();
      // from here to the change nothing awaits: the lines are read off the world around this request alone
      const before = safely(() => captureWorld(w), null);
      const r = constructThing(w, s.data.actor, req, items, opEnv, makeCheck(s, CONSTRUCT_ABILITY, req.vis));
      if (r.ok && before) for (const line of safely(() => changeLines(before, w, { place: placeOf, op: 'add' }), [])) record(line, s.data.actor);
      return finish(r, after);
    },
    'construct:list': async (s, req) => {
      const a = s.data.actor;
      const list = req.list ?? CONSTRUCT_LIST;
      const makes = (id: Id): boolean => {
        const ab = w.ability(id);
        const from = ab === undefined || ab.castBy === 'gm' ? undefined : makeOf(ab)?.from;
        return from !== undefined && 'list' in from && from.list === list;
      };
      // what the library holds is the GM's to tell: a player reads the lists his characters make things of
      if (a.role !== 'gm' && ![...w.chars()].some((c) => owns(a, c) && c.abilities.some(makes))) return { ok: false, code: 'forbidden' };
      return { ok: true, items: catalogOf(await library.items(), list) };
    },
    'make': async (s, req, after) => {
      const items = await library.items();
      const before = safely(() => captureWorld(w), null);
      const r = makeThing(w, s.data.actor, req, items, opEnv, makeCheck(s, req.ability, req.vis));
      if (r.ok && before) for (const line of safely(() => changeLines(before, w, { place: placeOf, op: 'add' }), [])) record(line, s.data.actor);
      return finish(r, after);
    },
    'stash:take': async (s, req, after) => {
      const items = await library.items();
      const before = safely(() => captureWorld(w), null);
      const r = takeFromStash(w, s.data.actor, req, items, opEnv);
      if (r.ok && before) for (const line of safely(() => changeLines(before, w, { place: placeOf, op: 'add' }), [])) record(line, s.data.actor);
      return finish(r, after);
    },
    // a roll touches nothing of the world: no delta, no file
    'roll': async (s, req) => rolls.roll(s, req),
    'roll:landed': async (s, req) => rolls.landed(s, req.id),
    'chronicle:places': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      play?.setPlaces(req.places);
      return { ok: true };
    },
    'say': async (s, req) => {
      const id = journal.say(s, req);
      record({ kind: 'message', to: req.to, text: req.text }, s.data.actor);
      return { ok: true, id };
    },
    'picture:show': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      if (assets.get(req.asset) === undefined) return { ok: false, code: 'not-found' };
      const shown = { id: newId(), asset: req.asset, title: req.title };
      const seers = players().filter((p) => pictureFor(p.data.actor, req.to));
      for (const p of seers) p.emit('picture', shown);
      journal.picture(shown, req.to);
      record({ kind: 'picture', asset: req.asset, title: req.title, to: req.to }, s.data.actor);
      return { ok: true, screens: seers.length };
    },
    'picture:hide': async (s) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      for (const p of players()) p.emit('picture', null);
      return { ok: true };
    },
    'sound:play': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      if (assets.get(req.asset)?.kind !== 'sound') return { ok: false, code: 'not-found' };
      sound.play(req.channel, req.asset);
      return { ok: true };
    },
    'sound:set': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      sound.set(req.channel, req);
      return { ok: true };
    },
    'sound:stop': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      sound.stop(req.channel);
      return { ok: true };
    },
    'journal:service': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      journal.setService(s, req.on);
      return { ok: true };
    },
    'sight:check': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const r = await sight.check(req.hash, req.build);
      if (!r.stale && req.entry !== undefined) entry = req.entry;
      return { ok: true, ...r };
    },
    'sight:put': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const r = await sight.put(req.data, req.build);
      return r.ok ? { ok: true, hash: r.hash, tris: r.tris } : { ok: false, code: r.code, msg: r.msg };
    },
    'sight:drop': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const r = await sight.drop(req.build, req.why);
      return r.ok ? { ok: true, dropped: r.dropped } : r;
    },
    'sight:frames': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const r = await sight.putFrames(req.data, req.build);
      return r.ok ? { ok: true, written: r.written, frames: r.frames } : { ok: false, code: r.code, msg: r.msg };
    },
    'sight:get': async (s) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      return { ok: true, hash: sight.current()?.hash ?? null, data: sight.bytes() };
    },
    'fog:eyes': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const was = eyesOf.get(s);
      if (was !== undefined) fog.watch(was.char, false);
      eyesOf.delete(s);
      fogTell.tell();
      if (req.char === null) return { ok: true };
      if (w.char(req.char) === undefined) return { ok: false, code: 'not-found' };
      fog.watch(req.char, true);
      eyesOf.set(s, { char: req.char, ver: -2 });
      pushEyes();
      return { ok: true };
    },
    'fog:dir': async (s) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const d = fog.dir();
      return { ok: true, cellsId: d.cellsId, count: d.count, centres: new Uint8Array(d.centres.buffer, d.centres.byteOffset, d.centres.byteLength) };
    },
    'fog:reset': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      if (req.char !== null && w.char(req.char) === undefined) return { ok: false, code: 'not-found' };
      crossings.clear(req.char);
      fog.reset(req.char);
      pushEyes();
      return { ok: true };
    },
    'fog:crossed': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      const r = crossings.answer(req.token, req.back, {
        move(t, to) {
          const was = point(t.p);
          dragFrom.delete(t.id);
          putBack(t, to);
          const now = w.token(t.id);
          if (now && far(was, point(now.p))) safely(() => record(moveLine(now, was, point(now.p)), s.data.actor), undefined);
        },
        off(t) {
          const before = safely(() => captureWorld(w), null);
          const gone = tokenRemove(w, s.data.actor, [t.id], opEnv);
          if (!gone.ok) return;
          if (before) for (const line of safely(() => changeLines(before, w, { place: placeOf }), [])) record(line, s.data.actor);
          deliver(gone.touched);
        },
      });
      if (r === null) return { ok: false, code: 'not-found' };
      pushEyes();
      return { ok: true, ...r };
    },
    'mask:set': async (s, req, after) => {
      const r = maskSet(w, s.data.actor, req.op, req.opId);
      if (!r.ok) return refusal(r);
      const { change, actions, points } = r.data;
      if (change !== null) {
        // the mask first, then who holds which figurine under it: a page paints the fog before the figurines go; to the
        // screens of the table, as every change of it goes (fanout)
        fan.mask(change);
        tellWalls();
        safely(() => record({ kind: 'mask', op: change.op }, s.data.actor), undefined);
        fan.sync(r.touched);
        walls.meet();
        after.wait = durableNow();
      }
      return { ok: true, rev: w.maskRev, changed: change !== null, actions, points };
    },
    'door:set': async (s, req) => {
      const a = s.data.actor;
      const d = walls.door(req.id);
      // a door behind a wall, in another room or a secret one does not exist for a player
      if (d === null || (a.role !== 'gm' && walls.view(a)?.doors.some((x) => x.id === req.id) !== true)) return { ok: false, code: 'not-found', msg: 'Этой двери больше нет.' };
      if (a.role !== 'gm' && d.gm) return { ok: false, code: 'forbidden', msg: 'Эту дверь открывает ведущий.' };
      if (a.role !== 'gm' && !walls.byDoor(a, req.id)) return { ok: false, code: 'range', msg: 'Подойдите к двери ближе.' };
      if (walls.setDoor(req.id, req.open)) followWalls(true);
      return { ok: true };
    },
    'walls:forget': async (s) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      walls.forget();
      // a floor nobody stands on is forgotten whole, with what stands there
      followWalls(true);
      return { ok: true };
    },
    'floor:show': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      if (walls.show(req.id, req.on)) followWalls(true);
      return { ok: true };
    },
    'stairs:go': async (s, req) => {
      const a = s.data.actor;
      const t = w.token(req.token);
      const c = t && w.char(t.char);
      if (!t || !c || tokenHidden(w, a, t)) return { ok: false, code: 'not-found' };
      const may = mayMoveToken(a, t, c);
      if (!may.ok) return { ok: false, code: may.code };
      // as at the entry: nobody sees who stands on the other floor, and nobody comes out on top of him
      const cells = (x: Token): number => cellsOf(w.char(x.char)?.look.scale);
      const from = point(t.p);
      const to = walls.climb(a, req.place, from, cells(t), [...w.tokens()].filter((x) => x.id !== t.id && !x.hidden).map((x) => ({ p: x.p, cells: cells(x) })));
      if (to === 'none') return { ok: false, code: 'not-found', msg: 'Этой лестницы больше нет.' };
      if (to === 'far') return { ok: false, code: 'range', msg: 'Подойдите к лестнице ближе.' };
      const r = tokenMove(w, a, { id: t.id, p: to, ry: t.ry, final: true }, opEnv);
      if (!r.ok) return refusal(r);
      dragFrom.delete(t.id);
      const judged = fog.move(t.id, true, clock());
      // the floor first: whoever comes to a new one gets it before the figurine that stands there
      followWalls();
      fan.moved(r.data.token, true, null);
      followFog(judged);
      safely(() => record(moveLine(r.data.token, from, point(r.data.token.p)), a), undefined);
      if (r.touched.objects !== undefined || r.touched.tokens.size > 0) deliver(r.touched);
      else if (r.touched.turn) fan.sync(r.touched);
      pushEyes();
      return { ok: true, p: to };
    },
    'walls:parts': async (s, req) => ({ ok: true, ...walls.parts(s.data.actor, req.floor) }),
    'walls:as': async (s, req) => {
      if (s.data.actor.role !== 'gm') return { ok: false, code: 'forbidden' };
      if (req.name === null) wallsAs.delete(s);
      else wallsAs.set(s, nameKey(req.name));
      tellWalls();
      return { ok: true };
    },
    'sketch:draw': async (s, req) => {
      const a = s.data.actor;
      if (a.role !== 'gm' && !w.campaign.policy.playerDraw) return { ok: false, code: 'forbidden', msg: 'Ведущий не разрешил игрокам рисовать на карте.' };
      // a line of a flat map lies on one floor, the one it begins on; on the map itself it needs no height
      const y = req.points[0][2] ?? 0;
      const flat = o.map === undefined ? null : walls.floorOf(y) === 0 || !walls.knows(a, y) ? [] : [y];
      const r = sketch.add(a, flat === null ? req : { color: req.color, points: req.points.map(([x, z]): SketchPoint => [x, z, ...flat as [number?]]) });
      if (!r.ok) return { ok: false, code: 'limit', msg: r.msg };
      tellSketch();
      return { ok: true, id: r.id };
    },
    'sketch:erase': async (s, req) => {
      const erased = sketch.erase(s.data.actor, req.ids);
      tellSketch();
      return { ok: true, erased };
    },
    'sketch:clear': async (s) => {
      const erased = sketch.clear(s.data.actor);
      tellSketch();
      return { ok: true, erased };
    },
  };

  /** The lane's part of a request; the answer it gives back is sent once `wait` (the files) is over, outside the lane. */
  interface Handled { reply(r: unknown): void; result: unknown; wait: Promise<void> | null }

  const answered = createAnswers();
  /**
   * The answers on their way (a request applied and waiting for its write). `close` sends them before the sockets go:
   * `answered` lives in this process only, and a page that got no answer sends the request again to the next one.
   */
  const replying = new Set<Promise<void>>();
  /** Set once `close` begins: from then on a request is neither run nor answered (the page sends it to the next one). */
  let closing: Promise<void> | null = null;

  async function handle(socket: TableSocket, event: keyof Requests, raw: unknown, ackRaw: unknown): Promise<Handled | void> {
    const ack = typeof ackRaw === 'function' ? (ackRaw as (r: unknown) => void) : null;
    // only an intermediate move goes without an answer
    if (!ack && event !== 'token:move') return;
    const reply = (r: unknown) => {
      try {
        ack?.(r);
      } catch {
        // the sender's acknowledgement cannot fail the server
      }
    };
    try {
      o.probe?.op?.(event);
      const receivedEpoch=isPlainObject(raw)?raw.worldEpoch:undefined;
      const payload = isPlainObject(raw) && (Object.hasOwn(raw, 'worldEpoch') || Object.hasOwn(raw, 'rid'))
        ? Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'worldEpoch' && key !== 'rid')) : raw;
      const read = readers[event](payload);
      if (!read.ok) return reply(badInput(read.issues));
      const asked = settled(event, read.value, (p, token) => settle(socket.data.actor, p, token === undefined ? undefined : w.token(token)?.p));
      // Evaluated inside the mutation lane, after any earlier start/reset finished and advanced the boundary.
      if(runtimeWrite(event,read.value)&&receivedEpoch!==worldEpoch) return reply({ok:false,code:'stale',msg:'Состояние мира уже изменилось. Игровое действие из прежней сессии отменено.'});
      const handler = handlers[event] as (s: TableSocket, req: unknown, after: After) => Promise<unknown>;
      const after: After = { durable: REQUEST_SPEC[event].durable, wait: null };
      // every compared handler changes the world before its first await: the lines are read off before another request runs
      const before = UNCOMPARED.has(event) ? null : safely(() => captureWorld(w), null);
      const actor = socket.data.actor;
      const pending = handler(socket, asked, after);
      if (before) {
        const op = event === 'object:set' ? (read.value as Requests['object:set']['req']).op.kind : undefined;
        for (const line of safely(() => changeLines(before, w, { place: placeOf, op }), [])) record(line, actor);
      }
      return { reply, result: await pending, wait: after.wait };
    } catch (e) {
      o.log(`Сбой при обработке «${event}»: ${e instanceof Error && e.stack ? e.stack : textOf(e)}`);
      reply({ ok: false, code: 'internal' });
      notice({ level: 'error', code: 'internal', text: `Сбой на сервере при обработке «${event}»: ${textOf(e)}` });
    }
  }

  function snapshotFor(socket: TableSocket): Snapshot {
    const a = socket.data.actor;
    const gm = a.role === 'gm';
    const shown = relay.snapshot(a);
    const past = walls.view(a, wallsAs.get(socket));
    sentWalls.set(socket, JSON.stringify(past));
    const floors = walls.floors(a);
    sentFloors.set(socket, JSON.stringify(floors));
    const drawn = sketch.view(a, socket);
    return {
      ...(gm ? { playSession: play!.status() } : {}),
      worldEpoch,
      world: relay.world(),
      protocol: PROTOCOL,
      now: clock(),
      scene: o.scene,
      you: { role: a.role, name: a.role === 'player' ? a.name : '', ...(keys.keyed() ? { keyed: true as const } : {}) },
      reveals: shown.reveals,
      props: shown.props,
      settings: { ...w.settings },
      roster: gm ? roster() : [],
      link: gm ? link : null,
      ...(gm ? { players: keys.list(), ...(door.list().length > 0 ? { knocks: door.list() } : {}) } : {}),
      ...(door.waiting(socket) !== null ? { waiting: door.waiting(socket)! } : {}),
      table: fan.attach(socket, a),
      casts: casts.list(a, clock()),
      problems: gm ? problems() : [],
      fxCatalog: o.hooks.fxCatalog,
      journal: journal.history(socket),
      mask: { rev: w.maskRev, base: w.mask().base, actions: w.mask().actions },
      ...(past !== null ? { walls: past } : {}),
      ...(floors !== null ? { floors } : {}),
      ...(drawn.length ? { sketch: drawn } : {}),
      sound: sound.now(),
    };
  }

  io.on('connection', (socket) => {
    const a = socket.data.actor;
    const cap = a.role === 'gm' ? LIMITS.frameBytes.gm : LIMITS.frameBytes.player;
    // the frame is decoded already when this runs; the handler, on the next tick, finds the socket gone
    socket.conn.on('packet', () => {
      socket.data.heard = clock();
    });
    socket.conn.on('message', (data: unknown) => {
      if (sizeOf(data) > cap) socket.disconnect(true);
    });
    if (a.role === 'gm') {
      void socket.join('gm');
      frameCaps.grant(socket.conn, LIMITS.frameBytes.gm);
    }
    record({ kind: 'connect', role: a.role }, a);
    socket.use((packet, next) => gate(socket, packet, next));
    const on = socket as unknown as { on(event: string, fn: (raw: unknown, ack: unknown) => void): void };
    for (const event of Object.keys(REQUEST_SPEC) as Array<keyof Requests>) {
      on.on(event, (raw, rawAck) => {
        // a closing table writes what it took and answers it; one taken now would be written with its answer lost
        if (closing) return;
        let ack = rawAck;
        const rid = isPlainObject(raw) && typeof raw.rid === 'string' && raw.rid.length > 0 && raw.rid.length <= 64 ? raw.rid : null;
        if (rid !== null && typeof rawAck === 'function') {
          const a = socket.data.actor;
          const sender = a.role === 'player' ? `p:${a.key}` : a.role;
          const known = answered.get(sender, `${event}|${rid}`);
          if (known) {
            // a repeat after a timeout: the answer of the first copy, never a second run
            void known.then((r) => {
              try {
                (rawAck as (r: unknown) => void)(r);
              } catch {
                // the sender's acknowledgement cannot fail the server
              }
              // the page put the figurine where its move meant it: it may have been moved on since
              const t = event === 'token:move' && isPlainObject(raw) && typeof raw.id === 'string' ? w.token(raw.id) : undefined;
              if (t && w.char(t.char) && !tokenHidden(w, socket.data.actor, t)) socket.emit('token:move', moveFor(w, socket.data.actor, t, true, clock()));
            });
            return;
          }
          const settle = answered.open(sender, `${event}|${rid}`);
          ack = (r: unknown) => {
            settle(r);
            (rawAck as (r: unknown) => void)(r);
          };
        }
        const ran = queued(() => handle(socket, event, raw, ack)) as Promise<Handled | void>;
        const answering = ran.then(async (h) => {
          if (!h) return;
          try {
            await h.wait;
          } catch (e) {
            o.log(`Сбой при записи после «${event}»: ${textOf(e)}`);
            return h.reply({ ok: false, code: 'internal' });
          }
          h.reply(h.result);
        }, () => {});
        replying.add(answering);
        void answering.finally(() => replying.delete(answering));
      });
    }
    relay.attach(socket);
    socket.on('disconnect', () => {
      const watching = eyesOf.get(socket);
      if (watching !== undefined) {
        eyesOf.delete(socket);
        fog.watch(watching.char, false);
      }
      for (const id of [...dragFrom.keys()]) endDrag(id, socket);
      followWalls();
      record({ kind: 'disconnect', role: socket.data.actor.role }, socket.data.actor);
      fogTell.forget(socket);
      fan.detach(socket);
      clearTimeout(socket.data.holding);
      forgetViewer(socket.data.actor, socket);
      announceRoster();
      door.settle();
    });
    // an outdated page from a cache pushes out no live screen
    if (!socket.data.outdated) evictScreens(socket);
    socket.emit('snapshot', snapshotFor(socket));
    fogTell.begin(socket);
    if (a.role === 'gm') {
      socket.emit('fog:status', fog.status());
      socket.emit('fog:crossed', crossings.list());
    }
    announceRoster();
    door.settle();
  });

  void assets.scanInbox().catch((e: unknown) => o.log(`Папка inbox не просмотрена: ${textOf(e)}`));

  if (o.carry) await play.resume(o.carry);

  return {
    playSession: play,
    io,
    http: (req, res, p) => assets.http(req, res, p),
    setLink(l) {
      link = l;
      io.to('gm').emit('link', l);
    },
    lang: () => w.campaign.lang ?? 'ru',
    admits({ key, passHex }) {
      if (!keys.keyed()) return true;
      const pass = typeof key === 'string' ? passOf(key) : typeof passHex === 'string' && /^[0-9a-f]{64}$/.test(passHex) ? Buffer.from(passHex, 'hex') : null;
      return pass !== null && keys.nameOf(pass) !== null;
    },
    assets: { list: assets.list, drop: assets.drop, ingest: assets.ingest },
    // a request that waits for the library, or a move, never lands on the table half returned
    layouts: { ...layouts, restore: (at) => queued(() => layouts.restore(at)) as Promise<boolean> },
    mapRead(m) {
      if (walls.setMap(m)) followWalls(true);
    },
    sceneSaved: () => void io.emit('scene'),
    problemsChanged: emitProblems,
    report() {
      const lines = opened.report();
      for (const p of assetProblems.values()) {
        const first = p.issues[0];
        if (first) lines.push(`  ${p.file} [${first.code}] ${first.msg}`);
      }
      const held = sight.current();
      // a flat map has its walls in the scene, nothing of this kind to wait for
      if (o.sceneKind !== '2d') lines.push(held
        ? `Геометрия обзора: ${held.geometry.mesh.indices.length / 3} треугольников (campaign/sight/${o.scene}.bin)`
        : `Геометрии обзора нет: её пришлёт страница ведущего, или заранее: node tools/sight.mjs ${o.scene}`);
      if (fog.on()) lines.push(`Туман войны включён: память в campaign/fog/${o.scene}.bin`);
      const drawn = w.mask();
      if (drawn.base === 'closed' || drawn.actions.length > 0) {
        lines.push(`Ручной туман: ${drawn.base === 'closed' ? 'сцена закрыта' : 'сцена открыта'}, действий ${drawn.actions.length}, точек ${maskPoints(drawn)} (campaign/masks/${o.scene}.json)`);
      }
      for (const p of keys.problems()) {
        const first = p.issues[0];
        if (first) lines.push(`  ${p.file} [${first.code}] ${first.msg}`);
      }
      if (keys.keyed()) lines.push(`Вход по личным ссылкам: игроков в списке ${keys.list().length} (campaign/${PLAYERS_FILE})`);
      const shown = relay.shownIds();
      if (shown.length > 0) lines.push(`Уже раскрыто игрокам: ${shown.join(', ')}`);
      const file = play?.file();
      if (file) lines.push(`Летопись: ${path.relative(o.campaignDir, file).split(path.sep).join('/')}`);
      return lines;
    },
    close() {
      closing ??= (async () => {
        rolls.close();
        sight.close();
        for (const h of flights.values()) flightTimers.clear(h);
        flights.clear();
        const deadline = sleep(o.probe?.closeMs ?? CLOSE_MS, undefined, { ref: false });
        const fogged = fog.close().catch(() => {});
        // the sockets close once the requests already taken are answered (their writes are flushed below)
        const stopped = Promise.race([Promise.all([...replying]), deadline]).then(() => io.close()).catch(() => {});
        const flushed = (async () => {
          await Promise.all([opened.close(), walls.flush(), sketch.flush(), relay.flush(), keys.close(), binds.flush(), sound.flush(), assets.flush(), o.probe?.closing?.()]);
          play?.close();
          assets.close();
          // after close the poller makes no pass of its own; this one waits for a pass and a file still being taken in
          await assets.scanInbox().catch(() => {});
        })();
        // the campaign folder is let go only once the last writes are done; a close that stops waiting leaves the lock
        // to them (or to closeSync and the end of the process), so another server never takes a folder still written
        let finished = false;
        const done = Promise.all([stopped, flushed, fogged]).then(unlock, unlock).then(() => (finished = true));
        await Promise.race([done, deadline]);
        if (finished) return;
        o.log('Стол закрывается дольше обычного: последние записи на диск ещё идут.');
        // the recording says where it stands before the next scene starts, whatever the disk is still busy with
        play?.close();
      })();
      return closing;
    },
    async resizing(run) {
      walls.hold();
      try {
        return await run();
      } finally {
        followWalls(walls.release());
      }
    },
    floorTaken: (id) => {
      const at = [...w.tokens(), ...[...w.objects()].filter((x) => !x.carrier && !x.wreck)];
      return at.some((x) => walls.floorId(x.p[1]) === id);
    },
    async fitMap(kx, kz, floors = null) {
      if (kx === 1 && kz === 1 && floors === null) return;
      const lift = floors?.lift;
      fitWorld(w, kx, kz, lift);
      for (const id of floors?.gone ?? []) walls.forgetFloor(id);
      if (kx !== 1 || kz !== 1) walls.fitting();
      sketch.fit(kx, kz, lift);
      try {
        play?.fit(kx, kz, lift);
        // the moved figurines on disk at once: a write a little later would keep the old spots as a copy of a later moment
        opened.flushSync();
        await layouts.fitted();
      } catch (e) {
        // the table on screen is right; what was kept of the old size may come back out of place
        o.log(`Копии расстановки не перенесены на новый размер карты: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    flushSync() {
      opened.flushSync();
      keys.flushSync();
      binds.flushSync();
      sound.flushSync();
      relay.flushSync();
      walls.flushSync();
      sketch.flushSync();
      fog.flushSync();
    },
    closeSync() {
      sight.close();
      fog.flushSync();
      walls.flushSync();
      sketch.flushSync();
      opened.closeSync();
      keys.flushSync();
      binds.flushSync();
      sound.flushSync();
      relay.flushSync();
      play?.close();
      assets.close();
      unlock();
    },
    onRoll: (fn) => rolls.onRoll(fn),
    onRollShown: (fn) => rolls.onShown(fn),
    sight,
    fog,
  };
}
