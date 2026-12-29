// A model cut level at heights: what is under each of them stays, what is over goes with the storey over it or with the
// roof. A wall that spans a height is cut there, both its halves closed again: the lower one has a top to look at when the
// upper is hidden, and neither is hollow for the sight (shared/sight/solids.ts).

import * as THREE from 'three';
import type { Triangles } from './raster.ts';

type Steps<T> = Generator<void, T, void>;
/** Points or corners gone through in one step (engine/core/steps.ts). */
const EACH = 16_384;
export const pause = (i: number): boolean => i % EACH === EACH - 1;
/** Surfaces this near to a height lie on it, metres. */
const SEAM = 0.02;
/** A corner this near to a height is where the edge is cut, metres. */
const AT = 0.001;
/** Points this near are one, a metre by it. */
const GRAIN = 1000;
/** Corners along a straight edge would be left out of a cover and leave it open: so much of a bend keeps them. */
const BEND = 1e-6;
/** The mark of a triangle that spans a height. */
const SPANS = 255;

/** A mesh of a model and where it stands in the world. */
export interface Part { mesh: THREE.Mesh; matrix: THREE.Matrix4 }

interface Shape {
  /** World metres, three numbers a point. */
  points: Float32Array;
  /** The points of the triangles with the outer side out. */
  corners: ArrayLike<number>;
  /** The file has them the other way round: a mirrored part turns its faces inside out. */
  mirrored: boolean;
}

export function* shapeOf({ mesh, matrix }: Part): Steps<Shape> {
  const { position } = mesh.geometry.attributes;
  const points = new Float32Array(position.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(matrix);
    points[i * 3] = v.x;
    points[i * 3 + 1] = v.y;
    points[i * 3 + 2] = v.z;
    if (pause(i)) yield;
  }
  let own: ArrayLike<number> | undefined = mesh.geometry.index?.array;
  if (!own) {
    const all = new Uint32Array(position.count);
    for (let i = 0; i < all.length; i++) all[i] = i;
    own = all;
  }
  const mirrored = matrix.determinant() < 0;
  return { points, corners: mirrored ? turned(own) : own, mirrored };
}
/** The triangles the other way round. */
export function turned(corners: ArrayLike<number>): Uint32Array {
  const out = Uint32Array.from(corners);
  for (let i = 0; i + 2 < out.length; i += 3) [out[i + 1], out[i + 2]] = [corners[i + 2], corners[i + 1]];
  return out;
}

/** Of all the parts, where they stand in the world. */
export const trianglesOf = (parts: readonly Part[]): Triangles => function* (each) {
  for (const part of parts) {
    const { points: p, corners } = yield* shapeOf(part);
    for (let i = 0; i + 2 < corners.length; i += 3) {
      const [a, b, c] = [corners[i] * 3, corners[i + 1] * 3, corners[i + 2] * 3];
      each(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]);
      if (pause(i / 3)) yield;
    }
    yield;
  }
};

type P3 = readonly [number, number, number];
/** A point a cut made: on the edge between two of the file, or on the cover of a cut, over the point `a`. */
interface Made { at: P3; a: number; b: number; k: number; cover?: 1 | -1 }
/** The points of a part, those of the file first. */
class Points {
  readonly made: Made[] = [];
  private readonly known = new Map<string, number>();
  private readonly file: Float32Array;
  private readonly own: number;
  constructor(file: Float32Array) {
    this.file = file;
    this.own = file.length / 3;
  }
  at(i: number): P3 {
    return i < this.own ? [this.file[i * 3], this.file[i * 3 + 1], this.file[i * 3 + 2]] : this.made[i - this.own].at;
  }
  height(i: number): number {
    return i < this.own ? this.file[i * 3 + 1] : this.made[i - this.own].at[1];
  }
  add(m: Made): number {
    return this.own + this.made.push(m) - 1;
  }
  /** The point at a height of the edge between two points; the same one for both triangles of the edge. */
  between(p: number, q: number, y: number): number {
    const [a, b] = p < q ? [p, q] : [q, p];
    const key = `${a}:${b}:${y}`;
    let i = this.known.get(key);
    if (i === undefined) {
      const [u, v] = [this.at(a), this.at(b)];
      const k = (y - u[1]) / (v[1] - u[1]);
      this.known.set(key, i = this.add({ at: [u[0] + (v[0] - u[0]) * k, y, u[2] + (v[2] - u[2]) * k], a, b, k }));
    }
    return i;
  }
}

