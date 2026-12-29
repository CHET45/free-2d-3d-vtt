// What the players see past the walls of a 2D map and in a dark one (shared/walls.ts). Each figurine of a player's character that stands
// in the open is an eye; a player sees what the eyes of his characters see, and his page is sent that area alone, never
// the walls. An eye goes with its figurine once the move is over: a figurine dragged about in the hand shows nothing
// new on its way. What a character saw is remembered by the character, and with the open doors of the scene it lives in
// campaign/walls/<scene>.json: no edit of the map goes there, and none of it goes into map.json. The figurines it met are
// remembered there too, each as it looked when it was last seen.
//
// A map may have floors above it (shared/map2d.ts), each with walls of its own; what stands on which its height says. An
// eye sees its own floor alone, and a player hears of a floor once a character of his has been there or the GM showed it.
//
// In the dark (`Map2d.sight`, at night alone when `dark` says so) an eye has a range, its own by the sheet when that is
// farther, and past it sees what is lit: the rule of shared/dark.ts, as in the 3D scenes (server/fog.ts). `placeLamps`
// gathers what burns before anybody looks: the lamps of the map and the things with the behaviour «Свет»; one in a hand
// burns where its bearer's eye is, so it stays with the eye while a hand drags the figurine.

import path from 'node:path';
import type { Result } from '../shared/issue.ts';
import { isDark, ownRange, within } from '../shared/dark.ts';
import { LIMITS } from '../shared/limits.ts';
import { cellsOf, freeSpot } from '../shared/map-cells.ts';
import { FLOOR_GAP, FLOOR_SLACK, floorAt, playersPlaces, smallOf, STAIRS_REACH } from '../shared/map2d.ts';
import type { FloorsView, FloorView, MapLamp, MapWall, StairEnd } from '../shared/map2d.ts';
import { faceNumber } from '../shared/encounter.ts';
import { nameKey } from '../shared/ids.ts';
import type { Character, Id, SceneObject, SceneTime, Token, Vec2, Vec3 } from '../shared/model.ts';
import { basesOf, objectPoseAt, readerOf } from '../shared/objects/carry.ts';
import type { DoorView, FileProblem, KnownWalls, Notice, WallsView } from '../shared/protocol.ts';
import { looksThrough, tokenHidden, viewerKey } from '../shared/view.ts';
import type { Actor, KnownFigure, TokenWorld } from '../shared/view.ts';
import { beside, bitOf, blocking, bodyOf, clearWay, common, facing, freeStep, gapTo, holding, joined, knownPieces, litArea, mapEdge, markSeen, refitSeen, seenArea, seenBytes, seenGrid, seesPast, softRuns } from '../shared/walls.ts';
import type { Area, Body, Piece, SeenGrid, Seg } from '../shared/walls.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';

/** How near a player's figurine stands to a door it opens, metres: a step past the next cell. */
export const DOOR_REACH = 3;
/** The looks taken along a straight move, the end not counted: one about every metre, never more than this. */
const LOOKS = 10;

/** On a dark map, where a look shows little, a long move has more of them. */
const DARK_LOOKS = 40;

/** A flat map has no pieces a scene built. */
const NO_BASES = basesOf({ origin: [0, 0, 0], frames: new Map() });

/** How far off a wall a figurine comes out by the stairs, in cells. */
const WALL_ROOM = 0.25;

/** How many cells off the entry a free spot is looked for. */
const ROOM = 3;

/** A floor above the map, as far as sight and the way go. */
export interface WallFloor {
  id: string;
  y: number;
  walls: readonly MapWall[];
  /** What its pages get; the players' without the GM's own places. */
  view?: Omit<FloorView, 'id' | 'y'>;
}

/** Stairs, a place of the map. */
export interface WallStairs {
  id: string;
  /** The floor they are on; null: the map itself. */
  floor: string | null;
  at: Vec2;
  to: StairEnd;
  /** The GM's own: no player goes by them. */
  gm?: true;
}

/** The map as far as sight and the way go. */
export interface WallMap {
  walls: readonly MapWall[];
  w: number;
  h: number;
  /** As in map.json: the walls let the players' figurines through; where the players' new figurines come onto the map. */
  pass?: boolean;
  entry?: Vec2;
  /** How far an eye sees by itself where it is dark, metres; absent: any far. */
  sight?: number;
  /** Dark at night alone; absent: with `sight` always. */
  dark?: 'night';
  /** What burns on the map for good, of every floor. */
  lamps?: ReadonlyArray<MapLamp & { floor: string | null }>;
  /** The side of a cell, metres: how far apart figurines that come together stand. */
  step?: number;
  /** Where the cells start, metres. */
  offset?: Vec2;
  /** Of every floor. */
  stairs?: readonly WallStairs[];
  /** The name of the map itself among its floors. */
  ground?: string;
  /** The lowest first. */
  floors?: readonly WallFloor[];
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
  /** The same of the floors above, by the floor: a character listed there has been on it. */
  floors?: Record<string, Record<Id, string>>;
  /** The floors the GM showed to everybody. */
  shown?: string[];
  /** The figurines each character met, by its id and theirs, and when it last saw them, ms. */
  met?: Record<Id, Record<Id, KnownFigure & { at: number }>>;
}

/** What of a floor of the map a viewer ever saw: a bit for each cell of the grid. Another array whenever it may be otherwise. */
export interface KnownMap { grid: SeenGrid; w: number; h: number; bits: Uint8Array }

