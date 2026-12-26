// The map of a 2D scene, `scenes/<scene>/map.json`: one picture laid on the floor, its width in metres, the grid, the
// named places and the walls that stop sight. Read the same by the server (server/map2d.ts), the build and the 2D page. Coordinates are metres
// from the top-left corner of the picture, x to the right, z down; the height of the map comes from the picture's
// proportions (`mapHeight`).

import type { Issue } from './issue.ts';
import { LIMITS } from './limits.ts';

export interface MapGrid {
  /** The side of a cell, metres. */
  step: number;
  /** Where the lines start, metres from the top-left corner (each part below one step). */
  offset: [number, number];
  /** Drawn on the map (the GM's switch «Сетка» overrides it for everyone). */
  show: boolean;
  /** A dragged figurine lands in the middle of a cell (Alt: free). */
  snap: boolean;
}

export interface MapPlace {
  id: string;
  name: string;
  /** What a character sees there: player-facing, no mechanics. */
  note: string;
  /** Metres from the top-left corner. */
  at: [number, number];
  /** The GM's own: the server gives it to his page alone (`playersMap`). */
  gm?: true;
  /** Stairs: where a figurine that stands by them comes out. */
  to?: StairEnd;
  /** What a player is told instead of `to`, which would name a floor he may not know of; never in map.json. */
  stairs?: Stairs;
}

/** The other end of stairs. */
export interface StairEnd {
  /** Null: the map itself. */
  floor: string | null;
  at: [number, number];
}
export type Stairs = 'up' | 'down';

/** A straight wall no one sees past (shared/walls.ts) and no player's figurine goes through, or a door in one. Metres from the top-left corner. */
export interface MapWall {
  a: [number, number];
  b: [number, number];
  /** A door by its id: it stops sight only while it is closed. */
  door?: string;
  /** A door the GM alone opens and closes. */
  gm?: true;
  /** A secret door, always the GM's: while it is closed no player is told of it, there is a wall (server/walls.ts). */
  secret?: true;
  /** A low wall, a fence or a counter: it stops a figurine, not the sight. Never a door. */
  low?: true;
}

/** What burns on the map for good: a lamp, a hearth. In the dark the characters see what it lights; the picture shows it, nothing else does. */
export interface MapLamp {
  /** Metres from the top-left corner. */
  at: [number, number];
  /** How far it lights, metres. */
  r: number;
}

/**
 * A floor above the map itself, which is the lowest one: another picture of the same width laid at the height `y`. A
 * figurine, a thing or a line of the pencil is on a floor by its own height alone (`floorAt`).
 */
export interface MapFloor {
  id: string;
  name: string;
  /** Metres above the lowest floor. */
  y: number;
  image: string;
  places: MapPlace[];
  walls?: MapWall[];
  lamps?: MapLamp[];
  /** Where the figurines the GM or the stairs bring up come onto it, metres. */
  entry?: [number, number];
}

export interface Map2d {
  v: 1;
  /** The picture's file name beside map.json. */
  image: string;
  /** Metres. */
  width: number;
  grid: MapGrid;
  places: MapPlace[];
  /** Absent on a map without walls: there everybody sees everything the fog drawn by hand leaves open. */
  walls?: MapWall[];
  /** The walls stop the sight alone: the players' figurines go through them. */
  pass?: true;
  /** Where the figurines the players put down themselves come onto the map, metres. */
  entry?: [number, number];
  /** A dark place: how far from himself a character sees, metres; farther he sees what is lit. Absent: as far as the walls let him. */
  sight?: number;
  /** It is dark at night alone (`Settings.light`). Absent: a map with `sight` is always dark. */
  dark?: 'night';
  /** Of the map itself; those of a floor above are its own. */
  lamps?: MapLamp[];
  /** How high the walls stand in the 3D view, metres. Absent: `WALL_HIGH`. */
  wallHeight?: number;
  /** The lowest floor's name; told only on a map with more of them. */
  ground?: string;
  /** The floors above, the lowest first. */
  floors?: MapFloor[];
}