/** An edge along a height that one triangle has and no other on the same side of it: there a wall was cut open. */
interface Edge { part: number; piece: number; from: number; to: number; ends: readonly [string, string] }
/** The edges at one height of what is under it or over it. */
class Rim {
  private readonly out = new Map<string, Edge[]>();
  add(e: Edge): void {
    const [from, to] = e.ends;
    if (from === to) return;
    // two triangles that share an edge go along it both ways
    const back = this.out.get(to);
    const met = back?.findIndex((o) => o.ends[1] === from) ?? -1;
    if (met >= 0) back!.splice(met, 1);
    else this.out.set(from, [...(this.out.get(from) ?? []), e]);
  }
  /** The edges that make rings; the rest stay. */
  *rings(): Generator<Edge[]> {
    const left: Edge[] = [];
    for (const list of this.out.values()) {
      while (list.length > 0) {
        const ring = [list.pop()!];
        while (ring[ring.length - 1].ends[1] !== ring[0].ends[0]) {
          const next = this.out.get(ring[ring.length - 1].ends[1])?.pop();
          if (!next) break;
          ring.push(next);
        }
        if (ring[ring.length - 1].ends[1] === ring[0].ends[0]) yield ring;
        else left.push(...ring);
      }
    }
    for (const e of left) this.out.set(e.ends[0], [...(this.out.get(e.ends[0]) ?? []), e]);
  }
  *rest(): Generator<Edge> {
    for (const list of this.out.values()) yield* list;
  }
}

interface Work { part: Part; points: Points; mirrored: boolean; corners: ArrayLike<number>; of: Uint8Array; sizes: number[]; more: number[][] }

/**
 * The model cut at heights that go up: what lies under the first of them, between it and the next and so on. What ends at a
 * height stays under it, with its top.
 */
