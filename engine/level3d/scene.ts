// The 3D scene made of a level: a GLB file and what the GM said of it (shared/level.ts). The scene is a definition like
// that of any scene of code, so the walls, the fog and the doors are the engine's own.

import * as THREE from 'three';
import { viewsOver } from '../map3d/scene.ts';
import type { SceneBuilder, SceneDef } from '../scene.ts';
import { t } from '../../shared/i18n.ts';
import { placeLevel } from '../../shared/level.ts';
import type { Box3, LevelDoor, LevelPage, LevelSetup, Placed } from '../../shared/level.ts';
import type { Seen } from '../../shared/level-doors.ts';
import type { Vec3 } from '../../shared/model.ts';
import { LOOSE } from '../surfaces.ts';
import { planSteps } from './plan.ts';
import type { Triangles } from './plan.ts';

/** The name of a node in the stored model (shared/level-file.ts). */
const NODE = /^n(\d+)$/;
/** The one file of the scene. */
const MODEL = 'level';
/** Surfaces this near to the height where the roof begins lie on it, metres. */
const SEAM = 0.02;
/** The entrance is looked for from this high over the floor, under the ceiling: `entranceOf` starts 3 m over the spawn. */
const EYES = 1.8;

/** What only the page finds in the model, for the GM who puts it right (engine/gm/level-editor.ts). */
export interface LevelFound {
  /** Where the roof begins, metres over the lowest point, said by the GM or found here; null: there is none. */
  roof: number | null;
  /** Every part by its name in the stored model and the box of all it holds, in the units of the file. */
  parts: Map<string, Box3>;
  /** The same parts as they lie in one another; what the file calls them only the GM's page is told. */
  tree: Seen[];
  /** What the page will find when the level is set up so: the roof in metres over its lowest point, the entrance in the units of the file. */
  guess(l: LevelSetup): Generator<void, { roof: number | null; entry: Vec3 | null }, void>;
}

/** Turns, scales and shifts the model to where it stands in the world. */
export const levelMatrix = ({ turn, shift }: Placed, scale: number): THREE.Matrix4 =>
  new THREE.Matrix4().makeRotationY(turn).scale(new THREE.Vector3(scale, scale, scale)).setPosition(...shift);

/** What `tipped` of shared/level.ts does to a point. */
export const tipMatrix = (times: number): THREE.Matrix4 => {
  const m = new THREE.Matrix4();
  const quarter = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
  for (let n = ((times % 4) + 4) % 4; n > 0; n--) m.premultiply(quarter);
  return m;
};
/** The model of the scene, or a part of it, stood up as the level says. */
function modelOf(b: SceneBuilder, l: LevelSetup, pick: { only: string } | { without: string[] } | undefined): THREE.Group {
  const model = b.asset(MODEL, pick);
  if (l.tip) {
    model.matrixAutoUpdate = false;
    model.matrix.copy(tipMatrix(l.tip));
    model.matrixWorldNeedsUpdate = true;
  }
  return model;
}
/** What the table calls a door: those without a name of their own are told apart by a number. */
export function doorName(doors: readonly LevelDoor[], door: LevelDoor): string {
  if (door.name) return door.name;
  const n = doors.filter((d) => !d.name).findIndex((d) => d.id === door.id) + 1;
  return n > 1 ? t`Дверь ${n}` : t('Дверь');
}
const without = (l: LevelSetup): { without: string[] } | undefined => (l.doors.length > 0 ? { without: l.doors.map((x) => x.node) } : undefined);

interface Part { mesh: THREE.Mesh; matrix: THREE.Matrix4 }

/** The meshes of a model and where they stand in the world. */
function partsOf(model: THREE.Object3D, world: THREE.Matrix4): Part[] {
  const out: Part[] = [];
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (o instanceof THREE.Mesh && o.geometry.attributes.position) out.push({ mesh: o, matrix: world.clone().multiply(o.matrixWorld) });
  });
  return out;
}

function boxesOf(model: THREE.Object3D): Pick<LevelFound, 'parts' | 'tree'> {
  const parts: LevelFound['parts'] = new Map();
  const tree: Seen[] = [];
  const visit = (o: THREE.Object3D, into: Seen[]): THREE.Box3 => {
    const i = NODE.exec(o.name)?.[1];
    const seen: Seen = { i: Number(i), name: '', box: null, at: new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).toArray(), children: [] };
    if (i !== undefined) into.push(seen);
    const box = new THREE.Box3();
    if (o instanceof THREE.Mesh && o.geometry.attributes.position) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box.copy(o.geometry.boundingBox!).applyMatrix4(o.matrixWorld);
    }
    for (const child of o.children) box.union(visit(child, i === undefined ? into : seen.children));
    if (i !== undefined && !box.isEmpty()) parts.set(o.name, seen.box = { min: box.min.toArray(), max: box.max.toArray() });
    return box;
  };
  model.updateMatrixWorld(true);
  visit(model, tree);
  return { parts, tree };
}

type Steps<T> = Generator<void, T, void>;
/** Points or corners gone through in one step (engine/core/steps.ts). */
const EACH = 16_384;
const pause = (i: number): boolean => i % EACH === EACH - 1;

interface Shape {
  /** World metres, three numbers a point. */
  points: Float32Array;
  /** The points of the triangles, as the file has them and with the outer side out. */
  own: ArrayLike<number>;
  corners: ArrayLike<number>;
}

function* shapeOf({ mesh, matrix }: Part): Steps<Shape> {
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
  if (matrix.determinant() >= 0) return { points, own, corners: own };
  // a mirrored part turns its faces inside out
  const corners = Uint32Array.from(own);
  for (let i = 0; i + 2 < corners.length; i += 3) {
    corners[i + 1] = own[i + 2];
    corners[i + 2] = own[i + 1];
  }
  return { points, own, corners };
}

