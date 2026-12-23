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
}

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
  /** A dark place: how far from himself a character sees, metres. Absent: as far as the walls let him. */
  sight?: number;
  /** How high the walls stand in the 3D view, metres. Absent: `WALL_HIGH`. */
  wallHeight?: number;
}

/** An earlier state of the map, out of the backups of its file (`GET /gm/api/scenes/versions`); `at`: when it was replaced, ms. */
export interface MapVersion { at: number; map: Map2d; picture: { w: number; h: number } }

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
  /** The picture's address. */
  image: string;
  /** meta.json: the title (the folder's name without one) and the line under it. */
  meta: { title: string; subtitle?: string };
}

/**
 * The map as the players' pages get it: without the places the GM keeps to himself and without the walls, which would
 * show the plan of every room (the server sends what their characters see and stops their figurines: server/walls.ts).
 */
export function playersMap({ walls: _, pass: _p, entry: _e, sight: _s, ...m }: Map2d): Map2d {
  return { ...m, places: m.places.filter((p) => !p.gm) };
}

export type MapRead = { ok: true; value: Map2d } | { ok: false; issues: Issue[] };

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** The file name of a map's picture. */
export const IMAGE_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}\.(webp|png|jpe?g)$/i;
/** Places on one map. */
export const MAP_PLACES = 200;
/** Walls and doors on one map: what is seen is counted against each of them. */
export const MAP_WALLS = 600;
/** How far one may see in a dark place, metres. */
export const SIGHT: readonly [number, number] = [0.5, LIMITS.world];
/** The height of the walls in the 3D view, metres: of a map that names none, low enough to look over; and what a map may name. */
export const WALL_HIGH = 1.2;
export const WALL_HEIGHTS: readonly [number, number] = [0.3, 4];
/** A wall shorter than this is a slip of the hand, metres. */
export const WALL_MIN = 0.05;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Reads a parsed map.json; every problem is an error with its JSON pointer. */
export function readMap2d(raw: unknown): MapRead {
  const issues: Issue[] = [];
  const bad = (path: string, msg: string, code: Issue['code'] = 'invariant'): void => {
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

  const places: MapPlace[] = [];
  const p = raw.places ?? [];
  if (!Array.isArray(p)) bad('/places', 'places — список мест');
  else if (p.length > MAP_PLACES) bad('/places', `мест не больше ${MAP_PLACES}`, 'size');
  else {
    const seen = new Set<string>();
    p.forEach((it, i) => {
      const at = `/places/${i}`;
      if (!isObj(it)) return bad(at, 'место — объект: id, name, note, at');
      const { id, name, note } = it;
      if (typeof id !== 'string' || !ID_RE.test(id)) return bad(`${at}/id`, 'id — латиница в нижнем регистре, цифры, - и _');
      if (seen.has(id)) return bad(`${at}/id`, `id ${id} уже есть`);
      seen.add(id);
      if (typeof name !== 'string' || !name.trim() || name.length > 80) return bad(`${at}/name`, 'name — название места, до 80 знаков');
      if (note !== undefined && (typeof note !== 'string' || note.length > 600)) return bad(`${at}/note`, 'note — что видит персонаж, до 600 знаков');
      if (it.gm !== undefined && typeof it.gm !== 'boolean') return bad(`${at}/gm`, 'gm — true или false: место видит только ведущий');
      const xz = it.at;
      if (!Array.isArray(xz) || xz.length !== 2 || !xz.every(finite) || xz.some((n) => (n as number) < 0 || (n as number) > LIMITS.world)) {
        return bad(`${at}/at`, `at — [x, z] в метрах от левого верхнего угла, каждое от 0 до ${LIMITS.world}`);
      }
      places.push({ id, name: name.trim(), note: (note as string | undefined) ?? '', at: [xz[0] as number, xz[1] as number], ...(it.gm === true ? { gm: true } : {}) });
    });
  }
  const walls: MapWall[] = [];
  const ws = raw.walls ?? [];
  if (!Array.isArray(ws)) bad('/walls', 'walls — список стен');
  else if (ws.length > MAP_WALLS) bad('/walls', `стен не больше ${MAP_WALLS}`, 'size');
  else {
    const doors = new Set<string>();
    const end = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => finite(n) && n >= 0 && n <= LIMITS.world);
    ws.forEach((it, i) => {
      const at = `/walls/${i}`;
      if (!isObj(it) || !end(it.a) || !end(it.b)) return bad(at, `стена — объект: a и b — [x, z] в метрах от левого верхнего угла, каждое от 0 до ${LIMITS.world}`);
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
  const { pass, entry, sight, wallHeight } = raw;
  if (pass !== undefined && typeof pass !== 'boolean') bad('/pass', 'pass — true или false: стены пропускают фигурки игроков');
  const enter = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => finite(n) && n >= 0 && n <= LIMITS.world);
  if (entry !== undefined && !enter(entry)) bad('/entry', `entry — точка входа [x, z] в метрах от левого верхнего угла, каждое от 0 до ${LIMITS.world}`);
  const far = (v: unknown): v is number => finite(v) && v >= SIGHT[0] && v <= SIGHT[1];
  if (sight !== undefined && !far(sight)) bad('/sight', `sight — как далеко видит персонаж в темноте, метры, от 0,5 до ${SIGHT[1]}`);
  const tall = (v: unknown): v is number => finite(v) && v >= WALL_HEIGHTS[0] && v <= WALL_HEIGHTS[1];
  if (wallHeight !== undefined && !tall(wallHeight)) bad('/wallHeight', 'wallHeight — высота стен в объёмном виде, метры, от 0,3 до 4');
  if (issues.length) return { ok: false, issues };
  return { ok: true, value: {
    v: 1, image: image as string, width: width as number, grid, places, ...(walls.length > 0 ? { walls } : {}),
    ...(pass === true ? { pass: true } : {}), ...(enter(entry) ? { entry: [entry[0], entry[1]] } : {}), ...(far(sight) ? { sight } : {}), ...(tall(wallHeight) ? { wallHeight } : {}),
  } };
}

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
  map.places.forEach((p, i) => {
    if (p.at[0] > map.width || p.at[1] > height) {
      out.push({ path: `/places/${i}/at`, code: 'range', msg: `за краем карты ${map.width} × ${height} м`, level: 'warn' });
    }
  });
  if (map.entry && (map.entry[0] > map.width || map.entry[1] > height)) {
    out.push({ path: '/entry', code: 'range', msg: `точка входа за краем карты ${map.width} × ${height} м`, level: 'warn' });
  }
  return out;
}