/** An earlier state of the map, out of the backups of its file (`GET /gm/api/scenes/versions`); `at`: when it was replaced, ms. */
export interface MapVersion {
  at: number;
  map: Map2d;
  picture: { w: number; h: number };
  /** The pictures of `map.floors`, one for one. */
  floors?: Array<{ w: number; h: number }>;
}

/** A floor above the map as a page gets it once its viewer knows of it: no walls and nothing of the GM's own. */
export interface FloorView extends FloorPicture { id: string; name: string; y: number; places: MapPlace[] }

/** The floors above the map a viewer knows of, the lowest first. */
export interface FloorsView {
  /** The lowest floor's own name. */
  ground?: string;
  floors: FloorView[];
  /** Those the GM showed to everybody; for the GM alone. */
  shown?: string[];
}

/** The picture of a floor above the map: its address and its size in pixels; `small`: as in `ScenePage`. */
export interface FloorPicture { image: string; picture: { w: number; h: number }; small?: string }

/** What `GET /scene/map.json` answers: the map of the 2D scene on the table, all a page needs to draw it. */
export interface ScenePage {
  id: string;
  /** Another one whenever anything of the page's map changed: the page starts anew. */
  rev: string;
  map: Map2d;
  /** The map's size, metres: the width of map.json and the height its picture's proportions give. */
  size: { w: number; h: number };
  /** The picture's size, pixels. */
  picture: { w: number; h: number };
  /** The picture's address: on a player's page that of the smaller copy, when the picture has one. */
  image: string;
  /** The address of the smaller copy of a large picture, for the 3D view; the GM's page alone has both. */
  small?: string;
  /** Those of `map.floors`, one for one; the GM's page alone has them. */
  floors?: FloorPicture[];
  /** meta.json: the title (the folder's name without one) and the line under it. */
  meta: { title: string; subtitle?: string };
}

/**
 * The map as the players' pages get it: without the places the GM keeps to himself and without the walls, which would
 * show the plan of every room (the server sends what their characters see and stops their figurines: server/walls.ts).
 * Nor a word of the other floors: a player is told of each when he comes to know it.
 */
export function playersMap({ walls: _, pass: _p, entry: _e, sight: _s, dark: _d, lamps: _l, ground: _g, floors, ...m }: Map2d): Map2d {
  return { ...m, places: playersPlaces(m.places, 0, floors ?? []) };
}

/** The places of the floor at the height `y` for a player: of stairs he learns no more than which way they lead. */
export function playersPlaces(places: readonly MapPlace[], y: number, floors: ReadonlyArray<{ id: string | null; y: number }>): MapPlace[] {
  return places.filter((p) => !p.gm).map(({ to, ...p }) => (to ? { ...p, stairs: stairsWay(to, y, floors) } : p));
}

/** Which way stairs from the height `y` lead. `floors`: those above the map itself. */
export const stairsWay = (to: StairEnd, y: number, floors: ReadonlyArray<{ id: string | null; y: number }>): Stairs =>
  ((to.floor === null ? 0 : floors.find((f) => f.id === to.floor)?.y ?? 0) > y ? 'up' : 'down');

/** What a page shows where the picture as it was made is too much: its smaller copy, or itself without one. */
export const smallOf = (p: Pick<FloorPicture, 'image' | 'small'>): string => p.small ?? p.image;

export type MapRead = { ok: true; value: Map2d } | { ok: false; issues: Issue[] };

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** The file name of a map's picture. */
export const IMAGE_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}\.(webp|png|jpe?g)$/i;
/** Places on one map. */
export const MAP_PLACES = 200;
/** The name of a place and what is told of it, characters at most. */
export const PLACE_NAME = 80;
export const PLACE_NOTE = 600;
/** Walls and doors on one map: what is seen is counted against each of them. */
export const MAP_WALLS = 600;
/** Lamps on one floor of a map. */
export const MAP_LAMPS = 40;
/** How far one may see in a dark place, metres. */
export const SIGHT: readonly [number, number] = [0.5, LIMITS.world];
/** The height of the walls in the 3D view, metres: of a map that names none, low enough to look over; and what a map may name. */
export const WALL_HIGH = 1.2;
export const WALL_HEIGHTS: readonly [number, number] = [0.3, 4];
/** Floors above the map itself; how far apart two of them are at least, and how high the last may be, metres. */
export const MAP_FLOORS = 8;
export const FLOOR_GAP = 2;
export const FLOOR_TOP = 100;
/** What stands this far under a floor is on it still, metres: the last step of the stairs, a slip of the numbers. */
export const FLOOR_SLACK = 0.5;
/** How much the pictures of two floors may differ in proportions. */
const FLOOR_SHAPE = 0.01;
/** How near a figurine stands to the stairs it takes, metres: a step past the next cell. */
export const STAIRS_REACH = 3;
/** A wall shorter than this is a slip of the hand, metres. */
export const WALL_MIN = 0.05;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

