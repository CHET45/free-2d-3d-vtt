// The shapes of objects: whether a shape may be stored, and its bounds. No three, no DOM, no Node.

import { isHexColor } from '../figure.ts';
import { assetKind, isAssetId } from '../ids.ts';
import type { Issue, IssueCode } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { PartMat, ShapePart, ShapeSpec, Vec2, Vec3 } from '../model.ts';

const MATS: readonly PartMat[] = ['matte', 'metal', 'glass', 'glow'];
const YAWS: readonly number[] = [0, 90, 180, 270];
const SIZE: readonly [number, number] = [0.01, LIMITS.shapeSize];
/** A cylinder may close to a point at its top: a cone. */
const TOP: readonly [number, number] = [0, LIMITS.shapeSize];
const MODEL_HEIGHT: readonly [number, number] = [0.05, LIMITS.shapeSize];
const TUBE_R: readonly [number, number] = [0.01, 2];
const PRISM_H: readonly [number, number] = [0.02, LIMITS.shapeSize];
/** Half the width of a model's stand-in box, per metre of its height. */
const MODEL_HALF = 0.3;

/** Thrown inside the walk and caught once: the first wrong member is the one issue pushed. */
interface Wrong { path: string; code: IssueCode; msg: string }

type Obj = Record<string, unknown>;

function wrong(path: string, code: IssueCode, msg: string): never {
  throw { path, code, msg } satisfies Wrong;
}

function isObj(v: unknown): v is Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function obj(v: unknown, path: string): Obj {
  return isObj(v) ? v : wrong(path, 'type', 'ожидался объект { … }');
}

const member = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Adding zero turns -0 into 0 and rounds nothing: a valid shape reads back as it was written. */
function within(v: number, range: readonly [number, number], path: string): number {
  return v >= range[0] && v <= range[1] ? v + 0 : wrong(path, 'range', `число от ${range[0]} до ${range[1]}, а здесь ${v}`);
}

function num(o: Obj, key: string, path: string, range?: readonly [number, number]): number {
  const v = member(o, key);
  if (!finite(v)) return wrong(`${path}/${key}`, 'type', 'ожидалось число');
  return range === undefined ? v + 0 : within(v, range, `${path}/${key}`);
}

function color(o: Obj, key: string, path: string): string {
  const v = member(o, key);
  return isHexColor(v) ? v : wrong(`${path}/${key}`, 'format', 'ожидался цвет вида #rrggbb');
}

function list(o: Obj, key: string, path: string, min: number, max: number): unknown[] {
  const v = member(o, key);
  if (!Array.isArray(v)) return wrong(`${path}/${key}`, 'type', 'ожидался список [ … ]');
  if (v.length > max) return wrong(`${path}/${key}`, 'count', `не больше ${max}, а здесь ${v.length}`);
  if (v.length < min) return wrong(`${path}/${key}`, 'count', `не меньше ${min}, а здесь ${v.length}`);
  return v;
}

/** Numbers of a size, or coordinates within ±shapeSize. */
function point<T extends Vec2 | Vec3>(v: unknown, n: T['length'], path: string, range: readonly [number, number]): T {
  if (!Array.isArray(v) || v.length !== n || !v.every(finite)) {
    return wrong(path, 'type', n === 3 ? 'ожидались три числа [x, y, z]' : 'ожидались два числа');
  }
  if (v.some((x: number) => x < range[0] || x > range[1])) return wrong(path, 'range', `числа от ${range[0]} до ${range[1]}`);
  return v.map((x: number) => x + 0) as T;
}

const COORD: readonly [number, number] = [-LIMITS.shapeSize, LIMITS.shapeSize];

function vec3(o: Obj, key: string, path: string, range: readonly [number, number]): Vec3 {
  return point<Vec3>(member(o, key), 3, `${path}/${key}`, range);
}

/** Optional members stay absent when absent, so a copy has exactly the members its source had. */
function optional<T>(o: Obj, key: string, read: () => T, into: Obj): void {
  if (member(o, key) !== undefined) into[key] = read();
}

function mat(o: Obj, path: string, into: Obj): void {
  optional(o, 'mat', () => {
    const v = member(o, 'mat');
    return MATS.includes(v as PartMat) ? v : wrong(`${path}/mat`, 'format', `одно из: ${MATS.join(', ')}`);
  }, into);
}