export function* cutAt(parts: readonly Part[], heights: readonly number[]): Steps<THREE.Group[]> {
  // of storeys that begin at one height all but the last are empty
  const planes = [...new Set(heights)].map((y) => ({ y, first: heights.indexOf(y), last: heights.lastIndexOf(y) }));
  const works: Work[] = [];
  const whole = planes.map(() => [new Rim(), new Rim()] as const);
  for (const [n, part] of parts.entries()) {
    const { points: file, corners, mirrored } = yield* shapeOf(part);
    const points = new Points(file);
    const count = Math.floor(corners.length / 3);
    const w: Work = { part, points, mirrored, corners, of: new Uint8Array(count), sizes: [0, ...heights].map(() => 0), more: [0, ...heights].map(() => []) };
    works.push(w);
    const rims = planes.map(() => [new Rim(), new Rim()] as const);
    const name = (i: number): string => {
      const [x, , z] = points.at(i);
      return `${Math.round(x * GRAIN)}:${Math.round(z * GRAIN)}`;
    };
    const edges = (piece: number, ring: readonly number[]): void => {
      for (const [i, from] of ring.entries()) {
        const to = ring[(i + 1) % ring.length];
        for (const [p, { y, first }] of planes.entries()) {
          if (Math.abs(points.height(from) - y) > SEAM || Math.abs(points.height(to) - y) > SEAM) continue;
          rims[p][piece <= first ? 0 : 1].add({ part: n, piece, from, to, ends: [name(from), name(to)] });
        }
      }
    };
    for (let i = 0; i < count; i++) {
      if (pause(i)) yield;
      const [a, b, c] = [corners[i * 3], corners[i * 3 + 1], corners[i * 3 + 2]];
      const [ya, yb, yc] = [file[a * 3 + 1], file[b * 3 + 1], file[c * 3 + 1]];
      const [low, high] = [Math.min(ya, yb, yc), Math.max(ya, yb, yc)];
      const near = planes.some(({ y }) => low <= y + SEAM && high >= y - SEAM);
      let k = heights.length;
      if (!near) {
        while (k > 0 && low < heights[k - 1]) k--;
      } else if (planes.some(({ y }) => low < y - SEAM && high > y + SEAM)) {
        w.of[i] = SPANS;
        let ring = [a, b, c];
        for (const { y, first, last } of planes) {
          const [under, over] = halves(points, ring, y);
          const at = first;
          if (under.length > 2) {
            fan(w.more[at], under);
            edges(at, under);
          }
          ring = over;
          k = last + 1;
          if (ring.length < 3) break;
        }
        if (ring.length > 2) {
          fan(w.more[k], ring);
          edges(k, ring);
        }
        continue;
      } else {
        const up = (file[b * 3] - file[a * 3]) * (file[c * 3 + 2] - file[a * 3 + 2]) - (file[c * 3] - file[a * 3]) * (file[b * 3 + 2] - file[a * 3 + 2]) < 0;
        while (k > 0 && (low < heights[k - 1] - SEAM || (up && high <= heights[k - 1] + SEAM))) k--;
        edges(k, [a, b, c]);
      }
      w.of[i] = k;
      w.sizes[k]++;
    }
    for (const [p, { y }] of planes.entries()) {
      for (const [side, rim] of rims[p].entries()) {
        cover(works, [...rim.rings()], y, side === 0 ? 1 : -1);
        // a wall may be of several materials, each a part of its own
        for (const e of rim.rest()) whole[p][side].add(e);
      }
    }
    yield;
  }
  for (const [p, { y }] of planes.entries()) for (const [side, rim] of whole[p].entries()) cover(works, [...rim.rings()], y, side === 0 ? 1 : -1);

  const pieces = [0, ...heights].map(() => new THREE.Group());
  for (const { part, points, mirrored, corners, of, sizes, more } of works) {
    const all = sizes.map((n, k) => {
      const out = new Uint32Array(n * 3 + more[k].length);
      out.set(more[k], n * 3);
      return out;
    });
    const ends = sizes.map(() => 0);
    for (let i = 0; i < of.length; i++) {
      if (pause(i)) yield;
      const k = of[i];
      if (k === SPANS) continue;
      for (let c = 0; c < 3; c++) all[k][ends[k]++] = corners[i * 3 + c];
    }
    // a piece keeps the order its file has: a mirrored part is turned right when it is drawn
    for (const [k, own] of all.entries()) if (own.length > 0) pieces[k].add(yield* pieceOf(part, points.made, mirrored ? turned(own) : own));
  }
  return pieces;
}

/** A flat ring of points as triangles. */
function fan(into: number[], ring: readonly number[]): void {
  for (let i = 2; i < ring.length; i++) into.push(ring[0], ring[i - 1], ring[i]);
}

/** What of a flat ring is under a height and what over it. */
function halves(points: Points, ring: readonly number[], y: number): [number[], number[]] {
  const [under, over]: [number[], number[]] = [[], []];
  const side = (i: number): number => {
    const d = points.height(i) - y;
    return Math.abs(d) <= AT ? 0 : Math.sign(d);
  };
  for (const [i, p] of ring.entries()) {
    const q = ring[(i + 1) % ring.length];
    const [s, t] = [side(p), side(q)];
    if (s <= 0) under.push(p);
    if (s >= 0) over.push(p);
    if (s * t < 0) {
      const m = points.between(p, q, y);
      under.push(m);
      over.push(m);
    }
  }
  // one that only touches the height is on one side
  const flat = (half: number[]): boolean => half.every((i) => side(i) === 0);
  return [flat(under) ? [] : under, flat(over) ? [] : over];
}

