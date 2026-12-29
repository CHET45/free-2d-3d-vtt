// The shapes the parts of the table share: what a socket carries, what `createTableServer` (session.ts) takes and gives.

import type { Proxies } from './rate.ts';
import type http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Server, Socket } from 'socket.io';
import type { SchemaHooks } from '../shared/hooks.ts';
import type { Lang } from '../shared/i18n.ts';
import type { PlayerKey } from '../shared/model.ts';
import type { ClientEvents, FileProblem, PlayersLink, Requests, ServerEvents, Traveller } from '../shared/protocol.ts';
import type { Actor } from '../shared/view.ts';
import type { Assets } from './assets.ts';
import type { ChronicleCarry } from './chronicle.ts';
import type { Fog } from './fog.ts';
import type { Layouts } from './layouts.ts';
import type { Fit } from './map-fit.ts';
import type { Print } from './name-binds.ts';
import type { Want } from './name-door.ts';
import type { PlaySessions } from './play-session.ts';
import type { Pass } from './player-keys.ts';
import type { Bucket } from './request-spec.ts';
import type { RollListener, Timers } from './rolls.ts';
import type { SightStore } from './sight.ts';
import type { LockProbe } from './store/lock.ts';
import type { TvAnswer } from './tv-door.ts';
import type { WallMap } from './walls.ts';

export interface SocketData {
  actor: Actor;
  /** The digest of the personal key this page joined with (server/player-keys.ts); never the key itself. */
  pass?: Pass;
  /** The roster by which this page was last found to stand (server/identity.ts `stands`). */
  stood?: readonly PlayerKey[];
  /** The digest of the browser's secret, by which a typed name knows it (server/name-binds.ts). */
  print?: Print;
  /** The page came from the home network or this computer (rate.ts `atHome`), not from the internet. */
  home?: true;
  /** The key of this page's link was sent to it, and it has not said yet that it has it (server/identity.ts). */
  owed?: true;
  /** The key of the name whose binds hold this browser already. */
  bound?: string;
  /** The name this page waits for the GM under (server/name-door.ts). */
  want?: Want;
  /** While it waits it asked to watch (`door:watch`), or it watched before it asked for the name: it is told what a watcher is. */
  watches?: true;
  /** A page older than PROTOCOL_REFUSAL: it gets its snapshot, which turns it stale, and every packet it sends is refused. */
  outdated?: boolean;
  /** The GM showed this page something and has not taken it off: it may be up there though the page took another name since. */
  picture?: true;
  since: number;
  /** Server clock when the last packet of any kind (a pong included) came in. */
  heard: number;
  buckets: Record<Bucket, { tokens: number; at: number }>;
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
  /** A television's page at `/tv` asks for its code, or whether the GM typed it (tv-door.ts); null: a page of another site. */
  tvAsk(req: IncomingMessage, body: unknown): TvAnswer | null;
  /** The pictures and models of the campaign, and their removal (server/storage.ts). */
  readonly assets: Pick<Assets, 'list' | 'drop' | 'ingest'>;
  /** Earlier arrangements of the scene on the table. */
  readonly layouts: Layouts;
  /** The 2D map on the table was read anew: its walls and its size, for what the players see. */
  mapRead(m: WallMap): void;
  /** The file of the session record being written now, or null: «Место на диске» never takes that session (storage.ts). */
  recording(): string | null;
  /**
   * The 2D map on the table was saved: the pages ask for it at once. `players`: something they get of it changed, too;
   * without it only the GM's pages hear, or a player would know that the GM has just written something for himself.
   */
  sceneSaved(players: boolean): void;
  /**
   * The table goes to another scene: every page is told before the links are cut. `title`: for the GM's pages alone.
   * `campaign`: another campaign opens in place of this one, and there is no title.
   */
  leaving(title: string, campaign?: boolean): void;
  /** Who goes along to another scene, for the `party` of its server. */
  party(): Traveller[];
  /** `sceneProblems` answers something else now: the GM's pages get the list anew. */
  problemsChanged(): void;
  /** The table itself has just written or removed these campaign files for the GM (`abilities/bless.json`): no notice of each. */
  filesGiven(files: readonly string[]): void;
  /** Russian lines for the console: counts, each problem with file and first issue, reveals still shown. */
  report(): string[];
  /** Stops accepting and writes everything, in at most about 3 s. */
  close(): Promise<void>;
  /** The 2D map or the level has another size, turn or floors: what stands on it keeps its spot of it (map-fit.ts). */
  fitMap(fit: Fit): Promise<void>;
  /** Whether a figurine or a thing stands on a floor over the 2D map. */
  floorTaken(id: string): boolean;
  /** Runs the change of the map's size: until it is over nobody looks round on a map half changed. */
  resizing<T>(run: () => Promise<T>): Promise<T>;
  /** Writes what is waiting, synchronously, and keeps serving: after an error nobody caught. */
  flushSync(): void;
  /** After a close: some of the table was written nowhere. */
  unsaved(): boolean;
  /** Writes what waits; then a file, relative to the campaign, that takes no write, or null. */
  stuck(): Promise<string | null>;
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
  /** The longest a file waits between two writes (`StoreEnv.maxGapMs`): a durable request answers after its files are written. */
  gapMs?: number;
  /** Of the lock of the campaign folder. */
  lock?: LockProbe;
}

export interface TableOptions {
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
  /** The GM changed the language of the table: the server's window goes over to it (tools/run.mjs). */
  onLang?(lang: Lang): void;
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
  /** The name of another scene as it is now; null when it is gone. Absent: a scene is called by its id. */
  titleOf?(scene: string): string | null;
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
  /** The players' figurines that come along from the scene before (server/party.ts). */
  party?: Traveller[];
  /** Where a level is entered, world metres, if its file says so; null: only its pages find it. */
  entrance?(): import('../shared/model.ts').Vec3 | null;
  /** The port it will listen on, for the lock of the campaign folder (store/lock.ts). */
  port?: number;
  /** And the address, when it listens on one alone. */
  host?: string;
  /** The mark of the tools/run.mjs above this server, for the same lock. */
  run?: string;
  /** Another server took the campaign folder: this table has written its last and told the GM; its process is to end. */
  lost?(): void;
  /** The origin of the public site in front of the server (server.mjs publicOrigin): GM pages from it are this server's. */
  publicOrigin?: string;
  /** The addresses of a proxy in front of the server (--proxy): X-Forwarded-For is believed from them (rate.ts addressOf). */
  proxies?: Proxies | null;
}
