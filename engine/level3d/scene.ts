// The 3D scene made of a level: a GLB file and what the GM said of it (shared/level.ts). The scene is a definition like
// that of any scene of code, so the walls, the fog and the doors are the engine's own.

import * as THREE from 'three';
import { PLACE_RISE, PLACE_VIEW, viewsOver } from '../map3d/scene.ts';
import type { SceneBuilder, SceneDef } from '../scene.ts';
import { bothWords, lang, t } from '../../shared/i18n.ts';
import { starter } from '../../shared/starter.ts';
import { FLOOR_SLACK } from '../../shared/map2d.ts';
import { placeLevel } from '../../shared/level.ts';
import type { Box3, LevelDoor, LevelFloor, LevelPage, LevelSetup, Placed } from '../../shared/level.ts';
import type { Seen } from '../../shared/level-doors.ts';
import type { Vec3 } from '../../shared/model.ts';
import type { BothWords } from '../../shared/protocol/relay.ts';
import { levelAt } from '../levels.ts';
import { LOOSE } from '../surfaces.ts';
import { cutAt, trianglesOf } from './cut.ts';
import type { Part } from './cut.ts';
import { lastSteps } from './last-steps.ts';
import { planSteps } from './plan.ts';
import type { Storey } from './plan.ts';

/** The name of a node in the stored model (shared/level-file.ts). */
const NODE = /^n(\d+)$/;
/** The one file of the scene. */
const MODEL = 'level';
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
  /** The storeys the level seems to have, metres over its lowest point; null: not looked for. */
  storeys: Storey[] | null;
  /** What the page will find when the level is set up so, whatever storeys the GM named: heights in metres over its lowest point, the entrance in the units of the file. */
  guess(l: LevelSetup): Generator<void, { roof: number | null; entry: Vec3 | null; storeys: Storey[] }, void>;
}

/** What a storey is called on the page: its own name, or its number. */
export const floorName = (floors: readonly LevelFloor[], i: number): string => floors[i].name || t`Этаж ${i + 1}`;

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
/** What the table calls a door the GM gave no name: they are told apart by a number. */
function doorWords(doors: readonly LevelDoor[], door: LevelDoor): BothWords {
  const n = doors.filter((d) => !d.name).findIndex((d) => d.id === door.id) + 1;
  const { ru, en } = n > 1 ? bothWords('Дверь {0}') : bothWords('Дверь');
  return { ru: ru.replace('{0}', String(n)), en: en.replace('{0}', String(n)) };
}
export const doorName = (doors: readonly LevelDoor[], door: LevelDoor): string => door.name || doorWords(doors, door)[lang()];
const without = (l: LevelSetup): { without: string[] } | undefined => (l.doors.length > 0 ? { without: l.doors.map((x) => x.node) } : undefined);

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