const trianglesOf = (parts: readonly Part[]): Triangles => function* (each) {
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

/** The triangles of a mesh whose corners are `corners` as a mesh of their own, in the same place. */
function* pieceOf(mesh: THREE.Mesh, corners: Uint32Array): Steps<THREE.Mesh> {
  // the points that stay, in the order they are met: one more than the new place of each, 0 for the rest
  const place = new Uint32Array(mesh.geometry.attributes.position.count);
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
  const geometry = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(mesh.geometry.attributes as Record<string, THREE.BufferAttribute>)) {
    const attribute = new THREE.BufferAttribute(new Float32Array(points * a.itemSize), a.itemSize);
    for (let i = 0; i < points; i++) {
      for (let k = 0; k < a.itemSize; k++) attribute.array[i * a.itemSize + k] = a.getComponent(from[i], k);
      if (pause(i)) yield;
    }
    geometry.setAttribute(name, attribute);
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const piece = new THREE.Mesh(geometry, mesh.material);
  piece.matrixAutoUpdate = false;
  piece.matrix.copy(mesh.matrixWorld);
  return piece;
}

/** What of the model lies wholly over `y`, and the rest. The tops of the walls that end there stay with the walls. */
function* splitAt(parts: readonly Part[], y: number): Steps<{ roof: THREE.Group; rest: THREE.Group }> {
  const [roof, rest] = [new THREE.Group(), new THREE.Group()];
  for (const part of parts) {
    // the piece keeps the order its file has: a mirrored part is turned right when it is drawn
    const { points: p, own, corners } = yield* shapeOf(part);
    // both in one array: what goes with the roof from its beginning, the rest from its end
    const sorted = new Uint32Array(corners.length - (corners.length % 3));
    let [over, under] = [0, sorted.length];
    for (let i = 0; i + 2 < corners.length; i += 3) {
      const [a, b, c] = [corners[i] * 3, corners[i + 1] * 3, corners[i + 2] * 3];
      const [ya, yb, yc] = [p[a + 1], p[b + 1], p[c + 1]];
      const top = Math.max(ya, yb, yc) <= y + SEAM && (p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[c] - p[a]) * (p[b + 2] - p[a + 2]) < 0;
      const at = Math.min(ya, yb, yc) >= y - SEAM && !top ? (over += 3) - 3 : (under -= 3);
      sorted[at] = own[i];
      sorted[at + 1] = own[i + 1];
      sorted[at + 2] = own[i + 2];
      if (pause(i / 3)) yield;
    }
    if (over > 0) roof.add(yield* pieceOf(part.mesh, sorted.subarray(0, over)));
    if (under < sorted.length) rest.add(yield* pieceOf(part.mesh, sorted.subarray(under)));
  }
  return { roof, rest };
}

/** @param tell called once the scene is being built */
export function sceneOfLevel({ meta, url, level }: LevelPage, tell?: (found: LevelFound) => void): SceneDef {
  const place = placeLevel(level);
  const { turn, shift, size: [w, h, d] } = place;
  return {
    title: meta.title,
    ...(meta.subtitle ? { subtitle: meta.subtitle } : {}),
    lighting: level.light ?? 'day',
    fog: null,
    assets: { [MODEL]: url },
    views: viewsOver(w, d),
    bounds: { min: [0, -0.5, 0], max: [w, h + 1, d] },
    shadow: { radius: Math.hypot(w, d) / 2 + 2, center: [w / 2, 0, d / 2] },
    *build(b) {
      const stand = [...shift, turn, level.scale] as const;
      const model = modelOf(b, level, without(level));
      const parts = partsOf(model, levelMatrix(place, level.scale));
      const said = typeof level.cut === 'number' ? place.at([0, level.cut, 0])[1] : undefined;
      const plan = level.cut === undefined || !level.entry ? yield* planSteps(trianglesOf(parts), w, d, said) : null;
      const cut = level.cut === null ? null : said ?? plan!.roof;
      // the tops of the walls the cutaway leaves are no floor (engine/surfaces.ts)
      b.level().userData[LOOSE] = cut ?? Infinity;
      tell?.({
        roof: cut, ...boxesOf(modelOf(b, level, undefined)),
        *guess(l) {
          const at = placeLevel(l);
          const world = levelMatrix(at, l.scale);
          const over = typeof l.cut === 'number' ? at.at([0, l.cut, 0])[1] : undefined;
          const { roof, entry } = yield* planSteps(trianglesOf(partsOf(modelOf(b, l, without(l)), world)), at.size[0], at.size[2], over);
          return { roof, entry: entry && new THREE.Vector3(...entry).applyMatrix4(world.invert()).toArray() };
        },
      });
      const { roof, rest } = cut === null ? { roof: null, rest: model } : yield* splitAt(parts, cut);
      // a file may hold nothing but its doors, or nothing under the cut
      if (cut === null ? parts.length > 0 : rest.children.length > 0) yield* b.kit().modelSteps(rest, ...stand);
      if (roof && roof.children.length > 0) yield* b.roof.modelSteps(roof, ...stand);
      for (const door of level.doors) {
        const [x, , z] = place.at([door.hinge[0], 0, door.hinge[1]]);
        b.object({
          id: door.id, name: doorName(level.doors, door), door: { hinge: [x, z], angle: door.angle },
          ...(door.free ? { traits: { control: { who: 'party', may: ['operate'] } } } : {}),
        }, (k) => k.model(modelOf(b, level, { only: door.node }), ...stand));
        yield;
      }
      const [x, y, z] = level.entry ? place.at(level.entry) : plan!.entry ?? [w / 2, 0, d / 2];
      b.spawn(x, y + EYES - 3, z);
    },
  };
}
