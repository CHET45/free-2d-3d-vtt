// A map file of the Universal VTT format (.dd2vtt, .uvtt, .df2vtt: Dungeondraft, Dungeon Alchemist and others), pure: its
// lines of sight as walls and its portals as doors of our map (shared/map2d.ts), in metres. Coordinates of the file are
// cells counted from `map_origin`, not from the corner of the picture. The light of the file is not taken: the table has
// none. The real export the tests read is in fixtures/vtt/.

import { MAP_WALLS, WALL_MIN, type MapWall } from '../../shared/map2d.ts';
import { plural } from '../../shared/objects/rules.ts';
import { gapTo, newDoor, uncovered } from '../../shared/walls.ts';
import { decimal, t } from '../../shared/i18n.ts';

export const VTT_FILES = '.dd2vtt,.uvtt,.df2vtt';
export const isVtt = (name: string): boolean => VTT_FILES.split(',').some((ext) => name.toLowerCase().endsWith(ext));
/** A larger file would not fit into the page's memory with its picture. */
export const VTT_BYTES = 200_000_000;

type Spot = [number, number];

export interface VttMap {
  /** The size of the map in cells. */
  cells: Spot;
  /** In metres of cells of the asked size; the doors among them. */
  walls: MapWall[];
  /** Openings without a door: a gap in the wall, as the file has it. */
  openings: number;
  /** The outlines of things (columns, trees) were left out: with them there would be too many walls. */
  bare: boolean;
  /** The picture's bytes as base64, null when the file has none. */
  picture: { type: string; base64: string } | null;
}
export type VttRead = { ok: true; value: VttMap } | { ok: false; error: string };

/** How far a line may stand off its simpler one, metres: walls keep their shape, a tree needs no leaf. */
const WALL_OFF = 0.03;
const THING_OFF = 0.1;
/** How far a door may stand off the line of its wall, metres. */
const DOOR_OFF = 0.02;
/** A door's end this near to the end of a wall is meant to stand on it, metres: some programs put it a little aside. */
const DOOR_NEAR = 0.1;
/** Points of a line nearer to each other than this are one, metres. */
const CLOSE = 0.1;
/** Points in the whole file: more is no map drawn by hand. */
const POINTS_MAX = 50_000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const gap = (a: Spot, b: Spot): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pointOf = (v: unknown): Spot | null => (isObj(v) && Number.isFinite(v.x) && Number.isFinite(v.y) ? [v.x as number, v.y as number] : null);

const NOT_A_MAP = t('Это не файл карты Universal VTT. Нужен .dd2vtt, .uvtt или .df2vtt.');

/** `step`: the side of a cell on the table, metres. */
export function readVtt(text: string, step: number): VttRead {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, error: NOT_A_MAP };
  }
  const size = isObj(raw) && isObj(raw.resolution) ? raw.resolution : null;
  const cells = pointOf(size?.map_size);
  if (!isObj(raw) || cells === null || !(cells[0] > 0 && cells[1] > 0)) return { ok: false, error: NOT_A_MAP };
  const origin = pointOf(size?.map_origin) ?? [0, 0];
  const place = (v: unknown): Spot | null => {
    const p = pointOf(v);
    const on = (i: 0 | 1): number => Math.round(Math.min(cells[i], Math.max(0, p![i] - origin[i])) * step * 1000) / 1000 + 0;
    return p && [on(0), on(1)];
  };
  const lines = (v: unknown): Spot[][] => (Array.isArray(v) ? v : []).map((l) => (Array.isArray(l) ? l : []).map(place).filter((p) => p !== null));

  const doors: Array<[Spot, Spot]> = [];
  let openings = 0;
  for (const p of Array.isArray(raw.portals) ? raw.portals : []) {
    const [a, b] = isObj(p) && Array.isArray(p.bounds) ? p.bounds.map(place) : [];
    if (!a || !b || gap(a, b) < WALL_MIN) continue;
    if ((p as { closed?: unknown }).closed === false) openings++;
    else doors.push([a, b]);
  }
  const walls = lines(raw.line_of_sight);
  const things = lines(raw.objects_line_of_sight);
  if ([...walls, ...things].reduce((n, l) => n + l.length, 0) > POINTS_MAX) return { ok: false, error: t('В файле слишком много линий: это не похоже на карту.') };

  // sight would go through the slit between a door and its wall
  const ends = walls.flatMap((l) => (l.length > 1 ? [l[0], l[l.length - 1]] : []));
  const onEnd = (p: Spot): Spot => {
    const best = ends.reduce<Spot | null>((q, e) => (gap(e, p) <= DOOR_NEAR && (q === null || gap(e, p) < gap(q, p)) ? e : q), null);
    return best === null ? p : [best[0], best[1]];
  };
  // one drawn along its wall stays on it: moved off that line it would no longer cut the wall, and be a door with a wall under it
  const drawn = walls.map((l) => simpler(l, WALL_OFF));
  const along = (a: Spot, b: Spot): boolean => drawn.some((l) => l.some((q, i) => i > 0
    && [a, b].every((p) => gapTo({ ax: l[i - 1][0], az: l[i - 1][1], bx: q[0], bz: q[1] }, p[0], p[1]) <= DOOR_OFF)));
  const cut: MapWall[] = [];
  for (const [a, b] of doors) {
    const [p, q] = along(a, b) ? [a, b] : [onEnd(a), onEnd(b)];
    cut.push({ ...(gap(p, q) < WALL_MIN ? { a, b } : { a: p, b: q }), door: newDoor(cut) });
  }
  const count = cut.length;
  const add = (list: MapWall[], from: Spot[][], off: number): MapWall[] => {
    const out = [...list];
    for (const line of from) {
      const pts = simpler(line, off);
      // nothing twice, and no wall across a door
      for (let i = 1; i < pts.length && out.length <= MAP_WALLS; i++) {
        if (gap(pts[i - 1], pts[i]) < WALL_MIN) continue;
        for (const w of uncovered(cut, pts[i - 1], pts[i], DOOR_OFF)) out.push(...uncovered(out, w.a, w.b));
      }
    }
    return out;
  };
  let plain = add(cut, walls, WALL_OFF);
  if (plain.length > MAP_WALLS) plain = add(cut, walls, CLOSE);
  if (plain.length > MAP_WALLS) return { ok: false, error: t`Стен в файле больше ${MAP_WALLS}, столько стол не потянет. Разделите карту на части.` };
  const full = add(plain, things, THING_OFF);
  const bare = full.length > MAP_WALLS;
  if (full.length === 0) return { ok: false, error: t('Стен в этом файле нет. При выгрузке из программы включите линии обзора (line of sight).') };
  const all = bare ? plain : full;
  return { ok: true, value: { cells, walls: [...all.slice(count), ...all.slice(0, count)], openings, bare, picture: pictureOf(raw.image) } };
}

