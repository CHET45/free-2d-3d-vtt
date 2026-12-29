// What a page may ask and how often: the roles, the rate and the file of every request, and the scene relay's events.
// The gate (gate.ts) reads it before every packet.

import type { Requests } from '../shared/protocol.ts';
import type { Actor } from '../shared/view.ts';

export type RateClass = 'move' | 'drop' | 'path' | 'edit' | 'cast' | 'list' | 'rename' | 'ticket' | 'time' | 'roll' | 'say' | 'give';

/** A bucket of a page: one of each class, one of everything it sends, one of its repeats. */
export type Bucket = RateClass | 'any' | 'again';

export const RATES: Record<Bucket, { perSec: number; burst: number }> = {
  any: { perSec: 60, burst: 120 },
  /**
   * A request sent again under the id of one already taken (gate.ts): it costs an answer out of memory, and a page whose
   * link came back sends all it had on its way at once. Past this bucket a repeat is counted as a new request is.
   */
  again: { perSec: 5, burst: 20 },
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
  /** Things handed over: each is a line for three screens, and an inventory is given away by hand, not by a loop. */
  give: { perSec: 1.2, burst: 5 },
};

export type Role = Actor['role'];
const GM: readonly Role[] = ['gm'];
const TABLE: readonly Role[] = ['gm', 'player'];

/** Complete by type: a request without a line fails tsc. */
export const REQUEST_SPEC: { [E in keyof Requests]: { roles: ReadonlyArray<Role>; rate: RateClass; durable: boolean } } = {
  'session:control': { roles: GM, rate: 'edit', durable: true },
  'rename': { roles: ['player', 'spectator'], rate: 'rename', durable: true },
  // of a page that does not wait it changes nothing (name-door.ts `see`)
  'door:watch': { roles: ['player', 'spectator'], rate: 'rename', durable: false },
  'players:set': { roles: GM, rate: 'edit', durable: true },
  'tv:set': { roles: GM, rate: 'edit', durable: true },
  'tv:connect': { roles: GM, rate: 'edit', durable: true },
  'player:admit': { roles: GM, rate: 'edit', durable: false },
  'char:create': { roles: TABLE, rate: 'edit', durable: true },
  'char:patch': { roles: TABLE, rate: 'edit', durable: true },
  'item:give': { roles: TABLE, rate: 'give', durable: true },
  'item:back': { roles: GM, rate: 'edit', durable: true },
  'char:claim': { roles: TABLE, rate: 'edit', durable: true },
  'char:release': { roles: TABLE, rate: 'edit', durable: true },
  'char:delete': { roles: GM, rate: 'edit', durable: true },
  'char:removed': { roles: GM, rate: 'edit', durable: false },
  'char:restore': { roles: GM, rate: 'edit', durable: true },
  'token:add': { roles: TABLE, rate: 'edit', durable: true },
  'token:move': { roles: TABLE, rate: 'move', durable: false },
  'token:patch': { roles: TABLE, rate: 'edit', durable: true },
  'token:remove': { roles: TABLE, rate: 'edit', durable: true },
  'encounter:save': { roles: GM, rate: 'edit', durable: true },
  'encounter:set': { roles: GM, rate: 'edit', durable: true },
  'encounter:place': { roles: GM, rate: 'edit', durable: true },
  'party:land': { roles: TABLE, rate: 'edit', durable: true },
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
  'cast:saves': { roles: GM, rate: 'edit', durable: false },
  'campaign:patch': { roles: GM, rate: 'edit', durable: true },
  'file:resolve': { roles: GM, rate: 'edit', durable: true },
  // a player passes the turn of his own figurine and nothing else, the GM's helper one turn or round after another (server/ops.ts turnSet)
  'turn:set': { roles: TABLE, rate: 'edit', durable: true },
  // a player handles the things «Созидание» made for his characters (server/object-ops.ts `playerRefusal`)
  'object:set': { roles: TABLE, rate: 'edit', durable: true },
  'object:lib': { roles: GM, rate: 'edit', durable: false },
  'construct': { roles: TABLE, rate: 'cast', durable: true },
  'construct:list': { roles: TABLE, rate: 'list', durable: false },
  'stash:take': { roles: TABLE, rate: 'cast', durable: true },
  'make': { roles: TABLE, rate: 'cast', durable: true },
  'roll': { roles: TABLE, rate: 'roll', durable: false },
  'roll:landed': { roles: TABLE, rate: 'edit', durable: false },
  'roll:ask': { roles: GM, rate: 'edit', durable: false },
  'roll:unask': { roles: GM, rate: 'edit', durable: false },
  'chronicle:places': { roles: GM, rate: 'edit', durable: false },
  'say': { roles: TABLE, rate: 'say', durable: false },
  'journal:service': { roles: GM, rate: 'edit', durable: false },
  'picture:show': { roles: GM, rate: 'edit', durable: false },
  'picture:hide': { roles: GM, rate: 'edit', durable: false },
  'picture:forget': { roles: GM, rate: 'edit', durable: false },
  'picture:deck': { roles: GM, rate: 'edit', durable: false },
  // of the players the GM's helper alone (server/handlers/sound.ts)
  'sound:play': { roles: TABLE, rate: 'edit', durable: false },
  'sound:set': { roles: TABLE, rate: 'edit', durable: false },
  'sound:stop': { roles: TABLE, rate: 'edit', durable: false },
  'sound:list': { roles: GM, rate: 'edit', durable: false },
  'sound:next': { roles: GM, rate: 'edit', durable: false },
  'sound:mark': { roles: GM, rate: 'edit', durable: false },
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
  'undo:step': { roles: GM, rate: 'edit', durable: true },
};