/** Whether a spot lies in a cell the viewer saw. */
export function knows(k: KnownMap, x: number, z: number): boolean {
  const { cols, rows } = k.grid;
  const col = Math.min(cols - 1, Math.max(0, Math.floor((x / k.w) * cols)));
  const row = Math.min(rows - 1, Math.max(0, Math.floor((z / k.h) * rows)));
  return bitOf(k.bits, row * cols + col);
}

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
  /** Whether something may be out of sight: behind walls, in the dark, on another floor. */
  active(): boolean;
  /** Whether there is a memory of the map to keep: also by day on a map that is dark at night. */
  keeps(): boolean;
  /** Whether a player's figurine is stopped on its way through these points; it goes to no other floor by itself. */
  stops(way: readonly Vec3[]): boolean;
  /**
   * Whether a hand gets from one spot to who or what (`t:<id>`, `o:<id>`) stands at another: on the same floor, no wall
   * that stops the sight between; over a low one it gets.
   */
  arm(from: Vec3, to: Vec3, key: string): boolean;
  /** Whether a spot is on the map; everywhere without one. */
  within(p: Vec3): boolean;
  /** Whether there is anything that holds the actor's figurines. */
  holds(a: Actor): boolean;
  /**
   * Where a figurine a player puts down stands: by the entry of the map, else, where walls hold, by a figurine of his.
   * 'any': wherever the page asks; null: nowhere, the GM puts it. `taken`: where figurines stand.
   */
  entrance(a: Actor, taken: readonly Vec3[]): Vec3 | 'any' | null;
  /**
   * Where a figurine of the player `a` that covers `cells` cells a side stands when the GM brings the party: as `entrance`
   * has it, on a free cell of the same room; the middle of a map without walls and entry. null: nowhere.
   */
  arrival(a: Actor, cells: number, taken: ReadonlyArray<{ p: Vec3; cells: number }>): Vec3 | null;
  /** Every eye where its figurine stands now, but those of the figurines in a hand; true when somebody sees otherwise. */
  follow(inHand: ReadonlySet<Id>, went?: ReadonlyMap<Id, readonly Vec3[]>): boolean;
  /**
   * Whether no eye of the viewer sees a figurine or a thing at `p`; false for the GM. On a map with neither walls nor
   * dark everything is seen but what stands on a floor the viewer has not heard of. `key`: who or what stands there
   * (`t:<id>`, `o:<id>`); one that burns, or holds what burns, is lit wherever it is.
   */
  unseen(a: Actor, p: Vec3, key?: string): boolean;
  /**
   * After every change was sent: each character remembers how the figurines it sees look now, and forgets those off the
   * table. `only`: one figurine moved in a hand.
   */
  meet(only?: Id): void;
  /** How the viewer's characters last saw a figurine; null for one they never saw, and on a map open to the sight. */
  lastSeen(a: Actor, token: Id): KnownFigure | null;
  /** `as`: the GM looks with the characters of one player, by his `nameKey`; the doors stay the GM's. */
  view(a: Actor, as?: string): WallsView | null;
  /** The part of a floor the viewer knows, now and before; null: all of it. `floor`: its place, 0 the map itself. */
  known(a: Actor, floor: number): KnownMap | null;
  /** The place of the floor a height is on, 0 the map itself. */
  floorOf(y: number): number;
  /** Its id; null: the map itself. */
  floorId(y: number): string | null;
  /**
   * A spot a player asks for, at a height that tells him nothing: as high as he says over a floor he knows of, else on it;
   * whether a floor he does not know of is there makes no difference. `from`: on the floor of that spot alone.
   */
  settle(a: Actor, p: Vec3, from?: Vec3): Vec3;
  /** The floor is off the map for good: what was seen of it is forgotten, and whether the GM showed it. */
  forgetFloor(id: string): void;
  /** Whether the viewer knows of the floor a height is on. */
  knows(a: Actor, y: number): boolean;
  /** The floors above the viewer knows of; null: none. */
  floors(a: Actor): FloorsView | null;
  /** The GM shows a floor to everybody, or takes it back from those who have not been there; false: it stood so, or there is none. */
  show(floor: string, on: boolean): boolean;
  /**
   * The walls the viewer knows, for a page that raises them: the pieces beside what his characters ever saw and the fog
   * drawn by hand leaves open, a closed secret door among the walls. The GM gets them all. `floor`: of a floor above.
   */
  parts(a: Actor, floor?: string): KnownWalls;
  door(id: string): MapWall | null;
  /** Whether an eye of the player sees the door and stands by it. */
  byDoor(a: Actor, id: string): boolean;
  /**
   * Where a figurine that covers `cells` cells a side and stands at `from` comes out by the stairs of that id, off those
   * that stand there. A player's own feet bring it to them: 'far' when it is not by them on their floor, or a wall is
   * between; 'none': there are no such stairs, or none he may know of,
   * those on a part of the map he never saw too. The GM takes any figurine there.
   */
  climb(a: Actor, id: string, from: Vec3, cells: number, taken: ReadonlyArray<{ p: Vec3; cells: number }>): Vec3 | 'none' | 'far';
  /** False when it stood so already. */
  setDoor(id: string, open: boolean): boolean;
  /** What the characters saw before is forgotten, and whom they met. */
  forget(): void;
  /** The open doors, what each character saw and whom it met, for the start of a session. */
  keep(): WallsKept;
  /** Puts them back; on a map of another size nothing seen is left. */
  restore(k: WallsKept): void;
  problems(): FileProblem[];
  onProblems(fn: () => void): void;
  flush(): Promise<void>;
  /** The last try to write what was seen failed, and it still waits. */
  stuck(): boolean;
  flushSync(): void;
}

/** Something that burns, on its floor. */
interface Burning {
  on: Storey;
  at: Vec2;
  r: number;
  /** The walls before it. */
  front: Seg[];
  /** What it lights. */
  area: Area;
}

/**
 * `on`: the floor it stands on; `front`: the walls it has before it; `range`: how far it sees by itself, metres. In the
 * dark: `far`, all that no wall hides from it, once a lamp asks; `lit`, what it sees of the light of each lamp.
 */
interface Eye {
  char: Id; owner: string; on: Storey; at: Vec2; ver: number; area: Area; front: Seg[]; asked: Map<string, boolean>;
  range: number; far: Area | null; lit: Map<Burning, Area[]>;
}

/** A floor with its walls as they stand now. */
interface Storey {
  /** Null: the map itself. */
  id: string | null;
  y: number;
  walls: readonly MapWall[];
  segs: Seg[];
  /** What holds the players' figurines; empty when the walls let them through. */
  bars: Seg[];
  /** The walls beside the points asked of, till the walls or the doors change. */
  near: Map<string, Seg[]>;
  /** Whether a lamp lights a spot asked of, till a lamp, a wall or a door changes. */
  lit: Map<string, boolean>;
  /** The cells some lamp lights; null till somebody asks, 'none' without a lamp. */
  glow: Uint8Array | 'none' | null;
  /** The walls and the ways through them, those along one line joined; null till somebody asks. */
  whole: { high: Piece[]; low: Piece[]; doors: Piece[] } | null;
}
const storeyOf = (id: string | null, y: number, walls: readonly MapWall[]): Storey => ({ id, y, walls, segs: [], bars: [], near: new Map(), lit: new Map(), glow: null, whole: null });
/** The floor of the map itself among those a character saw. */
const GROUND = '';

/** `fog`: the fog drawn by hand the view was made under; `bits`: by the floor's place. */
interface Viewer { eyes: Eye[]; view: WallsView | null; fog: number; bits: Uint8Array[]; knows: Set<Storey> }

/** Of a floor the viewer has not heard of. */
const NOTHING: KnownMap = { grid: { cols: 1, rows: 1 }, w: 1, h: 1, bits: new Uint8Array(1) };