/** @param tell called once the scene is being built */
export function sceneOfLevel({ meta, url, level }: LevelPage, tell?: (found: LevelFound) => void): SceneDef {
  const place = placeLevel(level);
  const { turn, shift, size: [w, h, d] } = place;
  const floors = (level.floors ?? []).map((f, i, all) => ({ id: f.id, name: floorName(all, i), y: place.at([0, f.y, 0])[1], slack: FLOOR_SLACK }));
  return {
    title: meta.title,
    ...(meta.subtitle ? { subtitle: meta.subtitle } : {}),
    lighting: level.light ?? 'day',
    fog: null,
    ...(floors.length > 0 ? { levels: floors, storeys: true as const } : {}),
    assets: { [MODEL]: url },
    views: viewsOver(w, d, h),
    bounds: { min: [0, -0.5, 0], max: [w, h + 1, d] },
    shadow: { radius: Math.hypot(w, d) / 2 + 2, center: [w / 2, 0, d / 2] },
    *build(b) {
      const stand = [...shift, turn, level.scale] as const;
      const model = modelOf(b, level, without(level));
      const parts = partsOf(model, levelMatrix(place, level.scale));
      const said = typeof level.cut === 'number' ? place.at([0, level.cut, 0])[1] : undefined;
      const plan = level.cut === undefined || !level.entry || floors.length > 0
        ? yield* planSteps(trianglesOf(parts), w, d, { cut: said, ...(floors.length > 0 ? { floors: floors.map((f) => f.y) } : {}) }) : null;
      const cut = level.cut === null ? null : said ?? plan!.roof;
      // where each storey over the lowest begins, and then the roof
      const heights = [...(floors.length > 0 ? plan!.storeys.slice(1).map((s) => s.under) : []), ...(cut === null ? [] : [cut])];
      // the tops of the walls the cutaway or a storey taken off leaves are no floor (engine/surfaces.ts)
      for (const [i, l] of b.levels.entries()) b.level(l.id).userData[LOOSE] = heights[i] ?? Infinity;
      tell?.({
        roof: cut, storeys: plan === null || floors.length > 0 ? null : plan.storeys, ...boxesOf(modelOf(b, level, undefined)),
        *guess(l) {
          const at = placeLevel(l);
          const world = levelMatrix(at, l.scale);
          const over = typeof l.cut === 'number' ? at.at([0, l.cut, 0])[1] : undefined;
          const { roof, entry, storeys } = yield* planSteps(trianglesOf(partsOf(modelOf(b, l, without(l)), world)), at.size[0], at.size[2], { cut: over });
          return { roof, storeys, entry: entry && new THREE.Vector3(...entry).applyMatrix4(world.invert()).toArray() };
        },
      });
      // a roof said to begin under the floor of a storey takes that storey along
      const pieces = heights.length === 0 ? [model] : yield* cutAt(parts, heights.map((_, i) => Math.min(...heights.slice(i))));
      for (const [i, piece] of pieces.entries()) {
        // a file may hold nothing but its doors, or nothing under a cut
        if (parts.length === 0 || (heights.length > 0 && piece.children.length === 0)) continue;
        yield* (cut !== null && i === pieces.length - 1 ? b.roof : b.kit(b.levels[i].id)).modelSteps(piece, ...stand);
      }
      for (const [i, { id }] of floors.slice(0, -1).entries()) {
        const steps = yield* lastSteps(trianglesOf(parts), partsOf(pieces[i + 1], levelMatrix(place, level.scale)), { w, d, floor: floors[i + 1].y });
        if (steps === null) continue;
        // the storey they were cut off with hides what they hide: the sight has them once
        const kit = b.kit(id);
        kit.sight = false;
        yield* kit.modelSteps(steps, ...stand);
        kit.sight = true;
      }
      for (const door of level.doors) {
        // the record of a door keeps the name as the first page that opened it gave it, whoever reads it later
        if (!door.name) starter.called(door.id, doorWords(level.doors, door).ru, doorName(level.doors, door));
        const [x, , z] = place.at([door.hinge[0], 0, door.hinge[1]]);
        const foot = new THREE.Box3();
        for (const { mesh, matrix } of partsOf(modelOf(b, level, { only: door.node }), levelMatrix(place, level.scale))) {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          foot.union(mesh.geometry.boundingBox!.clone().applyMatrix4(matrix));
        }
        b.object({
          id: door.id, name: doorName(level.doors, door), level: b.levels[levelAt(b.levels.map((def) => ({ def })), foot.min.y)].id, door: { hinge: [x, z], angle: door.angle },
          ...(door.free ? { traits: { control: { who: 'party', may: ['operate'] } } } : {}),
        }, (k) => k.model(modelOf(b, level, { only: door.node }), ...stand));
        yield;
      }
      for (const p of level.places ?? []) {
        const [x, y, z] = place.at(p.at);
        const on = b.levels[levelAt(b.levels.map((def) => ({ def })), y)].id;
        b.place({ id: p.id, name: p.name, note: p.note ?? '', level: on, at: [x, y + PLACE_RISE, z], view: PLACE_VIEW }, p.gm);
      }
      const [x, y, z] = level.entry ? place.at(level.entry) : plan!.entry ?? [w / 2, 0, d / 2];
      b.spawn(x, y + EYES - 3, z);
    },
  };
}