type Bad = (path: string, msg: string, code?: Issue['code']) => void;
const spot = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => finite(n) && n >= 0 && n <= LIMITS.world);
const named = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= PLACE_NAME;
const ENTRY_WORDS = `entry — точка входа [x, z] в метрах от левого верхнего угла, каждое от 0 до ${LIMITS.world}`;

/** Stairs whose other end is looked up once every floor is read. */
interface StairsRead { path: string; from: string | null; to: string | null }

/** `floor`: the one they are on. `seen`: the ids met so far on the whole map; `stairs`: the stairs. */
function readPlaces(raw: unknown, root: string, bad: Bad, floor: string | null, seen: Set<string>, stairs: StairsRead[]): MapPlace[] {
  const places: MapPlace[] = [];
  const list = raw ?? [];
  if (!Array.isArray(list)) bad(root, 'places — список мест');
  else if (list.length > MAP_PLACES) bad(root, `мест не больше ${MAP_PLACES}`, 'size');
  else {
    list.forEach((it, i) => {
      const at = `${root}/${i}`;
      if (!isObj(it)) return bad(at, 'место — объект: id, name, note, at');
      const { id, name, note, at: xz } = it;
      if (typeof id !== 'string' || !ID_RE.test(id)) return bad(`${at}/id`, 'id — латиница в нижнем регистре, цифры, - и _');
      if (seen.has(id)) return bad(`${at}/id`, `id ${id} уже есть`);
      seen.add(id);
      if (!named(name)) return bad(`${at}/name`, 'name — название места, до 80 знаков');
      if (note !== undefined && (typeof note !== 'string' || note.length > PLACE_NOTE)) return bad(`${at}/note`, 'note — что видит персонаж, до 600 знаков');
      if (it.gm !== undefined && typeof it.gm !== 'boolean') return bad(`${at}/gm`, 'gm — true или false: место видит только ведущий');
      if (!spot(xz)) return bad(`${at}/at`, `at — [x, z] в метрах от левого верхнего угла, каждое от 0 до ${LIMITS.world}`);
      const { to } = it;
      if (to !== undefined) {
        if (!isObj(to) || !(to.floor === null || typeof to.floor === 'string') || !spot(to.at)) return bad(`${at}/to`, `to — куда ведёт лестница: floor — id этажа или null для нижнего, at — [x, z] в метрах, каждое от 0 до ${LIMITS.world}`);
        stairs.push({ path: `${at}/to/floor`, from: floor, to: to.floor });
      }
      const end = to as StairEnd | undefined;
      places.push({ id, name: name.trim(), note: note ?? '', at: [xz[0], xz[1]], ...(it.gm === true ? { gm: true } : {}), ...(end ? { to: { floor: end.floor, at: [end.at[0], end.at[1]] } } : {}) });
    });
  }
  return places;
}