/** `text`: the name, the look and the portrait, as JSON: compared at every change, read when it is told. */
interface Met { at: number; text: string }

const isFigure = (v: unknown): v is KnownFigure & { at: number } => {
  const f = v as Partial<KnownFigure & { at: number }> | null;
  return typeof f === 'object' && f !== null && typeof f.at === 'number' && typeof f.name === 'string' && typeof f.look === 'object' && f.look !== null
    && (f.portrait === null || typeof f.portrait === 'string') && (f.n === undefined || typeof f.n === 'number');
};

const encode = (bits: Uint8Array): string => Buffer.from(bits.buffer, bits.byteOffset, bits.byteLength).toString('base64');

export function readWalls(raw: Record<string, unknown>, scene: string): Result<WallsFile> {
  const bad = (at: string, msg: string): Result<WallsFile> => ({ ok: false, issues: [{ path: at, code: 'type', msg, level: 'error' }] });
  const { w, h, cols, rows, open, seen, floors, shown, met } = raw;
  const texts = (v: unknown): v is Record<string, string> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string');
  const size = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= LIMITS.world;
  if (!size(w) || !size(h) || !size(cols) || !size(rows) || cols * rows > 100_000) return bad('', 'ожидались размеры карты w, h, cols и rows');
  if (!Array.isArray(open) || open.some((x) => typeof x !== 'string')) return bad('/open', 'open — список открытых дверей');
  if (!texts(seen)) return bad('/seen', 'seen — что видел каждый персонаж');
  if (floors !== undefined && (typeof floors !== 'object' || floors === null || Array.isArray(floors) || !Object.values(floors).every(texts))) return bad('/floors', 'floors — что видел каждый персонаж на каждом этаже');
  if (shown !== undefined && (!Array.isArray(shown) || shown.some((x) => typeof x !== 'string'))) return bad('/shown', 'shown — этажи, показанные всем');
  const whole = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (met !== undefined && (!whole(met) || !Object.values(met).every((m) => whole(m) && Object.values(m).every(isFigure)))) return bad('/met', 'met — кого встречал каждый персонаж');
  return { ok: true, value: {
    scene, w, h, cols, rows, open: open as string[], seen, ...(floors ? { floors: floors as Record<string, Record<Id, string>> } : {}), ...(shown ? { shown: shown as string[] } : {}),
    ...(met ? { met: met as WallsFile['met'] } : {}),
  }, warnings: [] };
}