function part(v: unknown, path: string): ShapePart {
  const o = obj(v, path);
  const kind = member(o, 'kind');
  const out: Obj = { kind };
  if (kind === 'box') {
    out.size = vec3(o, 'size', path, SIZE);
    out.at = vec3(o, 'at', path, COORD);
    optional(o, 'ry', () => num(o, 'ry', path), out);
  } else if (kind === 'cyl') {
    out.r = num(o, 'r', path, SIZE);
    optional(o, 'top', () => num(o, 'top', path, TOP), out);
    out.h = num(o, 'h', path, SIZE);
    out.at = vec3(o, 'at', path, COORD);
  } else if (kind === 'ball') {
    out.r = num(o, 'r', path, SIZE);
    out.at = vec3(o, 'at', path, COORD);
  } else {
    return wrong(`${path}/kind`, 'format', 'одно из: box, cyl, ball');
  }
  out.color = color(o, 'color', path);
  mat(o, path, out);
  return out as ShapePart;
}

function shape(v: unknown, path: string): ShapeSpec {
  const o = obj(v, path);
  const kind = member(o, 'kind');
  const out: Obj = { kind };
  switch (kind) {
    case 'parts':
      out.parts = list(o, 'parts', path, 1, LIMITS.shapeParts).map((p, i) => part(p, `${path}/parts/${i}`));
      return out as ShapeSpec;
    case 'model': {
      const asset = member(o, 'asset');
      out.asset = isAssetId(asset) && assetKind(asset) === 'model' ? asset : wrong(`${path}/asset`, 'format', 'ожидался файл модели (glb)');
      const yaw = member(o, 'yaw');
      out.yaw = YAWS.includes(yaw as number) ? yaw : wrong(`${path}/yaw`, 'format', `одно из: ${YAWS.join(', ')}`);
      out.height = num(o, 'height', path, MODEL_HEIGHT);
      out.color = color(o, 'color', path);
      optional(o, 'collide', () => list(o, 'collide', path, 1, LIMITS.shapeParts).map((p, i) => part(p, `${path}/collide/${i}`)), out);
      return out as ShapeSpec;
    }
    case 'tube':
      out.pts = list(o, 'pts', path, 2, LIMITS.tubePoints).map((p, i) => point<Vec3>(p, 3, `${path}/pts/${i}`, COORD));
      out.r = num(o, 'r', path, TUBE_R);
      out.color = color(o, 'color', path);
      mat(o, path, out);
      return out as ShapeSpec;
    case 'prism': {
      const axis = member(o, 'axis');
      out.axis = axis === 'y' || axis === 'z' ? axis : wrong(`${path}/axis`, 'format', 'одно из: y, z');
      const outline = list(o, 'outline', path, 3, LIMITS.outlinePoints).map((p, i) => point<Vec2>(p, 2, `${path}/outline/${i}`, COORD));
      out.outline = selfCrosses(outline) ? wrong(`${path}/outline`, 'invariant', 'контур пересекает сам себя') : outline;
      out.h = num(o, 'h', path, PRISM_H);
      out.color = color(o, 'color', path);
      mat(o, path, out);
      return out as ShapeSpec;
    }
    default:
      return wrong(`${path}/kind`, 'format', 'одно из: parts, model, tube, prism');
  }
}

/** UTF-8 bytes of a value as JSON; Infinity when it has none, as a cycle. */
function jsonBytes(v: unknown): number {
  try {
    const text = JSON.stringify(v);
    return text === undefined ? 0 : new TextEncoder().encode(text).length;
  } catch {
    return Infinity;
  }
}

/**
 * A shape as it may be stored: a fresh copy built from the members the model names, in the order it declares them, or
 * null after pushing one error. Numbers within the limits of the kind, colours '#rrggbb', an outline that does not
 * cross itself, at most LIMITS.shapeBytes as JSON as it came. Nothing is rounded, so a stored shape reads back as itself.
 */