/** `doors`: the ids of the doors met so far on the whole map. */
function readWalls(raw: unknown, root: string, bad: Bad, doors: Set<string>): MapWall[] {
  const walls: MapWall[] = [];
  const list = raw ?? [];
  if (!Array.isArray(list)) bad(root, 'walls — список стен');
  else if (list.length > MAP_WALLS) bad(root, `стен не больше ${MAP_WALLS}`, 'size');
  else {
    list.forEach((it, i) => {
      const at = `${root}/${i}`;
      if (!isObj(it) || !spot(it.a) || !spot(it.b)) return bad(at, `стена — объект: a и b — [x, z] в метрах от левого верхнего угла, каждое от 0 до ${LIMITS.world}`);
      const { a, b, door, gm, secret, low } = it;
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < WALL_MIN) return bad(at, `стена не короче ${WALL_MIN} м`);
      if (gm !== undefined && typeof gm !== 'boolean') return bad(`${at}/gm`, 'gm — true или false: дверь открывает только ведущий');
      if (secret !== undefined && typeof secret !== 'boolean') return bad(`${at}/secret`, 'secret — true или false: пока дверь закрыта, игроки видят стену');
      if (low !== undefined && typeof low !== 'boolean') return bad(`${at}/low`, 'low — true или false: низкая стена, поверх неё видно');
      if (low === true && door !== undefined) return bad(`${at}/low`, 'дверь низкой не бывает');
      if (door !== undefined) {
        if (typeof door !== 'string' || !ID_RE.test(door)) return bad(`${at}/door`, 'door — id двери: латиница в нижнем регистре, цифры, - и _');
        if (doors.has(door)) return bad(`${at}/door`, `дверь ${door} уже есть`);
        doors.add(door);
      }
      walls.push({ a: [a[0], a[1]], b: [b[0], b[1]], ...(door !== undefined ? { door } : {}), ...(door !== undefined && (gm === true || secret === true) ? { gm: true } : {}), ...(door !== undefined && secret === true ? { secret: true } : {}), ...(low === true ? { low: true } : {}) });
    });
  }
  return walls;
}

function readLamps(raw: unknown, root: string, bad: Bad): MapLamp[] {
  const lamps: MapLamp[] = [];
  const list = raw ?? [];
  const [lo, hi] = LIMITS.lightRadius;
  if (!Array.isArray(list)) bad(root, 'lamps — список ламп');
  else if (list.length > MAP_LAMPS) bad(root, `ламп не больше ${MAP_LAMPS}`, 'size');
  else {
    list.forEach((it, i) => {
      if (!isObj(it) || !spot(it.at)) return bad(`${root}/${i}`, `лампа — объект: at — [x, z] в метрах от левого верхнего угла, каждое от 0 до ${LIMITS.world}, r — дальность света`);
      if (!finite(it.r) || it.r < lo || it.r > hi) return bad(`${root}/${i}/r`, `r — как далеко светит лампа, метры, от ${lo} до ${hi}`);
      lamps.push({ at: [it.at[0], it.at[1]], r: it.r });
    });
  }
  return lamps;
}