export async function openWalls(o: {
  scene: string;
  env: StoreEnv;
  world: TokenWorld & { tokens(): Iterable<Token>; char(id: Id): Character | undefined; objects(): Iterable<SceneObject>; object(id: Id): SceneObject | undefined };
  /** The time of day the GM chose. */
  light(): SceneTime | undefined;
  /** The fog drawn by hand: a door under it is no door for a player. `rev`: another number when it changed. */
  fog: { rev(): number; closed(x: number, z: number): boolean };
  onNotice(n: Notice): void;
}): Promise<Walls> {
  const { file } = await openOwned<WallsFile>({
    file: path.join(o.env.campaignDir, 'walls', `${o.scene}.json`), maxBytes: LIMITS.fileBytes.walls, collection: 'walls', id: o.scene, backups: true,
    parse: (raw) => readWalls(raw, o.scene), print: (v) => `${JSON.stringify({ v: 1, ...v }, null, 2)}\n`,
    empty: () => ({ scene: o.scene, w: 1, h: 1, cols: 1, rows: 1, open: [], seen: {} }), minGapMs: 1000,
  }, o.env, o.onNotice);
  const kept = file.get();
  let size = { w: kept.w, h: kept.h };
  let grid: SeenGrid = { cols: kept.cols, rows: kept.rows };
  const open = new Set(kept.open);
  const shown = new Set(kept.shown);
  /** By the floor, then by the character; those of a floor a file edited by hand left out wait here for it to come back. */
  const seen = new Map<string, Map<Id, Uint8Array>>();
  const seenOn = (floor: string): Map<Id, Uint8Array> => {
    let on = seen.get(floor);
    if (on === undefined) seen.set(floor, (on = new Map()));
    return on;
  };
  const remember = (k: Pick<WallsFile, 'seen' | 'floors'>): void => {
    for (const [floor, saw] of [[GROUND, k.seen] as const, ...Object.entries(k.floors ?? {})]) {
      for (const [id, text] of Object.entries(saw)) {
        const bits = new Uint8Array(seenBytes(grid));
        bits.set(Buffer.from(text, 'base64').subarray(0, bits.length));
        seenOn(floor).set(id, bits);
      }
    }
  };
  remember(kept);
  /** By the character, then by the figurine. */
  const met = new Map<Id, Map<Id, Met>>();
  const recall = (k: Pick<WallsFile, 'met'>): void => {
    for (const [id, list] of Object.entries(k.met ?? {})) {
      met.set(id, new Map(Object.entries(list).map(([token, { at: when, name, look: looks, portrait, n }]) => [token, { at: when, text: JSON.stringify({ name, look: looks, portrait, n }) }])));
    }
  };
  recall(kept);

  /** The map itself, and the floors above it. */
  let storeys: Storey[] = [storeyOf(null, 0, [])];
  /** Whether a wall or the dark stops the sight: a map with a fence alone shows as one without walls. */
  let sighted = false;
  let rules: Omit<WallMap, 'walls' | 'floors'> = { w: 0, h: 0 };
  const tall = (): boolean => storeys.length > 1;
  const at = (y: number): Storey => storeys[floorAt(storeys.slice(1), y)];
  /** What the pages get of each floor above. */
  let views = new Map<string, NonNullable<WallFloor['view']>>();
  /** How far one sees now in the dark, metres; null while it is not dark. */
  let dark: number | null = null;
  /** A flat map is no night by itself: it is dark at night once the GM sets the night. */
  const darkNow = (): number | null =>
    (rules.sight !== undefined && isDark({ when: rules.dark ?? 'always', range: rules.sight }, o.light(), undefined) ? rules.sight : null);
  /** What burns now, and what names it all. */
  let lamps: Burning[] = [];
  let lampsKey = '';
  /** The figurines with a burning thing in the hand: how far it lights, and where. */
  let bearers = new Map<Id, { r: number; on: Storey; at: Vec2 }>();
  /** The things that burn. */
  let burns = new Set<Id>();
  /** Another one whenever the walls or the doors changed: every eye looks again. */
  let ver = 0;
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
    seen: printed(GROUND),
    ...([...seen].some(([floor, on]) => floor !== GROUND && on.size > 0) ? { floors: Object.fromEntries([...seen].filter(([floor, on]) => floor !== GROUND && on.size > 0).sort(byName).map(([floor]) => [floor, printed(floor)])) } : {}),
    ...(shown.size > 0 ? { shown: [...shown].sort() } : {}),
    ...([...met.values()].some((list) => list.size > 0) ? { met: Object.fromEntries([...met].filter(([, list]) => list.size > 0).sort(byName).map(([id, list]) =>
      [id, Object.fromEntries([...list].sort(byName).map(([token, m]) => [token, { at: m.at, ...JSON.parse(m.text) as KnownFigure }]))])) } : {}),
  });
  const byName = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number => (a < b ? -1 : 1);
  const printed = (floor: string): Record<Id, string> => Object.fromEntries([...seen.get(floor) ?? []].sort(byName).map(([id, bits]) => [id, encode(bits)]));
  const save = (): void => void file.set({ scene: o.scene, ...state() });
  const look = (): void => {
    for (const s of storeys) {
      s.segs = blocking(s.walls, open);
      s.bars = rules.pass ? [] : holding(s.walls, open);
      s.near.clear();
      s.whole = null;
    }
    lampsKey = '';
    ver++;
  };
  /** An empty area says only that the character has been on the floor. */
  const mark = (char: Id, on: Storey, area: readonly Vec2[]): boolean => {
    const saw = seenOn(on.id ?? GROUND);
    let bits = saw.get(char);
    const first = bits === undefined;
    if (bits === undefined) saw.set(char, (bits = new Uint8Array(seenBytes(grid))));
    return (area.length > 0 && markSeen(bits, grid, size.w, size.h, area)) || first;
  };
  /** What an eye there sees by itself; nothing to work out on a map open to the sight. */
  const areaOf = (on: Storey, p: Vec2, range: number): Area => (sighted ? litArea(on.segs, p, size.w, size.h, range) : { pts: [], soft: [] });
  /** The cells of the floor some lamp lights. */
  const glowOf = (on: Storey): Uint8Array | null => {
    if (on.glow === null) {
      const here = lamps.filter((l) => l.on === on);
      const bits = new Uint8Array(seenBytes(grid));
      for (const l of here) markSeen(bits, grid, size.w, size.h, l.area.pts);
      on.glow = here.length > 0 ? bits : 'none';
    }
    return on.glow === 'none' ? null : on.glow;
  };
  /** The character saw what an eye there sees: what is near, and what is lit. True when something was new. */
  const lookFrom = (char: Id, on: Storey, p: Vec2, range: number, area = areaOf(on, p, range).pts, far?: Vec2[]): boolean => {
    let news = mark(char, on, area);
    const glow = dark === null ? null : glowOf(on);
    if (glow !== null) news = markSeen(seenOn(on.id ?? GROUND).get(char)!, grid, size.w, size.h, far ?? seenArea(on.segs, p, size.w, size.h), glow) || news;
    return news;
  };
  /** What an eye sees of the light of each lamp; that of a lamp that burns as before is not worked out again. */
  const relight = (e: Eye): void => {
    const was = e.lit;
    e.lit = new Map();
    if (e.range === Infinity) return;
    for (const l of lamps) {
      const gap = Math.hypot(l.at[0] - e.at[0], l.at[1] - e.at[1]);
      // what lies within the range is seen as it is
      if (l.on !== e.on || gap + l.r <= e.range) continue;
      e.lit.set(l, was.get(l) ?? common((e.far ??= litArea(e.on.segs, e.at, size.w, size.h)), l.area));
    }
  };
  const lookAgain = (e: Eye): boolean => lookFrom(e.char, e.on, e.at, e.range, e.area.pts, e.far?.pts);

  /** Whether some lamp of the floor lights a spot: near enough, with a clear line from it. */
  const litAt = (on: Storey) => (x: number, z: number): boolean => {
    const key = `${x},${z}`;
    let is = on.lit.get(key);
    if (is === undefined) {
      if (on.lit.size >= 5_000) on.lit.clear();
      on.lit.set(key, (is = lamps.some((l) => l.on === on && within(l.at, [x, z], l.r) && clearWay(l.front, l.at[0], l.at[1], x, z))));
    }
    return is;
  };

  /**
   * The dark and what burns in it as they are now; true when anything of it changed. What a player is not shown (hidden,
   * or in the hand of a hidden figurine) lights nothing. A lamp in the hand of a figurine that is dragged stays where
   * its eye does: else a hand could light a room, look into it and draw back.
   */
  function placeLamps(inHand: ReadonlySet<Id>): boolean {
    const now = darkNow();
    const turned = now !== dark;
    if (turned) {
      const open = !sighted;
      dark = now;
      sighted = dark !== null || storeys.some((s) => s.walls.some((w) => !w.low));
      // nobody kept what was seen of a map open to the sight: by day it was all of it
      if (open && sighted) for (const t of o.world.tokens()) if (o.world.char(t.char)?.owner && !t.hidden) mark(t.char, at(t.p[1]), [[0, 0], [size.w, 0], [size.w, size.h], [0, size.h]]);
      if (!sighted && !tall()) eyes.clear();
      viewers.clear();
      look();
    }
    const burning: Array<{ on: Storey; at: Vec2; r: number }> = [];
    const hands: typeof bearers = new Map();
    burns = new Set();
    if (dark !== null) {
      for (const l of rules.lamps ?? []) {
        const on = storeys.find((s) => s.id === l.floor);
        if (on !== undefined) burning.push({ on, at: l.at, r: l.r });
      }
      const alight = [...o.world.objects()].filter((x) => x.traits.light?.on === true && !x.hidden && !x.gone && x.wreck === null);
      const read = alight.some((x) => x.carrier?.kind === 'object') ? readerOf({ objects: [...o.world.objects()] }, o.world.tokens(), NO_BASES) : null;
      for (const x of alight) {
        const by = holder(x);
        if (by === 'hidden') continue;
        burns.add(x.id);
        const { r } = x.traits.light!;
        if (by === null) {
          const p = (x.carrier === undefined || read === null ? null : objectPoseAt(read, x, Infinity)?.p) ?? x.p;
          burning.push({ on: at(p[1]), at: [p[0], p[2]], r });
          continue;
        }
        const held = inHand.has(by.id) ? bearers.get(by.id) ?? eyes.get(by.id) : undefined;
        const spot = held ?? { on: at(by.p[1]), at: [by.p[0], by.p[2]] as Vec2 };
        hands.set(by.id, { on: spot.on, at: spot.at, r: Math.max(r, hands.get(by.id)?.r ?? 0) });
      }
    }
    bearers = hands;
    burning.push(...hands.values());
    const key = JSON.stringify([dark, burning.map((l) => [l.on.id, l.at, l.r])]);
    if (key === lampsKey) return turned;
    // after a wall or a door changed the key is empty: every area is of the old walls
    const known = new Map(lampsKey === '' ? [] : lamps.map((l) => [`${l.on.id}|${l.at}|${l.r}`, l]));
    const was = lamps;
    lampsKey = key;
    lamps = burning.map(({ on, at: spot, r }) => known.get(`${on.id}|${spot}|${r}`)
      ?? { on, at: spot, r, front: facing(on.segs, spot[0], spot[1]), area: litArea(on.segs, spot, size.w, size.h, r) });
    for (const s of storeys) {
      s.lit.clear();
      s.glow = null;
    }
    for (const e of eyes.values()) e.asked.clear();
    return turned || was.length + lamps.length > 0;
  }
  /** The figurine that holds a carried thing, itself or on what it carries; null: nobody. 'hidden': it is out of sight. */
  function holder(x: SceneObject): Token | 'hidden' | null {
    let by = x.carrier;
    for (let n = 0; by !== undefined && n < 8; n++) {
      if (by.kind === 'token') {
        const t = o.world.token(by.id);
        return t === undefined || t.hidden ? 'hidden' : t;
      }
      const y = o.world.object(by.id);
      if (y === undefined || y.hidden || y.gone) return 'hidden';
      by = y.carrier;
    }
    return null;
  }
  /** How far a figurine sees by itself now, metres. */
  const rangeOf = (t: Token, c: Character): number => (dark === null ? Infinity : ownRange(dark, c, bearers.get(t.id)?.r));

  /** Where the figurine was on its way from one spot of a floor to another: the points of its path, or of the straight line. */
  function way(t: Token, { segs }: Storey, from: Vec2, to: Vec2, range: number): Vec2[] {
    const points = t.path ? t.path.segs.flatMap((s) => s.points.map((p): Vec2 => [p[0], p[2]])) : [from, to];
    // a figurine put through a wall by hand saw nothing between
    if (!t.path && !clearWay(facing(segs, from[0], from[1]), from[0], from[1], to[0], to[1])) return [];
    const legs = points.slice(1).map((p, i) => ({ a: points[i], b: p, len: Math.hypot(p[0] - points[i][0], p[1] - points[i][1]) }));
    const whole = legs.reduce((n, l) => n + l.len, 0);
    const enough = Math.max(LOOKS, Math.min(DARK_LOOKS, Math.ceil((whole * 2) / range)));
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
    const key = viewerKey(a);
    let v = viewers.get(key);
    if (v === undefined) {
      const mine = [...eyes.values()].filter((e) => {
        const c = o.world.char(e.char);
        // the GM looks with every player at once
        return c !== undefined && (a.role === 'gm' || looksThrough(a, c));
      });
      viewers.set(key, (v = { eyes: mine, view: null, fog: 0, bits: [], knows: new Set(storeys.filter((s) => beenOn(a, s))) }));
    }
    return v;
  };
  /** Whose memory a viewer has: a player that of his characters, the GM and the screen for a television that of all the players'. */
  const remembers = (a: Actor, id: Id): boolean => {
    const c = o.world.char(id);
    return c !== undefined && (a.role === 'gm' ? c.owner !== null && c.owner !== '' : looksThrough(a, c));
  };
  const beenOn = (a: Actor, s: Storey): boolean =>
    s.id === null || a.role === 'gm' || shown.has(s.id) || [...seen.get(s.id)?.keys() ?? []].some((id) => remembers(a, id));
  const doorOn = (id: string): { on: Storey; d: MapWall } | null => {
    for (const on of storeys) {
      const d = on.walls.find((w) => w.door === id);
      if (d !== undefined) return { on, d };
    }
    return null;
  };
  /** Whether an eye sees the door itself, whichever way it stands: its middle, past every other wall. */
  const seesDoor = (e: Eye, on: Storey, d: MapWall): boolean => {
    if (e.on !== on) return false;
    const mid: Vec2 = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
    const side = (p: Vec2): boolean => (d.b[0] - d.a[0]) * (p[1] - d.a[1]) > (d.b[1] - d.a[1]) * (p[0] - d.a[0]);
    // what burns behind a shut door lights its other face
    const shows = (l: Burning): boolean => l.on === on && within(l.at, mid, l.r) && (open.has(d.door!) || side(l.at) === side(e.at))
      && clearWay(l.front, l.at[0], l.at[1], mid[0], mid[1], d.door);
    return (gapTo({ ax: d.a[0], az: d.a[1], bx: d.b[0], bz: d.b[1] }, e.at[0], e.at[1]) <= e.range
      || lamps.some(shows))
      && clearWay(e.front, e.at[0], e.at[1], mid[0], mid[1], d.door);
  };
  const owned = (): string => [...new Set([...seen.values()].flatMap((on) => [...on.keys()]))].map((id) => `${id}:${o.world.char(id)?.owner ?? ''}`).join('|');
  /** The fog drawn by hand lies on the map itself alone. */
  const underFog = (on: Storey, d: MapWall): boolean => on.id === null && o.fog.closed((d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2);
  /** By the cells a side covers, on the grid of this map. */
  const bodies = new Map<number, Body>();
  /** The body of who or what stands there (`t:<id>`, `o:<id>`): a figurine as large as it lies on the grid, a thing small. */
  const bodyAt = (key: string | undefined): Body => {
    const char = key?.startsWith('t:') ? o.world.token(key.slice(2))?.char : undefined;
    const cells = cellsOf(char === undefined ? 1 : o.world.char(char)?.look.scale);
    let body = bodies.get(cells);
    if (body === undefined) bodies.set(cells, (body = bodyOf(cells, rules.step ?? 1.5)));
    return body;
  };
  const near = (on: Storey, key: string, x: number, z: number, r: number): Seg[] => {
    let list = on.near.get(key);
    if (list === undefined) {
      if (on.near.size >= 2_000) on.near.clear();
      on.near.set(key, (list = beside([...on.segs, ...mapEdge(size.w, size.h)], x, z, r)));
    }
    return list;
  };

  /** A figurine or a thing (`t:<id>`, `o:<id>`) that burns itself, or holds what burns. */
  const alight = (key: string | undefined): boolean => key !== undefined && (key.startsWith('t:') ? bearers.has(key.slice(2)) : burns.has(key.slice(2)));
  /** Whether an eye sees who or what stands at `p` of the floor, `key` as in `unseen`. */
  const sees = (e: Eye, on: Storey, p: Vec3, who: string | undefined): boolean => {
    if (e.on !== on) return false;
    const [burning, body] = [alight(who), bodyAt(who)];
    const spot = `${p[0]},${p[2]},${body.r}`;
    const key = burning ? `!${spot}` : spot;
    let seen = e.asked.get(key);
    if (seen === undefined) {
      // a drag asks of every frame's point
      if (e.asked.size >= 2_000) e.asked.clear();
      seen = seesPast(e.front, near(on, spot, p[0], p[2], body.r), e.at, p[0], p[2], burning ? Infinity : e.range, e.range === Infinity ? undefined : litAt(on), body);
      e.asked.set(key, seen);
    }
    return seen;
  };

  /** What the viewer ever saw, as of now. */
  const viewerSeen = (a: Actor): Viewer => {
    api.view(a);
    return viewerOf(a);
  };

  /** The free cell nearest to a spot of a floor, with nothing of `past` between them; the spot itself when there is none. */
  function cellBy(on: Storey, from: Vec2, cells: number, taken: ReadonlyArray<{ p: Vec3; cells: number }>, past: readonly Seg[]): Vec3 {
    const step = rules.step ?? 1.5;
    const there = taken.filter((x) => at(x.p[1]) === on);
    // stairs and an entry are by a wall as a rule: a cell the wall runs through is not the one to come out on
    const [x, z] = freeSpot(...from, { step, offset: rules.offset ?? [0, 0] }, cells, rules.w, rules.h, (px, pz) =>
      freeStep(past, from, [px, pz]) && on.walls.every((k) => gapTo({ ax: k.a[0], az: k.a[1], bx: k.b[0], bz: k.b[1] }, px, pz) >= step * WALL_ROOM)
      && there.every((x) => Math.max(Math.abs(x.p[0] - px), Math.abs(x.p[2] - pz)) > ((x.cells + cells) / 2) * step - 0.01));
    return [x, on.y, z];
  }

  const api: Walls = {
    setMap(m) {
      if (held !== null) {
        held.map = m;
        return false;
      }
      const plan = (list: readonly Storey[]): string => JSON.stringify(list.map((s) => [s.id, s.y, s.walls]));
      const was = plan(storeys);
      const next = [storeyOf(null, 0, m?.walls ?? []), ...(m?.floors ?? []).map((f) => storeyOf(f.id, f.y, f.walls))];
      const { walls: _, floors: _f, ...rest } = m ?? { walls: [], w: 0, h: 0 };
      const { entry, sight, dark: when } = rules;
      const relit = JSON.stringify(rest.lamps) !== JSON.stringify(rules.lamps);
      const told = views;
      views = new Map((m?.floors ?? []).flatMap((f) => (f.view ? [[f.id, f.view] as const] : [])));
      const retold = JSON.stringify([...views]) !== JSON.stringify([...told]);
      rules = rest;
      bodies.clear();
      dark = darkNow();
      const looks = next.some((s) => s.walls.some((w) => !w.low)) || dark !== null;
      const resized = m !== null && (looks || next.length > 1 || rest.sight !== undefined) && (m.w !== size.w || m.h !== size.h);
      if (m !== null && resized) {
        const now = seenGrid(m.w, m.h);
        // moved with the picture, a spot keeps its share of the map; otherwise it keeps its metres
        const [kx, kz] = fitted ? [1, 1] : [m.w / size.w, m.h / size.h];
        for (const on of seen.values()) for (const [id, bits] of on) on.set(id, refitSeen(bits, grid, now, kx, kz));
        size = { w: m.w, h: m.h };
        grid = now;
      }
      fitted = false;
      if (!resized && rest.sight === sight && rest.dark === when && plan(next) === was) {
        look();
        // a player without a figurine is told whether there is a way in, and all of what the floors they know hold
        if (!retold && !relit && JSON.stringify(rest.entry) === JSON.stringify(entry)) return false;
        viewers.clear();
        return true;
      }
      storeys = next;
      sighted = looks;
      const doors = new Set(next.flatMap((s) => s.walls.map((w) => w.door)));
      // a map without a wall may be one half read: its doors wait
      if (next.some((s) => s.walls.length > 0)) for (const id of [...open]) if (!doors.has(id)) open.delete(id);
      if (!looks && next.length === 1) eyes.clear();
      // the figurine of an eye stands where it did; one of a floor taken away is judged anew by its height
      for (const [id, e] of [...eyes]) {
        const on = next.find((s) => s.id === e.on.id);
        if (on === undefined) eyes.delete(id);
        else e.on = on;
      }
      lamps = [];
      bearers.clear();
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
    active: () => sighted || tall(),
    keeps: () => sighted || tall() || rules.sight !== undefined,
    holds: (a) => a.role !== 'gm' && (tall() || storeys[0].bars.length > 0),
    within: (p) => rules.w === 0 || (p[0] >= 0 && p[2] >= 0 && p[0] <= rules.w && p[2] <= rules.h),
    stops: (way) => way.some((p, i) => {
      if (i === 0) return false;
      const on = at(way[i - 1][1]);
      return at(p[1]) !== on || !freeStep(on.bars, [way[i - 1][0], way[i - 1][2]], [p[0], p[2]]);
    }),
    arm(from, to, key) {
      const on = at(from[1]);
      const body = bodyAt(key);
      return at(to[1]) === on && seesPast(facing(on.segs, from[0], from[2]), beside([...on.segs, ...mapEdge(size.w, size.h)], to[0], to[2], body.r), [from[0], from[2]], to[0], to[2], Infinity, undefined, body);
    },
    entrance(a, figures) {
      const free = storeys.every((s) => s.bars.length === 0) && dark === null;
      const eye = viewerOf(a).eyes[0];
      if (rules.entry === undefined && (free || !sighted)) return 'any';
      const from = rules.entry ?? eye?.at;
      if (from === undefined) return null;
      const on = rules.entry ? storeys[0] : eye.on;
      const { bars } = on;
      const taken = figures.filter((p) => at(p[1]) === on).map((p): Vec2 => [p[0], p[2]]);
      const step = rules.step ?? 1.5;
      const spots: Vec2[] = [];
      for (let x = -ROOM; x <= ROOM; x++) for (let z = -ROOM; z <= ROOM; z++) spots.push([x, z]);
      const spot = spots.sort((p, q) => Math.hypot(...p) - Math.hypot(...q)).map(([x, z]): Vec2 => [from[0] + x * step, from[1] + z * step])
        .find((p) => p[0] >= 0 && p[1] >= 0 && p[0] <= rules.w && p[1] <= rules.h && freeStep(bars, from, p)
          && taken.every((t) => Math.hypot(t[0] - p[0], t[1] - p[1]) > step * 0.6));
      const [x, z] = spot ?? from;
      return [x, on.y, z];
    },
    arrival(a, cells, taken) {
      const eye = viewerOf(a).eyes[0];
      const open = !sighted && storeys.every((s) => s.bars.length === 0);
      const from = rules.entry ?? (open ? [rules.w / 2, rules.h / 2] as Vec2 : eye?.at);
      if (from === undefined) return null;
      const on = rules.entry || open ? storeys[0] : eye.on;
      // walls that let the figurines through are walls of another room all the same
      return cellBy(on, from, cells, taken, [...on.segs, ...on.bars]);
    },
    follow(inHand, went) {
      if (held !== null) return false;
      const lit = placeLamps(inHand);
      if (!(sighted || tall())) return lit;
      let changed = owned() !== owners || lit;
      let news = false;
      const gone = new Set(eyes.keys());
      for (const t of o.world.tokens()) {
        const c = o.world.char(t.char);
        if (t.hidden || c === undefined || !c.owner) continue;
        gone.delete(t.id);
        const was = eyes.get(t.id);
        const stays = was !== undefined && inHand.has(t.id);
        const spot: Vec2 = stays ? was.at : [t.p[0], t.p[2]];
        const on = stays ? was.on : at(t.p[1]);
        const range = rangeOf(t, c);
        const same = was !== undefined && was.char === t.char && was.on === on && was.at[0] === spot[0] && was.at[1] === spot[1] && was.ver === ver && was.range === range;
        if (same) {
          if (was.owner !== c.owner) changed = true;
          was.owner = c.owner;
          if (lit) {
            relight(was);
            if (lookAgain(was)) news = true;
          }
          continue;
        }
        changed = true;
        if (was !== undefined && was.char === t.char && was.ver === ver) {
          const on0 = was.on;
          // up or down the stairs there is nothing between
          const looks = went?.get(t.id)?.map((p) => ({ on: at(p[1]), p: [p[0], p[2]] as Vec2 })) ?? (on0 === on && sighted ? way(t, on, was.at, spot, range).map((p) => ({ on, p })) : []);
          for (const l of looks) if (lookFrom(t.char, l.on, l.p, range)) news = true;
        }
        const eye: Eye = {
          char: t.char, owner: c.owner, on, at: spot, ver, range, area: areaOf(on, spot, range), front: sighted ? facing(on.segs, spot[0], spot[1]) : [], asked: new Map(),
          far: null, lit: new Map(),
        };
        relight(eye);
        if (lookAgain(eye)) news = true;
        eyes.set(t.id, eye);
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
    unseen(a, p, key) {
      if (a.role === 'gm' || !(sighted || tall())) return false;
      const v = viewerOf(a);
      const on = at(p[1]);
      if (!v.knows.has(on)) return true;
      if (!sighted) return false;
      return !v.eyes.some((e) => sees(e, on, p, key));
    },
    meet(only) {
      if (!(sighted || tall()) || held !== null) return;
      const now = o.env.clock();
      let news = false;
      for (const t of o.world.tokens()) {
        if (t.hidden || (only !== undefined && t.id !== only)) continue;
        const c = o.world.char(t.char);
        if (c === undefined) continue;
        const on = at(t.p[1]);
        const key = `t:${t.id}`;
        let text = '';
        for (const e of eyes.values()) {
          // where nothing stops the sight a floor is seen whole by whoever knows it
          if (e.char === t.char || (sighted && !sees(e, on, t.p, key))) continue;
          const owner = o.world.char(e.char)?.owner;
          if (!owner) continue;
          const player: Actor = { role: 'player', name: owner, key: nameKey(owner) };
          // the fog drawn by hand, the carrier of the figurine: what its player's page gets decides
          if (api.unseen(player, t.p, key) || tokenHidden(o.world, player, t)) continue;
          text ||= JSON.stringify({ name: t.label ?? c.name, look: c.look, portrait: c.portrait, n: faceNumber(c.name, t.label) ?? undefined } satisfies KnownFigure);
          let list = met.get(e.char);
          if (list === undefined) met.set(e.char, (list = new Map()));
          if (list.get(t.id)?.text !== text) news = true;
          list.set(t.id, { at: now, text });
        }
      }
      if (only === undefined) {
        for (const [id, list] of met) {
          if (o.world.char(id) === undefined) news = met.delete(id) || news;
          else for (const token of [...list.keys()]) if (o.world.token(token) === undefined) news = list.delete(token) || news;
        }
      }
      if (news) save();
    },
    lastSeen(a, token) {
      if (a.role === 'gm' || !(sighted || tall())) return null;
      let best: Met | undefined;
      for (const [id, list] of met) {
        const m = list.get(token);
        if (m !== undefined && remembers(a, id) && (best === undefined || m.at > best.at)) best = m;
      }
      return best === undefined ? null : JSON.parse(best.text) as KnownFigure;
    },
    view(a, as) {
      if (!sighted) return null;
      if (a.role === 'gm' && as !== undefined) {
        const { areas, fade, seen: saw, floors } = api.view({ role: 'player', name: as, key: as })!;
        return { areas, ...(fade ? { fade } : {}), seen: saw, doors: api.view(a)!.doors, ...(floors ? { floors } : {}) };
      }
      const v = viewerOf(a);
      const fog = a.role === 'gm' ? 0 : o.fog.rev();
      if (v.view !== null && v.fog === fog) return v.view;
      v.fog = fog;
      // what the character saw stays its player's while its figurine is off the table
      v.bits = storeys.map((s) => {
        const bits = new Uint8Array(seenBytes(grid));
        for (const [id, own] of seen.get(s.id ?? GROUND) ?? []) if (remembers(a, id)) for (let i = 0; i < bits.length; i++) bits[i] |= own[i];
        return bits;
      });
      const doors: DoorView[] = [];
      for (const on of storeys) {
        for (const d of on.walls) {
          if (d.door === undefined || (a.role !== 'gm' && ((d.secret && !open.has(d.door)) || underFog(on, d) || !v.eyes.some((e) => seesDoor(e, on, d))))) continue;
          doors.push({ id: d.door, a: d.a, b: d.b, open: open.has(d.door), ...(d.gm ? { gm: true } : {}), ...(d.secret && a.role === 'gm' ? { secret: true } : {}), ...(on.id !== null ? { floor: on.id } : {}) });
        }
      }
      const of = (s: Storey, i: number): Pick<WallsView, 'areas' | 'fade' | 'seen'> => {
        const areas = v.eyes.filter((e) => e.on === s).flatMap((e) => [e.area, ...[...e.lit.values()].flat()]);
        return { areas: areas.map((x) => x.pts), ...(dark === null ? {} : { fade: areas.map((x) => softRuns(x.soft)) }), seen: { ...grid, bits: encode(v.bits[i]) } };
      };
      const above = storeys.flatMap((s, i) => (s.id !== null && v.knows.has(s) ? [{ id: s.id, ...of(s, i) }] : []));
      v.view = { ...of(storeys[0], 0), doors, ...(above.length > 0 ? { floors: above } : {}), ...(a.role === 'player' && v.eyes.length === 0 && rules.entry ? { enter: true as const } : {}) };
      return v.view;
    },
    known(a, floor) {
      if (a.role === 'gm') return null;
      const v = viewerSeen(a);
      const on = storeys[floor];
      if (on === undefined || !v.knows.has(on)) return NOTHING;
      return sighted ? { grid, ...size, bits: v.bits[floor] } : null;
    },
    floorOf: (y) => storeys.indexOf(at(y)),
    floorId: (y) => at(y).id,
    settle(a, p, from) {
      if (a.role === 'gm') return p;
      const known = storeys.filter((s) => viewerOf(a).knows.has(s));
      const on = from === undefined ? known[floorAt(known.slice(1), p[1])] : at(from[1]);
      const up = p[1] - on.y;
      return up >= -FLOOR_SLACK && up < FLOOR_GAP - FLOOR_SLACK ? p : [p[0], on.y, p[2]];
    },
    forgetFloor(id) {
      if (!seen.delete(id) && !shown.has(id)) return;
      shown.delete(id);
      viewers.clear();
      save();
    },
    knows: (a, y) => viewerOf(a).knows.has(at(y)),
    floors(a) {
      const { knows } = viewerOf(a);
      const gm = a.role === 'gm';
      const floors = storeys.flatMap((s): FloorView[] => {
        const v = s.id === null || !knows.has(s) ? undefined : views.get(s.id);
        if (s.id === null || v === undefined) return [];
        const { small: _, ...open } = v;
        return [{ ...(gm ? v : { ...open, image: smallOf(v), places: playersPlaces(v.places, s.y, storeys) }), id: s.id, y: s.y }];
      });
      if (floors.length === 0) return null;
      return { ...(rules.ground ? { ground: rules.ground } : {}), floors, ...(gm ? { shown: [...shown].filter((id) => views.has(id)) } : {}) };
    },
    show(floor, on) {
      if (shown.has(floor) === on || !storeys.some((s) => s.id === floor)) return false;
      if (on) shown.add(floor);
      else shown.delete(floor);
      viewers.clear();
      save();
      return true;
    },
    parts(a, floor) {
      const gm = a.role === 'gm';
      const v = viewerSeen(a);
      const on = floor === undefined ? storeys[0] : storeys.find((s) => s.id === floor);
      if (on === undefined || !v.knows.has(on)) return { walls: [], low: [], doors: [] };
      const bits = v.bits[storeys.indexOf(on)];
      const shown = (x: number, z: number): boolean => {
        if (gm) return true;
        if (x < 0 || z < 0 || x > rules.w || z > rules.h || (on.id === null && o.fog.closed(x, z))) return false;
        if (!sighted) return true;
        const col = Math.min(grid.cols - 1, Math.floor((x / size.w) * grid.cols));
        const row = Math.min(grid.rows - 1, Math.floor((z / size.h) * grid.rows));
        return bitOf(bits, row * grid.cols + col);
      };
      const step = sighted ? Math.max(size.w / grid.cols, size.h / grid.rows) : 0.25;
      const flat = (list: readonly Piece[]): number[] => list.flatMap((p) => (gm ? [p] : knownPieces(p, step, shown)))
        .flatMap((p) => [...p.a, ...p.b].map((v) => Math.round(v * 1000) / 1000));
      const door = (w: MapWall): boolean => w.door !== undefined && !(w.secret && !open.has(w.door));
      const whole = on.whole ??= {
        high: joined(on.walls.filter((w) => !w.low && !door(w))), low: joined(on.walls.filter((w) => w.low)),
        doors: on.walls.filter(door).map(({ a: from, b: to }) => ({ a: from, b: to })),
      };
      const doors = whole.doors.filter((d) => gm || knownPieces(d, step, shown).length > 0);
      return { walls: flat(whole.high), low: flat(whole.low), doors: doors.flatMap((d) => [...d.a, ...d.b]) };
    },
    door: (id) => doorOn(id)?.d ?? null,
    byDoor(a, id) {
      const found = doorOn(id);
      if (found === null) return false;
      const { on, d } = found;
      const seg: Seg = { ax: d.a[0], az: d.a[1], bx: d.b[0], bz: d.b[1] };
      return viewerOf(a).eyes.some((e) => gapTo(seg, e.at[0], e.at[1]) <= DOOR_REACH && seesDoor(e, on, d));
    },
    climb(a, id, from, cells, taken) {
      const s = rules.stairs?.find((x) => x.id === id);
      const on = s && storeys.find((x) => x.id === s.floor);
      const to = s && storeys.find((x) => x.id === s.to.floor);
      if (s === undefined || on === undefined || to === undefined) return 'none';
      if (a.role !== 'gm') {
        if (s.gm || !viewerOf(a).knows.has(on) || (on.id === null && o.fog.closed(...s.at))) return 'none';
        const feet: Vec2 = [from[0], from[2]];
        if (at(from[1]) !== on || Math.hypot(feet[0] - s.at[0], feet[1] - s.at[1]) > STAIRS_REACH || !freeStep(on.bars, feet, s.at) || !freeStep(on.segs, feet, s.at)) {
          const map = api.known(a, storeys.indexOf(on));
          return map === null || knows(map, ...s.at) ? 'far' : 'none';
        }
      }
      return cellBy(to, s.to.at, cells, taken, to.bars);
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
      met.clear();
      for (const e of eyes.values()) lookAgain(e);
      viewers.clear();
      save();
    },
    keep: state,
    restore(k) {
      open.clear();
      for (const id of k.open) if (doorOn(id) !== null) open.add(id);
      shown.clear();
      for (const id of k.shown ?? []) shown.add(id);
      seen.clear();
      if (k.w === size.w && k.h === size.h && k.cols === grid.cols && k.rows === grid.rows) remember(k);
      met.clear();
      recall(k);
      eyes.clear();
      viewers.clear();
      look();
      save();
    },
    problems: () => file.problems(),
    onProblems: (fn) => file.onProblems(fn),
    flush: () => file.flush(),
    stuck: () => file.unsaved() && file.stuck() !== null,
    flushSync: () => file.flushSync(),
  };
  return api;
}
