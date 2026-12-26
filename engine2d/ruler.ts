// The ruler of a 2D map: a path of clicked points, the read-out of its length (metres, feet and cells, by
// the campaign's rule of diagonals, shared/diagonal.ts). A figurine standing high (Token.height) at an end of the path
// adds the difference of height by the same rule (`withRise`), as the range of an ability does. A point lands on the middle of a cell while the map snaps (Alt: where the
// pointer is). A click on the last point (or a double click) ends the path; Backspace drops the last point; Escape
// clears it, and a second Escape ends the tool. The path is pure (`RulerPath`); `mountRuler2d` draws it on the map.

import { measureNow } from '../engine/settings/measure.ts';
import { cellsText, wayMetres, wayOver, withRise } from '../shared/diagonal.ts';
import { formatDistance, formatFeet, metresToFeet } from '../shared/units.ts';
import type { MapGrid } from '../shared/map2d.ts';
import type { DrawFrame } from './app.ts';
import { snapPoint } from './tokens/geom.ts';
import { t } from '../shared/i18n.ts';

export type Point = [number, number];

/** A click this close to the last point on screen ends the path, CSS pixels. */
export const CLOSE_PX = 12;
/** The same for a finger, which covers more. */
export const CLOSE_TOUCH_PX = 24;
/** A double click on the last point: its first press has ended the path, and the second, this soon, must not wipe it. */
const DOUBLE_MS = 450;

/**
 * The lines of the read-out: «Путь: 9 м (30 фт) · 6 кл.», then the last leg when there are several. `lift`: how high
 * what stands at a point is over its floor, metres (a figurine's height); the difference between the ends of the path,
 * and of its last leg, counts as one more side of a diagonal and is told on a line of its own.
 */
export function rulerLines(points: readonly Point[], done: boolean, step: number, rule = measureNow().rule, lift: (p: Point) => number = () => 0): string[] {
  if (points.length < 2) return [];
  const length = (list: readonly Point[]): number =>
    withRise(wayMetres(wayOver(list), { rule, step }), lift(list[list.length - 1]) - lift(list[0]), { rule, step });
  const metres = length(points);
  const total = t`${formatDistance(metres)} · ${cellsText(metres, step)} кл.`;
  const lines = [done ? t`Путь: ${total}` : total];
  const legs = points.length - 1;
  const [a, b] = points.slice(-2);
  // the pointer rests on the point it has just put: no leg yet
  if (legs > 1 && (a[0] !== b[0] || a[1] !== b[1])) lines.push(t`последний отрезок ${formatDistance(length(points.slice(legs - 1)))}`);
  const rise = Math.abs(lift(points[points.length - 1]) - lift(points[0]));
  if (rise > 0) lines.push(t`с разницей высот ${formatFeet(Math.round(metresToFeet(rise)))}`);
  return lines;
}

/** Where a click or the pointer puts a point: a cell's middle on a snapping map, the point itself with Alt. */
export function rulerPoint(x: number, z: number, grid: MapGrid, w: number, h: number, free: boolean): Point {
  if (free || !grid.snap) return [Math.min(w, Math.max(0, x)), Math.min(h, Math.max(0, z))];
  return snapPoint(x, z, grid, 1, w, h);
}

/** The figurine under a map point: its middle and how high it stands over its floor, metres. */
export type FigureAt = (x: number, z: number) => { id: string; p: Point; lift: number } | null;

/** One that stands off the cells: a pointer on it whose cell's middle lies beside it measures to the figurine itself. */
export function rulerOn(x: number, z: number, snapped: Point, figureAt: FigureAt): Point {
  const f = figureAt(x, z);
  return f !== null && figureAt(snapped[0], snapped[1])?.id !== f.id ? f.p : snapped;
}

export interface RulerPath {
  points(): readonly Point[];
  /** Where the pointer is while a path is open, or null. */
  cursor(): Point | null;
  done(): boolean;
  /** A click at a map point, `nearLast`: on the last point on screen. */
  click(p: Point, nearLast: boolean): void;
  hover(p: Point | null): void;
  /** Backspace: drops the last point; false with none. */
  back(): boolean;
  /** Escape: clears; false when there was nothing. */
  clear(): boolean;
  hint(): string;
}

export function createRulerPath(): RulerPath {
  const pts: Point[] = [];
  let cursor: Point | null = null;
  let done = false;
  let endedAt = 0;
  return {
    points: () => pts,
    cursor: () => (!done && pts.length > 0 ? cursor : null),
    done: () => done,
    click(p, nearLast) {
      if (done) {
        if (nearLast && performance.now() - endedAt < DOUBLE_MS) return;
        // a finished path stays on the map until the next click starts a new one
        pts.length = 0;
        done = false;
      }
      if (pts.length > 0 && nearLast) {
        if (pts.length > 1) {
          done = true;
          endedAt = performance.now();
        } else {
          pts.length = 0;
        }
        return;
      }
      pts.push(p);
      cursor = p;
    },
    hover(p) {
      cursor = p;
    },
    back() {
      if (!pts.length) return false;
      pts.pop();
      done = false;
      return true;
    },
    clear() {
      if (!pts.length) return false;
      pts.length = 0;
      done = false;
      return true;
    },
    hint() {
      if (!pts.length || done) return t('Линейка: щёлкните, откуда идёт персонаж');
      if (pts.length === 1) return t('Щёлкните следующую точку пути');
      return t('Следующая точка; двойной щелчок — конец пути');
    },
  };
}

const COLOR = '#ffd166';

/** The path on the map's top layer; the read-out is the label at its end (`.ruler-label.path`). */
export function drawRuler(g: CanvasRenderingContext2D, f: DrawFrame, path: RulerPath): Point | null {
  const pts = path.points();
  if (!pts.length) return null;
  const s = pts.map(([x, z]) => f.toScreen(x, z));
  g.strokeStyle = COLOR;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (s.length > 1) {
    g.lineWidth = 3.5;
    g.beginPath();
    g.moveTo(s[0][0], s[0][1]);
    for (const [x, y] of s.slice(1)) g.lineTo(x, y);
    g.stroke();
  }
  const c = path.cursor();
  let end = s[s.length - 1];
  if (c) {
    const [cx, cy] = f.toScreen(c[0], c[1]);
    g.lineWidth = 2.5;
    g.globalAlpha = 0.85;
    g.setLineDash([8, 6]);
    g.beginPath();
    g.moveTo(end[0], end[1]);
    g.lineTo(cx, cy);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    end = [cx, cy];
  }
  for (const [x, y] of s) {
    g.fillStyle = '#1d2224';
    g.beginPath();
    g.arc(x, y, 6.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(x, y, 4.5, 0, Math.PI * 2);
    g.fill();
  }
  return end;
}
