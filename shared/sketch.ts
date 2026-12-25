// The drawing by hand («Карандаш»): lines of a few colours over a flat map or on the floors of a 3D scene, kept with it. The server
// keeps them (server/sketch.ts) and sends each viewer what of them lies on the map he knows.

import type { Id } from './model.ts';
import { t } from './i18n.ts';

/** The colours of the pencil; a line keeps the place of its own in this list. */
export const INKS = ['#ff5a4d', '#ffd166', '#6fdc7a', '#5cc8ff', '#d58bff', '#f4f1ea', '#15191a'] as const;

/** Lines of a scene and of one player, points of a line and of all of them, the length of a line, of a player's lines and of all of them, metres. */
export const SKETCH = { lines: 400, ofPlayer: 80, linePoints: 300, points: 20_000, length: 500, ofPlayerLength: 2_000, wholeLength: 8_000 } as const;

/** Metres of the map; on a 3D scene with the height of the floor there, which a flat map leaves out. */
export type SketchPoint = [x: number, z: number, y?: number];

export interface SketchLine {
  id: Id;
  /** The key of the player's name (`nameKey`); absent: the GM's. */
  by?: string;
  /** Its place in `INKS`. */
  color: number;
  points: SketchPoint[];
}

/** campaign/sketches/<scene>.json. */
export interface SketchFile { scene: string; lines: SketchLine[] }

/** A line as a viewer gets it. */
export interface SketchView {
  id: Id;
  color: number;
  /** What of it he may see: the whole line, or its pieces outside the fog. */
  parts: SketchPoint[][];
  /** He drew it. */
  mine?: true;
}

/** Lines new or seen otherwise, and those gone, for one viewer. */
export interface SketchChange { put?: SketchView[]; drop?: Id[] }

export function lineLength(points: readonly SketchPoint[]): number {
  let n = 0;
  for (let i = 1; i < points.length; i++) n += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return n;
}

export const sketchPoints = (lines: readonly SketchLine[]): number => lines.reduce((n, l) => n + l.points.length, 0);

/** Why the line does not fit beside the others, in words, or null. */
export function sketchIssue(lines: readonly SketchLine[], line: Omit<SketchLine, 'id'>): string | null {
  if (lines.length >= SKETCH.lines) return t`на карте уже ${SKETCH.lines} линий`;
  if (line.by !== undefined && lines.filter((l) => l.by === line.by).length >= SKETCH.ofPlayer) return t`у вас уже ${SKETCH.ofPlayer} линий`;
  if (sketchPoints(lines) + line.points.length > SKETCH.points) return t('рисунок слишком подробный');
  const metres = lineLength(line.points);
  if (metres > SKETCH.length) return t('линия слишком длинная');
  const drawn = (of: readonly SketchLine[]): number => of.reduce((n, l) => n + lineLength(l.points), metres);
  if (line.by !== undefined && drawn(lines.filter((l) => l.by === line.by)) > SKETCH.ofPlayerLength) return t('вы нарисовали слишком много, сотрите лишнее');
  if (drawn(lines) > SKETCH.wholeLength) return t('рисунок слишком большой');
  return null;
}

/** How closely a line is asked about the fog, metres. */
const LOOK = 0.2;

/** The spots a line is asked about, in their order: its own points (`corner`) and those between them. */
export function eachLook(points: readonly SketchPoint[], look: (p: SketchPoint, corner: boolean) => void): void {
  points.forEach((p, i) => {
    if (i > 0) {
      const a = points[i - 1];
      const n = Math.ceil(Math.hypot(p[0] - a[0], p[1] - a[1]) / LOOK);
      for (let k = 1; k < n; k++) {
        const [x, z] = [round(a[0] + ((p[0] - a[0]) * k) / n), round(a[1] + ((p[1] - a[1]) * k) / n)];
        look(a[2] === undefined || p[2] === undefined ? [x, z] : [x, z, round(a[2] + ((p[2] - a[2]) * k) / n)], false);
      }
    }
    look([...p], true);
  });
}

/** The pieces of a line outside what is `hidden`, cut where the fog begins; `n`: which of the spots of `eachLook` it is. */
export function shownParts(points: readonly SketchPoint[], hidden: (x: number, z: number, n: number) => boolean): SketchPoint[][] {
  const out: SketchPoint[][] = [];
  let part: SketchPoint[] | null = null;
  let last: SketchPoint | null = null;
  const end = (): void => {
    if (part !== null && last !== null && part[part.length - 1] !== last) part.push(last);
    // one spot left of a longer line is a crumb at the edge of the fog
    if (part !== null && (part.length > 1 || points.length === 1)) out.push(part);
    part = null;
  };
  let n = 0;
  eachLook(points, (p, corner) => {
    if (hidden(p[0], p[1], n++)) {
      end();
      return;
    }
    if (part === null) part = [p];
    else if (corner) part.push(p);
    last = p;
  });
  end();
  return out;
}

const round = (n: number): number => Math.round(n * 100) / 100 + 0;

/** A line this far over or under a spot lies on another floor, metres. */
const FLOOR = 0.6;

/** Whether a spot lies within `reach` metres of the line; `y`: the height of the spot, for a line that has its own. */
export function touchesLine(parts: readonly (readonly SketchPoint[])[], x: number, z: number, reach: number, y?: number): boolean {
  for (const pts of parts) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[i];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len2 = dx * dx + dz * dz;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len2));
      if (Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) > reach) continue;
      if (y === undefined || a[2] === undefined || b[2] === undefined || Math.abs(y - a[2] - t * (b[2] - a[2])) <= FLOOR) return true;
    }
  }
  return false;
}