/** The line through fewer points, none of the left out farther from it than `off`; its ends stay. */
function simpler(line: Spot[], off: number): Spot[] {
  const pts: Spot[] = [];
  line.forEach((p, i) => {
    const last = pts[pts.length - 1];
    if (last && gap(last, p) < CLOSE) {
      if (i === line.length - 1 && pts.length > 1) pts[pts.length - 1] = p;
      else if (i !== line.length - 1 || pts.length > 1) return;
      else pts.push(p);
    } else pts.push(p);
  });
  if (pts.length < 3) return pts;
  const keep = new Set([0, pts.length - 1]);
  const todo: Spot[] = [[0, pts.length - 1]];
  for (let span = todo.pop(); span; span = todo.pop()) {
    const [from, to] = span;
    const seg = { ax: pts[from][0], az: pts[from][1], bx: pts[to][0], bz: pts[to][1] };
    let far = off;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const d = gapTo(seg, pts[i][0], pts[i][1]);
      if (d > far) [far, at] = [d, i];
    }
    if (at < 0) continue;
    keep.add(at);
    todo.push([from, at], [at, to]);
  }
  return pts.filter((_, i) => keep.has(i));
}

function pictureOf(image: unknown): VttMap['picture'] {
  if (typeof image !== 'string') return null;
  const base64 = image.startsWith('data:') ? image.slice(image.indexOf(',') + 1) : image;
  const type = base64.startsWith('iVBOR') ? 'image/png' : base64.startsWith('/9j/') ? 'image/jpeg' : base64.startsWith('UklGR') ? 'image/webp' : null;
  return type && { type, base64 };
}

/** The picture as a file to send; null when its bytes are broken. */
export function vttPicture(p: NonNullable<VttMap['picture']>, name: string): File | null {
  try {
    const bytes = atob(p.base64);
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = bytes.charCodeAt(i);
    return new File([out], `${name}.${p.type.slice(6)}`, { type: p.type });
  } catch {
    return null;
  }
}

/** The file read and understood; the error is Russian, ready to show. */
export async function openVtt(file: File, step: number): Promise<VttRead> {
  if (file.size > VTT_BYTES) return { ok: false, error: t`Файл больше ${VTT_BYTES / 1_000_000} МБ. Выгрузите карту с меньшей картинкой.` };
  const text = await file.text().catch(() => null);
  return text === null ? { ok: false, error: t('Файл не прочитался.') } : readVtt(text, step);
}

/** What came out of the file, for the GM. */
export function vttSummary(m: VttMap): string {
  const doors = m.walls.filter((w) => w.door !== undefined).length;
  const walls = m.walls.length - doors;
  return t`Из файла: ${m.cells.map((n) => decimal(Math.round(n * 10) / 10)).join(' × ')} клеток, ${plural(walls, [t`${walls} стена`, t`${walls} стены`, t`${walls} стен`])}`
    + `${doors ? `, ${plural(doors, [t`${doors} дверь`, t`${doors} двери`, t`${doors} дверей`])}` : ''}.`
    + `${m.openings ? t` Окон и проёмов без двери: ${m.openings}, на их месте промежутки. Нужно окно, сквозь которое не пройти, — поставьте там низкую стену.` : ''}`
    + `${m.bare ? t(' Колонны и деревья не вошли: с ними стен слишком много.') : ''}`;
}