export function validateShape(v: unknown, path: string, out: Issue[]): ShapeSpec | null {
  try {
    const copy = shape(v, path);
    const bytes = Math.max(jsonBytes(v), jsonBytes(copy));
    return bytes <= LIMITS.shapeBytes ? copy : wrong(path, 'size', `фигура не больше ${LIMITS.shapeBytes} байт в JSON`);
  } catch (e) {
    const w: Wrong = isObj(e) && typeof e.path === 'string' && typeof e.code === 'string' && typeof e.msg === 'string'
      ? { path: e.path, code: e.code as IssueCode, msg: e.msg }
      : { path, code: 'format', msg: 'фигура не прошла проверку' };
    out.push({ path: w.path, code: w.code, msg: w.msg, level: 'error' });
    return null;
  }
}

/** Twice the signed area of the triangle a, b, c: its sign tells on which side of a→b the point c lies. */
function orient(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Whether c, known to lie on the line through a and b, lies within the segment. */
function onSegment(a: Vec2, b: Vec2, c: Vec2): boolean {
  return Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
}

/** Whether two segments share a point, touching included. */
function meet(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  return (o1 === 0 && onSegment(a, b, c)) || (o2 === 0 && onSegment(a, b, d)) || (o3 === 0 && onSegment(c, d, a)) || (o4 === 0 && onSegment(c, d, b));
}

/**
 * Whether a closed outline crosses or touches itself. A point given twice in a row, the closing point among them, is
 * one point; an outline of fewer than three distinct points, or one that folds back along itself, counts as crossing.
 */
export function selfCrosses(ring: readonly Vec2[]): boolean {
  const pts: Vec2[] = [];
  for (const p of ring) {
    const last = pts[pts.length - 1];
    if (last === undefined || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
  }
  while (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  const n = pts.length;
  if (n < 3) return true;
  const at = (i: number) => pts[(i + n) % n];
  for (let i = 0; i < n; i++) {
    // Neighbouring edges share a corner; they cross only by folding back over each other.
    const a = at(i - 1);
    const b = at(i);
    const c = at(i + 1);
    if (orient(a, b, c) === 0 && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0) return true;
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (meet(at(i), at(i + 1), at(j), at(j + 1))) return true;
    }
  }
  return false;
}

/** The box a shape takes in its own frame, metres. A model is measured by its collision parts, or without them by its stand-in box, 0.6 × height wide. */
export function shapeBounds(shape: ShapeSpec): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const add = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    min[0] = Math.min(min[0], x0);
    min[1] = Math.min(min[1], y0);
    min[2] = Math.min(min[2], z0);
    max[0] = Math.max(max[0], x1);
    max[1] = Math.max(max[1], y1);
    max[2] = Math.max(max[2], z1);
  };
  const parts = (list: readonly ShapePart[]) => {
    for (const p of list) {
        const [x, y, z] = p.at;
        if (p.kind === 'box') {
          const c = Math.abs(Math.cos(p.ry ?? 0));
          const s = Math.abs(Math.sin(p.ry ?? 0));
          const hx = p.size[0] / 2;
          const hz = p.size[2] / 2;
          const ex = c * hx + s * hz;
          const ez = s * hx + c * hz;
          add(x - ex, y, z - ez, x + ex, y + p.size[1], z + ez);
        } else if (p.kind === 'cyl') {
          const r = Math.max(p.r, p.top ?? p.r);
          add(x - r, y, z - r, x + r, y + p.h, z + r);
        } else {
          add(x - p.r, y - p.r, z - p.r, x + p.r, y + p.r, z + p.r);
        }
      }
  };
  switch (shape.kind) {
    case 'parts':
      parts(shape.parts);
      break;
    case 'model': {
      if (shape.collide !== undefined && shape.collide.length > 0) {
        parts(shape.collide);
        break;
      }
      const half = MODEL_HALF * shape.height;
      add(-half, 0, -half, half, shape.height, half);
      break;
    }
    case 'tube':
      for (const [x, y, z] of shape.pts) add(x - shape.r, y - shape.r, z - shape.r, x + shape.r, y + shape.r, z + shape.r);
      break;
    case 'prism':
      for (const [u, v] of shape.outline) {
        if (shape.axis === 'y') add(u, 0, v, u, shape.h, v);
        else add(u, v, 0, u, v, shape.h);
      }
      break;
  }
  return { min: [min[0] + 0, min[1] + 0, min[2] + 0], max: [max[0] + 0, max[1] + 0, max[2] + 0] };
}
