// What the players see past the walls of a 2D map and in a dark one (shared/walls.ts). Each figurine of a player's character that stands
// in the open is an eye; a player sees what the eyes of his characters see, and his page is sent that area alone, never
// the walls. An eye goes with its figurine once the move is over: a figurine dragged about in the hand shows nothing
// new on its way. What a character saw is remembered by the character, and with the open doors of the scene it lives in
// campaign/walls/<scene>.json: no edit of the map goes there, and none of it goes into map.json.

import path from 'node:path';
import type { Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { MapWall } from '../shared/map2d.ts';
import type { Character, Id, Token, Vec2, Vec3 } from '../shared/model.ts';
import type { DoorView, FileProblem, KnownWalls, Notice, WallsView } from '../shared/protocol.ts';
import { owns } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { beside, bitOf, blocking, clearWay, facing, freeStep, gapTo, holding, joined, knownPieces, markSeen, refitSeen, seenArea, seenBytes, seenGrid, seesPast } from '../shared/walls.ts';
import type { Piece, SeenGrid, Seg } from '../shared/walls.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';

/** How near a player's figurine stands to a door it opens, metres: a step past the next cell. */
export const DOOR_REACH = 3;
/** The looks taken along a straight move, the end not counted: one about every metre, never more than this. */
const LOOKS = 10;

/** On a dark map, where a look shows little, a long move has more of them. */
const DARK_LOOKS = 40;

/** How many cells off the entry a free spot is looked for. */
const ROOM = 3;

/** The map as far as sight and the way go. */
export interface WallMap {
  walls: readonly MapWall[];
  w: number;
  h: number;
  /** As in map.json: the walls let the players' figurines through; where the players' new figurines come onto the map. */
  pass?: boolean;
  entry?: Vec2;
  /** How far an eye sees, metres; absent: any far. */
  sight?: number;
  /** The side of a cell, metres: how far apart figurines that come together stand. */
  step?: number;
}

/** campaign/walls/<scene>.json. */
interface WallsFile {
  scene: string;
  /** The size of the map the cells of `seen` lie on, metres. */
  w: number;
  h: number;
  cols: number;
  rows: number;
  /** The open doors. */
  open: string[];
  /** What each character saw, as `WallsView.seen` has it. */
  seen: Record<Id, string>;
}

/** What of the map a viewer ever saw: a bit for each cell of the grid. Another array whenever it may be otherwise. */
export interface KnownMap { grid: SeenGrid; w: number; h: number; bits: Uint8Array }

export type WallsKept = Omit<WallsFile, 'scene'>;

export interface Walls {
  /** The map on the table, at the start and whenever it was read anew; true when somebody sees otherwise now. */
  setMap(m: WallMap | null): boolean;
  /** The map and what stands on it change their size together: until `release` a map read and a figurine moved wait. */
  hold(): void;
  /** True when somebody sees otherwise now. */
  release(): boolean;
  /** The next map is the same picture at another size: what was seen goes with the picture. */
  fitting(): void;
  /** Whether something stops the sight: walls, or the dark. */
  active(): boolean;
  /** Whether a player's figurine is stopped on its way through these points. */
  stops(way: readonly Vec2[]): boolean;
  /** Whether there are walls that hold the actor's figurines. */
  holds(a: Actor): boolean;
  /**
   * Where a figurine a player puts down stands: by the entry of the map, else, where walls hold, by a figurine of his.
   * 'any': wherever the page asks; null: nowhere, the GM puts it. `taken`: where figurines stand.
   */
  entrance(a: Actor, taken: readonly Vec2[]): Vec2 | 'any' | null;
  /** Every eye where its figurine stands now, but those of the figurines in a hand; true when somebody sees otherwise. */
  follow(inHand: ReadonlySet<Id>, went?: ReadonlyMap<Id, readonly Vec2[]>): boolean;
  /** Whether no eye of the viewer sees a figurine or a thing at `p`; false for the GM and on a map with neither walls nor dark. */
  unseen(a: Actor, p: Vec3): boolean;
  /** `as`: the GM looks with the characters of one player, by his `nameKey`; the doors stay the GM's. */
  view(a: Actor, as?: string): WallsView | null;
  /** The part of the map the viewer knows, now and before; null for the GM and on a map with neither walls nor dark. */
  known(a: Actor): KnownMap | null;
  /**
   * The walls the viewer knows, for a page that raises them: the pieces beside what his characters ever saw and the fog
   * drawn by hand leaves open, a closed secret door among the walls. The GM gets them all.
   */
  parts(a: Actor): KnownWalls;
  door(id: string): MapWall | null;
  /** Whether an eye of the player sees the door and stands by it. */
  byDoor(a: Actor, id: string): boolean;
  /** False when it stood so already. */
  setDoor(id: string, open: boolean): boolean;
  /** What the characters saw before is forgotten. */
  forget(): void;
  /** The open doors and what each character saw, for the start of a session. */
  keep(): WallsKept;
  /** Puts them back; on a map of another size nothing seen is left. */
  restore(k: WallsKept): void;
  problems(): FileProblem[];
  onProblems(fn: () => void): void;
  flush(): Promise<void>;
  flushSync(): void;
}

/** `front`: the walls it has before it. */
interface Eye { char: Id; owner: string; at: Vec2; ver: number; area: Vec2[]; front: Seg[] }

/** `fog`: the fog drawn by hand the view was made under. */
interface Viewer { eyes: Eye[]; view: WallsView | null; fog: number; bits: Uint8Array; asked: Map<string, boolean> }

const encode = (bits: Uint8Array): string => Buffer.from(bits.buffer, bits.byteOffset, bits.byteLength).toString('base64');

export function readWalls(raw: Record<string, unknown>, scene: string): Result<WallsFile> {
  const bad = (at: string, msg: string): Result<WallsFile> => ({ ok: false, issues: [{ path: at, code: 'type', msg, level: 'error' }] });
  const { w, h, cols, rows, open, seen } = raw;
  const size = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= LIMITS.world;
  if (!size(w) || !size(h) || !size(cols) || !size(rows) || cols * rows > 100_000) return bad('', 'ожидались размеры карты w, h, cols и rows');
  if (!Array.isArray(open) || open.some((x) => typeof x !== 'string')) return bad('/open', 'open — список открытых дверей');
  if (typeof seen !== 'object' || seen === null || Object.values(seen).some((x) => typeof x !== 'string')) return bad('/seen', 'seen — что видел каждый персонаж');
  return { ok: true, value: { scene, w, h, cols, rows, open: open as string[], seen: seen as Record<Id, string> }, warnings: [] };
}

export async function openWalls(o: {
  scene: string;
  env: StoreEnv;
  world: { tokens(): Iterable<Token>; char(id: Id): Character | undefined };
  /** The fog drawn by hand: a door under it is no door for a player. `rev`: another number when it changed. */
  fog: { rev(): number; closed(x: number, z: number): boolean };
  onNotice(n: Notice): void;
}): Promise<Walls> {
  const { file } = await openOwned<WallsFile>({
    file: path.join(o.env.campaignDir, 'walls', `${o.scene}.json`), maxBytes: LIMITS.fileBytes.walls, collection: 'walls', id: o.scene, backups: false,
    parse: (raw) => readWalls(raw, o.scene), print: (v) => `${JSON.stringify({ v: 1, ...v }, null, 2)}\n`,
    empty: () => ({ scene: o.scene, w: 1, h: 1, cols: 1, rows: 1, open: [], seen: {} }), minGapMs: 1000,
  }, o.env, o.onNotice);
  const kept = file.get();
  let size = { w: kept.w, h: kept.h };
  let grid: SeenGrid = { cols: kept.cols, rows: kept.rows };
  const open = new Set(kept.open);
  const seen = new Map<Id, Uint8Array>();
  const remember = (saw: Readonly<Record<Id, string>>): void => {
    for (const [id, text] of Object.entries(saw)) {
      const bits = new Uint8Array(seenBytes(grid));
      bits.set(Buffer.from(text, 'base64').subarray(0, bits.length));
      seen.set(id, bits);
    }
  };
  remember(kept.seen);

  let walls: readonly MapWall[] = [];
  let segs: Seg[] = [];
  /** What holds the players' figurines; empty when the walls let them through. */
  let bars: Seg[] = [];
  /** Whether a wall or the dark stops the sight: a map with a fence alone shows as one without walls. */
  let sighted = false;
  let rules: Omit<WallMap, 'walls'> = { w: 0, h: 0 };
  /** How far an eye sees, metres. */
  const range = (): number => rules.sight ?? Infinity;
  /** Another one whenever the walls or the doors changed: every eye looks again. */
  let ver = 0;
  /** The walls beside the points asked of, till the walls or the doors change. */
  const nearOf = new Map<string, Seg[]>();
  let fitted = false;
  /** While the size of the map changes: the last map read meanwhile. */
  let held: { map?: WallMap | null } | null = null;
  /** Whose what was seen is: a character without a figurine may go to another player too. */
  let owners = '';
  const eyes = new Map<Id, Eye>();
  /** By viewer, until somebody sees otherwise: his eyes, his view, the points asked of. */
  const viewers = new Map<string, Viewer>();

  const state = (): WallsKept => ({
    ...size, ...grid, open: [...open].sort(),
    seen: Object.fromEntries([...seen].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, bits]) => [id, encode(bits)])),
  });
  const save = (): void => void file.set({ scene: o.scene, ...state() });
  const look = (): void => {
    segs = blocking(walls, open);
    bars = rules.pass ? [] : holding(walls, open);
    nearOf.clear();
    ver++;
  };
  const mark = (char: Id, area: readonly Vec2[]): boolean => {
    let bits = seen.get(char);
    if (bits === undefined) seen.set(char, (bits = new Uint8Array(seenBytes(grid))));
    return markSeen(bits, grid, size.w, size.h, area);
  };

  /** Where the figurine was on its way from one spot to another: the points of its path, or of the straight line. */
  function way(t: Token, from: Vec2, to: Vec2): Vec2[] {
    const points = t.path ? t.path.segs.flatMap((s) => s.points.map((p): Vec2 => [p[0], p[2]])) : [from, to];
    // a figurine put through a wall by hand saw nothing between
    if (!t.path && !clearWay(facing(segs, from[0], from[1]), from[0], from[1], to[0], to[1])) return [];
    const legs = points.slice(1).map((p, i) => ({ a: points[i], b: p, len: Math.hypot(p[0] - points[i][0], p[1] - points[i][1]) }));
    const whole = legs.reduce((n, l) => n + l.len, 0);
    const enough = Math.max(LOOKS, Math.min(DARK_LOOKS, Math.ceil((whole * 2) / range())));
    const looks = Math.min(enough, Math.ceil(whole) - 1);
    const out: Vec2[] = [];
    for (let i = 1; i <= looks; i++) {
      let left = (whole * i) / (looks + 1);
      const leg = legs.find((l) => (left <= l.len ? true : ((left -= l.len), false)));
      if (leg) out.push([leg.a[0] + ((leg.b[0] - leg.a[0]) * left) / leg.len, leg.a[1] + ((leg.b[1] - leg.a[1]) * left) / leg.len]);
    }
    return out;
  }

  const viewerOf = (a: Actor): Viewer => {
    const key = a.role === 'player' ? `p:${a.key}` : a.role;
    let v = viewers.get(key);
    if (v === undefined) {
      const mine = [...eyes.values()].filter((e) => {
        const c = o.world.char(e.char);
        // the GM looks with every player at once
        return c !== undefined && (a.role === 'gm' || owns(a, c));
      });
      viewers.set(key, (v = { eyes: mine, view: null, fog: 0, bits: new Uint8Array(), asked: new Map() }));
    }
    return v;
  };
  const doorOf = (id: string): MapWall | null => walls.find((w) => w.door === id) ?? null;
  /** Whether an eye sees the door itself, whichever way it stands: its middle, past every other wall. */
  const seesDoor = (e: Eye, d: MapWall): boolean => gapTo({ ax: d.a[0], az: d.a[1], bx: d.b[0], bz: d.b[1] }, e.at[0], e.at[1]) <= range() && clearWay(e.front, e.at[0], e.at[1], (d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2, d.door);
  const owned = (): string => [...seen.keys()].map((id) => `${id}:${o.world.char(id)?.owner ?? ''}`).join('|');
  const underFog = (d: MapWall): boolean => o.fog.closed((d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2);
  const near = (key: string, x: number, z: number): Seg[] => {
    let list = nearOf.get(key);
    if (list === undefined) {
      if (nearOf.size >= 2_000) nearOf.clear();
      nearOf.set(key, (list = beside(segs, x, z)));
    }
    return list;
  };

  /** The walls and the ways through them, those along one line joined; as of `ver`. */
  let whole: { ver: number; high: Piece[]; low: Piece[]; doors: Piece[] } | null = null;
  /** What the viewer ever saw, as of now. */
  const viewerSeen = (a: Actor): Viewer => {
    api.view(a);
    return viewerOf(a);
  };

  const api: Walls = {
    setMap(m) {
      if (held !== null) {
        held.map = m;
        return false;
      }
      const was = walls;
      const next = m?.walls ?? [];
      const { walls: _, ...rest } = m ?? { walls: [], w: 0, h: 0 };
      const { entry, sight } = rules;
      rules = rest;
      const looks = next.some((w) => !w.low) || rest.sight !== undefined;
      const resized = m !== null && looks && (m.w !== size.w || m.h !== size.h);
      if (m !== null && resized) {
        const now = seenGrid(m.w, m.h);
        // moved with the picture, a spot keeps its share of the map; otherwise it keeps its metres
        const [kx, kz] = fitted ? [1, 1] : [m.w / size.w, m.h / size.h];
        for (const [id, bits] of seen) seen.set(id, refitSeen(bits, grid, now, kx, kz));
        size = { w: m.w, h: m.h };
        grid = now;
      }
      fitted = false;
      if (!resized && rest.sight === sight && JSON.stringify(next) === JSON.stringify(was)) {
        look();
        // a player without a figurine is told whether there is a way in
        if (JSON.stringify(rest.entry) === JSON.stringify(entry)) return false;
        viewers.clear();
        return true;
      }
      walls = next;
      sighted = looks;
      const doors = new Set(walls.map((w) => w.door));
      for (const id of [...open]) if (next.length > 0 && !doors.has(id)) open.delete(id);
      if (!looks) eyes.clear();
      viewers.clear();
      look();
      if (resized) save();
      return true;
    },
    hold() {
      held ??= {};
    },
    release() {
      const map = held?.map;
      held = null;
      const otherwise = map !== undefined && api.setMap(map);
      fitted = false;
      return otherwise;
    },
    fitting() {
      fitted = true;
    },
    active: () => sighted,
    holds: (a) => a.role !== 'gm' && bars.length > 0,
    stops: (way) => way.some((p, i) => i > 0 && !freeStep(bars, way[i - 1], p)),
    entrance(a, taken) {
      const from = rules.entry ?? ((bars.length === 0 && rules.sight === undefined) || !sighted ? null : viewerOf(a).eyes[0]?.at);
      if (from === null) return 'any';
      if (from === undefined) return null;
      const step = rules.step ?? 1.5;
      const spots: Vec2[] = [];
      for (let x = -ROOM; x <= ROOM; x++) for (let z = -ROOM; z <= ROOM; z++) spots.push([x, z]);
      const free = spots.sort((p, q) => Math.hypot(...p) - Math.hypot(...q)).map(([x, z]): Vec2 => [from[0] + x * step, from[1] + z * step])
        .find((p) => p[0] >= 0 && p[1] >= 0 && p[0] <= rules.w && p[1] <= rules.h && freeStep(bars, from, p)
          && taken.every((t) => Math.hypot(t[0] - p[0], t[1] - p[1]) > step * 0.6));
      return free ?? from;
    },
    follow(inHand, went) {
      if (!sighted || held !== null) return false;
      let changed = owned() !== owners;
      let news = false;
      const gone = new Set(eyes.keys());
      for (const t of o.world.tokens()) {
        const c = o.world.char(t.char);
        if (t.hidden || c === undefined || !c.owner) continue;
        gone.delete(t.id);
        const was = eyes.get(t.id);
        const at: Vec2 = was !== undefined && inHand.has(t.id) ? was.at : [t.p[0], t.p[2]];
        const same = was !== undefined && was.char === t.char && was.at[0] === at[0] && was.at[1] === at[1] && was.ver === ver;
        if (same && was.owner === c.owner) continue;
        changed = true;
        if (same) {
          was.owner = c.owner;
          continue;
        }
        if (was !== undefined && was.char === t.char && was.ver === ver) {
          for (const p of went?.get(t.id) ?? way(t, was.at, at)) if (mark(t.char, seenArea(segs, p, size.w, size.h, range()))) news = true;
        }
        const area = seenArea(segs, at, size.w, size.h, range());
        if (mark(t.char, area)) news = true;
        eyes.set(t.id, { char: t.char, owner: c.owner, at, ver, area, front: facing(segs, at[0], at[1]) });
      }
      for (const id of gone) {
        eyes.delete(id);
        changed = true;
      }
      if (changed) {
        viewers.clear();
        owners = owned();
      }
      if (news) save();
      return changed;
    },
    unseen(a, p) {
      if (a.role === 'gm' || !sighted) return false;
      const v = viewerOf(a);
      const key = `${p[0]},${p[2]}`;
      let hidden = v.asked.get(key);
      if (hidden === undefined) {
        // a drag asks of every frame's point
        if (v.asked.size >= 2_000) v.asked.clear();
        const body = near(key, p[0], p[2]);
        hidden = !v.eyes.some((e) => seesPast(e.front, body, e.at, p[0], p[2], range()));
        v.asked.set(key, hidden);
      }
      return hidden;
    },
    view(a, as) {
      if (!sighted) return null;
      if (a.role === 'gm' && as !== undefined) {
        const { areas, seen: saw } = api.view({ role: 'player', name: as, key: as })!;
        return { areas, seen: saw, doors: api.view(a)!.doors };
      }
      const v = viewerOf(a);
      const fog = a.role === 'gm' ? 0 : o.fog.rev();
      if (v.view !== null && v.fog === fog) return v.view;
      v.fog = fog;
      const bits = new Uint8Array(seenBytes(grid));
      // what the character saw stays its player's while its figurine is off the table
      for (const [id, own] of seen) {
        const c = o.world.char(id);
        if (c === undefined || !(a.role === 'gm' ? c.owner : owns(a, c))) continue;
        for (let i = 0; i < bits.length; i++) bits[i] |= own[i];
      }
      const doors: DoorView[] = [];
      for (const d of walls) {
        if (d.door === undefined || (a.role !== 'gm' && ((d.secret && !open.has(d.door)) || underFog(d) || !v.eyes.some((e) => seesDoor(e, d))))) continue;
        doors.push({ id: d.door, a: d.a, b: d.b, open: open.has(d.door), ...(d.gm ? { gm: true } : {}), ...(d.secret && a.role === 'gm' ? { secret: true } : {}) });
      }
      v.bits = bits;
      v.view = { areas: v.eyes.map((e) => e.area), seen: { ...grid, bits: encode(bits) }, doors, ...(a.role === 'player' && v.eyes.length === 0 && rules.entry ? { enter: true as const } : {}) };
      return v.view;
    },
    known: (a) => (a.role === 'gm' || api.view(a) === null ? null : { grid, ...size, bits: viewerOf(a).bits }),
    parts(a) {
      const gm = a.role === 'gm';
      const { bits } = viewerSeen(a);
      const shown = (x: number, z: number): boolean => {
        if (gm) return true;
        if (x < 0 || z < 0 || x > rules.w || z > rules.h || o.fog.closed(x, z)) return false;
        if (!sighted) return true;
        const col = Math.min(grid.cols - 1, Math.floor((x / size.w) * grid.cols));
        const row = Math.min(grid.rows - 1, Math.floor((z / size.h) * grid.rows));
        return bitOf(bits, row * grid.cols + col);
      };
      const step = sighted ? Math.max(size.w / grid.cols, size.h / grid.rows) : 0.25;
      const flat = (list: readonly Piece[]): number[] => list.flatMap((p) => (gm ? [p] : knownPieces(p, step, shown)))
        .flatMap((p) => [...p.a, ...p.b].map((v) => Math.round(v * 1000) / 1000));
      if (whole?.ver !== ver) {
        const door = (w: MapWall): boolean => w.door !== undefined && !(w.secret && !open.has(w.door));
        whole = {
          ver, high: joined(walls.filter((w) => !w.low && !door(w))), low: joined(walls.filter((w) => w.low)),
          doors: walls.filter(door).map(({ a: from, b: to }) => ({ a: from, b: to })),
        };
      }
      const doors = whole.doors.filter((d) => gm || knownPieces(d, step, shown).length > 0);
      return { walls: flat(whole.high), low: flat(whole.low), doors: doors.flatMap((d) => [...d.a, ...d.b]) };
    },
    door: doorOf,
    byDoor(a, id) {
      const d = doorOf(id);
      if (d === null) return false;
      const seg: Seg = { ax: d.a[0], az: d.a[1], bx: d.b[0], bz: d.b[1] };
      return viewerOf(a).eyes.some((e) => gapTo(seg, e.at[0], e.at[1]) <= DOOR_REACH && seesDoor(e, d));
    },
    setDoor(id, on) {
      if (open.has(id) === on) return false;
      if (on) open.add(id);
      else open.delete(id);
      look();
      viewers.clear();
      save();
      return true;
    },
    forget() {
      seen.clear();
      for (const e of eyes.values()) mark(e.char, e.area);
      viewers.clear();
      save();
    },
    keep: state,
    restore(k) {
      open.clear();
      for (const id of k.open) if (doorOf(id) !== null) open.add(id);
      seen.clear();
      if (k.w === size.w && k.h === size.h && k.cols === grid.cols && k.rows === grid.rows) remember(k.seen);
      eyes.clear();
      viewers.clear();
      look();
      save();
    },
    problems: () => file.problems(),
    onProblems: (fn) => file.onProblems(fn),
    flush: () => file.flush(),
    flushSync: () => file.flushSync(),
  };
  return api;
}