/** Closes what was cut open along these rings: a cover facing up (1) over what is under the height, facing down (-1) under what is over it. */
function cover(works: readonly Work[], rings: readonly Edge[][], y: number, facing: 1 | -1): void {
  const flat = rings.map((ring) => {
    // the cover goes along each edge the other way
    const edges = [...ring].reverse();
    const line = edges.map((e) => {
      const [x, , z] = works[e.part].points.at(e.to);
      return new THREE.Vector2(x, facing > 0 ? -z : z);
    });
    return { edges, line, area: THREE.ShapeUtils.area(line) };
  });
  const outer = flat.filter((r) => r.area > 0).sort((a, b) => a.area - b.area).map((r) => ({ ...r, holes: [] as typeof flat }));
  for (const hole of flat) if (hole.area < 0) outer.find((o) => o.area > -hole.area && inside(hole.line[0], o.line))?.holes.push(hole);
  for (const o of outer) {
    const edges = [o, ...o.holes].flatMap((r) => r.edges);
    const { part, piece } = o.edges[0];
    const { points, more } = works[part];
    const top = edges.map((e) => {
      const [x, , z] = works[e.part].points.at(e.to);
      // a point of another part has nothing but its place to give
      return points.add({ at: [x, y, z], a: e.part === part ? e.to : -1, b: -1, k: 0, cover: facing });
    });
    const bent = (r: { line: THREE.Vector2[] }): THREE.Vector2[] => r.line.map(({ x, y: z }) => new THREE.Vector2(x + z * z * BEND, z + x * x * BEND));
    for (const t of THREE.ShapeUtils.triangulateShape(bent(o), o.holes.map(bent))) more[piece].push(...t.map((i) => top[i]));
  }
}

function inside(p: THREE.Vector2, line: readonly THREE.Vector2[]): boolean {
  let is = false;
  for (const [i, a] of line.entries()) {
    const b = line[(i + 1) % line.length];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) is = !is;
  }
  return is;
}

/** The triangles of a mesh whose corners are `corners` as a mesh of their own, in the same place. */
export function* pieceOf({ mesh, matrix }: Part, made: readonly Made[], corners: Uint32Array): Steps<THREE.Mesh> {
  const own = mesh.geometry.attributes.position.count;
  // the points that stay, in the order they are met: one more than the new place of each, 0 for the rest
  const place = new Uint32Array(own + made.length);
  const from = new Uint32Array(Math.min(corners.length, place.length));
  const index = new Uint32Array(corners.length);
  let points = 0;
  for (let i = 0; i < corners.length; i++) {
    const old = corners[i];
    if (place[old] === 0) {
      from[points] = old;
      place[old] = ++points;
    }
    index[i] = place[old] - 1;
    if (pause(i)) yield;
  }
  const back = matrix.clone().invert();
  const geometry = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(mesh.geometry.attributes as Record<string, THREE.BufferAttribute>)) {
    /** What a point has of this attribute. */
    const of = (i: number, k: number): number => {
      if (i < 0) return name.startsWith('color') ? 1 : 0;
      if (i < own) return a.getComponent(i, k);
      const m = made[i - own];
      return m.b < 0 ? of(m.a, k) : of(m.a, k) * (1 - m.k) + of(m.b, k) * m.k;
    };
    const attribute = new THREE.BufferAttribute(new Float32Array(points * a.itemSize), a.itemSize);
    for (let i = 0; i < points; i++) {
      const m = from[i] < own ? undefined : made[from[i] - own];
      const said = m && (name === 'position' ? new THREE.Vector3(...m.at).applyMatrix4(back)
        // straight up in the world, as the mesh lies
        : name === 'normal' && m.cover ? new THREE.Vector3(matrix.elements[1], matrix.elements[5], matrix.elements[9]).multiplyScalar(m.cover).normalize() : undefined);
      for (let k = 0; k < a.itemSize; k++) attribute.array[i * a.itemSize + k] = said ? said.getComponent(k) : of(from[i], k);
      if (pause(i)) yield;
    }
    geometry.setAttribute(name, attribute);
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const piece = new THREE.Mesh(geometry, mesh.material);
  piece.name = mesh.name;
  piece.matrixAutoUpdate = false;
  piece.matrix.copy(mesh.matrixWorld);
  return piece;
}