/** Reads a parsed map.json; every problem is an error with its JSON pointer. */
export function readMap2d(raw: unknown): MapRead {
  const issues: Issue[] = [];
  const bad: Bad = (path, msg, code = 'invariant') => {
    issues.push({ path, code, msg, level: 'error' });
  };
  if (!isObj(raw)) return { ok: false, issues: [{ path: '', code: 'type', msg: 'map.json — объект', level: 'error' }] };
  if (raw.v !== 1) bad('/v', 'версия карты v — 1');
  const image = raw.image;
  if (typeof image !== 'string' || !IMAGE_RE.test(image)) bad('/image', 'image — имя картинки карты рядом с map.json (webp, png или jpg)');
  const width = raw.width;
  if (!finite(width) || width <= 0 || width > LIMITS.world) bad('/width', `ширина карты width — метры, больше 0 и не больше ${LIMITS.world}`);

  const g = raw.grid;
  let grid: MapGrid = { step: 1.5, offset: [0, 0], show: true, snap: true };
  if (g !== undefined) {
    if (!isObj(g)) bad('/grid', 'grid — объект: step, offset, show, snap');
    else {
      const step = g.step ?? grid.step;
      if (!finite(step) || step < 0.1 || step > 100) bad('/grid/step', 'шаг сетки step — метры, от 0,1 до 100');
      const offset = g.offset ?? grid.offset;
      const offOk = Array.isArray(offset) && offset.length === 2 && offset.every(finite);
      if (!offOk) bad('/grid/offset', 'сдвиг сетки offset — [x, z] в метрах');
      for (const k of ['show', 'snap'] as const) if (g[k] !== undefined && typeof g[k] !== 'boolean') bad(`/grid/${k}`, `${k} — true или false`);
      if (finite(step) && offOk) {
        const [ox, oz] = offset as [number, number];
        // an offset within the first cell stays as it was written: the arithmetic would leave a tail of digits
        const mod = (a: number) => (a >= 0 && a < (step as number) ? a : ((a % (step as number)) + (step as number)) % (step as number));
        grid = { step: step as number, offset: [mod(ox), mod(oz)], show: g.show !== false, snap: g.snap !== false };
      }
    }
  }

  // the ids of places and doors are of the whole scene: a request names one without its floor
  const placeIds = new Set<string>();
  const doorIds = new Set<string>();
  const stairs: StairsRead[] = [];
  const places = readPlaces(raw.places, '/places', bad, null, placeIds, stairs);
  const walls = readWalls(raw.walls, '/walls', bad, doorIds);
  const lamps = readLamps(raw.lamps, '/lamps', bad);
  const { pass, entry, sight, dark, wallHeight } = raw;
  if (pass !== undefined && typeof pass !== 'boolean') bad('/pass', 'pass — true или false: стены пропускают фигурки игроков');
  if (entry !== undefined && !spot(entry)) bad('/entry', ENTRY_WORDS);
  const far = (v: unknown): v is number => finite(v) && v >= SIGHT[0] && v <= SIGHT[1];
  if (sight !== undefined && !far(sight)) bad('/sight', `sight — как далеко видит персонаж в темноте, метры, от 0,5 до ${SIGHT[1]}`);
  if (dark !== undefined && dark !== 'night') bad('/dark', 'dark — "night": темно только ночью; без него карта с sight тёмная всегда');
  const tall = (v: unknown): v is number => finite(v) && v >= WALL_HEIGHTS[0] && v <= WALL_HEIGHTS[1];
  if (wallHeight !== undefined && !tall(wallHeight)) bad('/wallHeight', 'wallHeight — высота стен в объёмном виде, метры, от 0,3 до 4');
  const { ground } = raw;
  if (ground !== undefined && !named(ground)) bad('/ground', 'ground — название нижнего этажа, до 80 знаков');
  const floors: MapFloor[] = [];
  const fs = raw.floors ?? [];
  if (!Array.isArray(fs)) bad('/floors', 'floors — список этажей над первым');
  else if (fs.length > MAP_FLOORS) bad('/floors', `этажей над первым не больше ${MAP_FLOORS}`, 'size');
  else {
    const ids = new Set<string>();
    fs.forEach((it, i) => {
      const at = `/floors/${i}`;
      if (!isObj(it)) return bad(at, 'этаж — объект: id, name, y, image');
      const { id, name, y } = it;
      if (typeof id !== 'string' || !ID_RE.test(id)) return bad(`${at}/id`, 'id — латиница в нижнем регистре, цифры, - и _');
      if (ids.has(id)) return bad(`${at}/id`, `id ${id} уже есть`);
      ids.add(id);
      if (!named(name)) return bad(`${at}/name`, 'name — название этажа, до 80 знаков');
      const under = floors.at(-1)?.y ?? 0;
      if (!finite(y) || y < under + FLOOR_GAP || y > FLOOR_TOP) return bad(`${at}/y`, `y — высота этажа над первым, метры: выше предыдущего хотя бы на ${FLOOR_GAP} и не больше ${FLOOR_TOP}`);
      if (typeof it.image !== 'string' || !IMAGE_RE.test(it.image)) return bad(`${at}/image`, 'image — имя картинки этажа рядом с map.json (webp, png или jpg)');
      if (it.entry !== undefined && !spot(it.entry)) return bad(`${at}/entry`, ENTRY_WORDS);
      const own = readWalls(it.walls, `${at}/walls`, bad, doorIds);
      const burn = readLamps(it.lamps, `${at}/lamps`, bad);
      floors.push({ id, name: name.trim(), y, image: it.image, places: readPlaces(it.places, `${at}/places`, bad, id, placeIds, stairs), ...(own.length > 0 ? { walls: own } : {}), ...(burn.length > 0 ? { lamps: burn } : {}), ...(spot(it.entry) ? { entry: [it.entry[0], it.entry[1]] } : {}) });
    });
  }
  for (const s of stairs) {
    if (s.to === s.from) bad(s.path, 'лестница ведёт на другой этаж, а не на свой');
    else if (s.to !== null && !floors.some((f) => f.id === s.to)) bad(s.path, `этажа ${s.to} на карте нет`);
  }
  if (issues.length) return { ok: false, issues };
  return { ok: true, value: {
    v: 1, image: image as string, width: width as number, grid, places, ...(walls.length > 0 ? { walls } : {}),
    ...(pass === true ? { pass: true } : {}), ...(spot(entry) ? { entry: [entry[0], entry[1]] } : {}), ...(far(sight) ? { sight, ...(dark === 'night' ? { dark } : {}) } : {}), ...(lamps.length > 0 ? { lamps } : {}), ...(tall(wallHeight) ? { wallHeight } : {}),
    ...(floors.length > 0 ? { ...(named(ground) ? { ground: ground.trim() } : {}), floors } : {}),
  } };
}