/**
 * Requests whose changes the chronicle does not read off the world before and after. A move writes its own line when the
 * drag ends; the rest change nothing of the table, or change it from disk.
 */
export const UNCOMPARED: ReadonlySet<keyof Requests> = new Set<keyof Requests>([
  'session:control', 'players:set', 'tv:set', 'tv:connect', 'player:admit', 'door:watch',
  // a deleted character is read off its copy first; the handler reads its line itself, as the next ones do
  'char:removed', 'char:restore',
  // the journal says that a thing goes back before the sheets do
  'item:back',
  // «Созидание», a take from a stash and a make read their lines off themselves
  'token:move', 'asset:ticket', 'asset:list', 'object:lib', 'construct', 'construct:list', 'stash:take', 'make', 'file:resolve', 'chronicle:places', 'cast:saves', 'roll:ask', 'roll:unask', 'say', 'journal:service', 'picture:show', 'picture:hide', 'picture:forget', 'picture:deck',
  'sound:play', 'sound:set', 'sound:stop', 'sound:list', 'sound:next', 'sound:mark',
  'sight:check', 'sight:put', 'sight:get', 'sight:drop', 'sight:frames', 'fog:eyes', 'fog:dir', 'fog:reset', 'fog:crossed',
  // the fog drawn by hand writes its own line, the op as the screens got it
  'mask:set',
  // only a mark of the GM's on the figurines; one put down writes its lines as `token:add` does
  'encounter:save', 'encounter:set',
  'door:set', 'walls:forget', 'walls:as', 'floor:show', 'stairs:go', 'walls:parts', 'sketch:draw', 'sketch:erase', 'sketch:clear',
]);

/**
 * Requests that only read or write files of their own and touch nothing of the table: they go beside the lane, or
 * everybody's moves would wait until a folder of some hundred files is read. Each keeps its own order (library.ts `run`).
 */
export const BESIDE: ReadonlySet<keyof Requests> = new Set<keyof Requests>(['object:lib', 'char:removed']);

/**
 * Requests that take something of the library. Its files are read before the request goes into the lane, where it finds
 * them read (`Library.ready`): reading them there, a request would hold everybody's moves.
 */
export const OF_LIBRARY: ReadonlySet<keyof Requests> = new Set<keyof Requests>(['construct', 'construct:list', 'make', 'stash:take']);

/**
 * What a player may not ask while the GM holds the table on pause (`Settings.paused`): figurines, casts, doors, stairs,
 * things, the end of a turn. Taking a figurine off is in it, or off and on again would be a move.
 */
export const HELD_BY_PAUSE: ReadonlySet<keyof Requests> = new Set<keyof Requests>([
  'token:add', 'token:move', 'token:remove', 'party:land', 'stairs:go', 'cast', 'construct', 'make', 'stash:take', 'object:set', 'door:set', 'turn:set',
]);

/** The scene relay's events: `mark` keeps its own interval, the GM's events count against the 'any' bucket only. */
export const LEGACY: Record<string, { roles: ReadonlyArray<Role>; rate: RateClass | null }> = {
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