/** The floor a height is on: 0 the map itself, then as `floors` has them. */
export function floorAt(floors: ReadonlyArray<Pick<MapFloor, 'y'>> | undefined, y: number): number {
  let n = 0;
  floors?.forEach((f, i) => { if (f.y <= y + FLOOR_SLACK) n = i + 1; });
  return n;
}

/** Whether the picture of a floor has the proportions of the map's own: it is laid over the same metres. */
export const sameShape = (map: { w: number; h: number }, floor: { w: number; h: number }): boolean =>
  Math.abs((floor.h / floor.w) / (map.h / map.w) - 1) <= FLOOR_SHAPE;

/**
 * Whether a smaller picture is the whole of a larger one, to the rounding of a pixel: it is laid over the same metres, so
 * the grid, the walls and the places stay on what they were set on.
 */
export const wholeCopy = (of: { w: number; h: number }, small: { w: number; h: number }): boolean => {
  const k = Math.max(small.w, small.h) / Math.max(of.w, of.h);
  return k < 1 && Math.abs(of.w * k - small.w) <= 1 && Math.abs(of.h * k - small.h) <= 1;
};

/** The height of the map on the floor, metres: the width times the picture's proportions, to a millimetre. */
export function mapHeight(width: number, pictureW: number, pictureH: number): number {
  return Math.round((width * pictureH) / pictureW * 1000) / 1000;
}

/** A map whose height, by its picture, passes the world's limit: the words of the refusal, else null. */
export function heightRefusal(width: number, height: number): string | null {
  return height > LIMITS.world
    ? `карта ${width} м шириной по пропорциям картинки выходит ${height} м высотой, а больше ${LIMITS.world} м нельзя — уменьшите width`
    : null;
}

/** The places of a map beyond its edge (the height known from the picture): warnings for the checks. */
export function placesOutside(map: Map2d, height: number): Issue[] {
  const out: Issue[] = [];
  const over = ([x, z]: readonly [number, number]): boolean => x > map.width || z > height;
  const look = ({ places, entry, lamps }: Pick<Map2d, 'places' | 'entry' | 'lamps'>, root: string): void => {
    places.forEach((p, i) => {
      if (over(p.at)) out.push({ path: `${root}/places/${i}/at`, code: 'range', msg: `за краем карты ${map.width} × ${height} м`, level: 'warn' });
      if (p.to && over(p.to.at)) out.push({ path: `${root}/places/${i}/to/at`, code: 'range', msg: `выход лестницы за краем карты ${map.width} × ${height} м`, level: 'warn' });
    });
    lamps?.forEach((l, i) => {
      if (over(l.at)) out.push({ path: `${root}/lamps/${i}/at`, code: 'range', msg: `лампа за краем карты ${map.width} × ${height} м`, level: 'warn' });
    });
    if (entry && over(entry)) out.push({ path: `${root}/entry`, code: 'range', msg: `точка входа за краем карты ${map.width} × ${height} м`, level: 'warn' });
  };
  look(map, '');
  map.floors?.forEach((f, i) => look(f, `/floors/${i}`));
  return out;
}
