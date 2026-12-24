// engine/parts.ts
// Parts of the map: named groups of a scene (one per zone: start, store, hub, …) that the engine hides whole. A part
// is every object tagged `userData.part = <id>` (by the scene itself, as a scene's own merged static, or by `b.part`),
// plus the loose things of a level that lie inside its box. One list of boxes, `mapParts`, serves the page and the
// sight file of the fog of war.
//
// A view hides a part whose box is out of the camera's view, at any distance: its sun shadow stays, since the scene's
// shadow map holds every part whatever the view (engine/world/sun-shadows.ts). A part in the view is hidden only where
// hiding it shows nothing: past a distance the scene opted into (the part's own `far`, the far end of the scene's fog)
// or when it covers under PART_MIN_PX pixels. Distances run from the camera's position to the part's box, never from
// the camera's target (which a grab moves). A part hides from the camera alone: its objects leave layer 0 for
// PART_HIDDEN_LAYER, which the camera does not draw and rays for the ground and the camera's floor still ask (a figurine
// standing there keeps standing), and the part's members get the mark PART_HIDDEN. `visible` stays another layer's
// to write. The lights of a hidden part stay on: they reach past its box, onto the floor of the room in view, and a light
// more or less changes the program of every lit material of the scene. GM and players alike; under the fog of war a part with nothing explored in it is not drawn at all (`setKnown`).
//
// A decorative loop can name its part and a point: it runs near the camera, steps slowly past its distance, and stands
// in its rest pose beyond twice that; only a loop that names its part rests while that part is hidden (`decorMode`).
// A loop with no place goes along with frames drawn for something else and steps slowly alone.

import * as THREE from 'three';
import { isId } from '../shared/ids.ts';
import type { Vec3 } from '../shared/model.ts';

/** The userData key that names an object's part. */
export const PART_KEY = 'part';
/** The userData mark of a member of a hidden part: drawn again when its part is. */
export const PART_HIDDEN = 'partHidden';
/** The layer the objects of a hidden part move to from layer 0: rays ask it, the camera does not draw it. */
export const PART_HIDDEN_LAYER = 29;
/** A part in the view that covers fewer pixels than this (radius of its box or shadow, on screen) is hidden. */
export const PART_MIN_PX = 2;
/** A decorative loop with a place runs within this distance (times the detail scale, unless it declares its own). */
export const DECOR_FAR_M = 30;
/** Past its distance a loop steps slowly; past this many times its distance it rests. */
export const SLOW_BAND = 2;

/** A part of the map: its id and world box, in metres. */
export interface MapPart { id: string; min: Vec3; max: Vec3 }

const down = (n: number) => Math.floor(n * 1000 + 1e-6) / 1000 + 0;
const up = (n: number) => Math.ceil(n * 1000 - 1e-6) / 1000 + 0;

/**
 * The parts of a built scene, the one list the page and the sight file read: every object whose `userData.part` is an
 * id gives its world box (an object inside a tagged one is part of that one); the boxes of one id (one per level) are
 * joined, rounded outwards to the mm and sorted by id.
 */
export function mapParts(root: THREE.Object3D): MapPart[] {
  root.updateMatrixWorld(true);
  return [...tagged(root)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([id, { box: b }]) => ({
    id,
    min: [down(b.min.x), down(b.min.y), down(b.min.z)] as Vec3,
    max: [up(b.max.x), up(b.max.y), up(b.max.z)] as Vec3,
  }));
}

/** The tagged objects by part id, in scene order, with their joined world box. */
function tagged(root: THREE.Object3D): Map<string, { box: THREE.Box3; objects: THREE.Object3D[] }> {
  const out = new Map<string, { box: THREE.Box3; objects: THREE.Object3D[] }>();
  const visit = (o: THREE.Object3D): void => {
    const id = o.userData?.[PART_KEY] as unknown;
    if (typeof id === 'string' && isId(id)) {
      const box = new THREE.Box3().setFromObject(o);
      if (!box.isEmpty()) {
        const had = out.get(id);
        if (had) {
          had.box.union(box);
          had.objects.push(o);
        } else {
          out.set(id, { box, objects: [o] });
        }
      }
      return;
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  return out;
}

/** The id of the smallest box that holds `box` (1 mm of slack), or null. */
export function smallestHolder(boxes: ReadonlyArray<{ id: string; box: THREE.Box3 }>, box: THREE.Box3): string | null {
  let best: string | null = null;
  let size = Infinity;
  const v = new THREE.Vector3();
  const slack = new THREE.Box3();
  for (const p of boxes) {
    slack.copy(p.box).expandByScalar(1e-3);
    if (!slack.containsBox(box)) continue;
    p.box.getSize(v);
    const s = v.x * v.y * v.z;
    if (s < size) {
      size = s;
      best = p.id;
    }
  }
  return best;
}

export interface PartsOptions {
  /** A part's own distance in metres (`b.part(id, …, { far })`): in the view it hides past it. */
  far?: ReadonlyMap<string, number>;
  /** The far end of the scene's fog, metres: nothing past it shows, so parts in the view hide past it. */
  fogFar?: number | null;
  /** Loose things that never join a part: ceilings and the uppers of cutaway walls, whose visibility others decide. */
  exclude?: Iterable<THREE.Object3D>;
}

export interface Parts {
  /** The parts and their world boxes (the same list as `mapParts`). */
  list(): MapPart[];
  /** Whether the part is drawn now; true for an unknown id. */
  shown(id: string): boolean;
  /** The ids of the parts drawn now, sorted. */
  shownIds(): string[];
  /** What hides with a part: its tagged objects, then the loose things inside its box. */
  members(id: string): readonly THREE.Object3D[];
  /** The smallest part whose box holds a world point, or null. */
  at(p: THREE.Vector3): string | null;
  /** Metres from a world point to the part's box (0 inside); Infinity for an unknown id. */
  distance(id: string, p: THREE.Vector3): number;
  /**
   * Decides the parts for a view: the camera (its matrices current) and the height of the canvas in pixels. True
   * when a part was hidden or shown (the view changed: draw; the shadow maps stay). The same view and height change
   * nothing and cost a comparison.
   */
  update(camera: THREE.Camera, heightPx: number): boolean;
  /** Only these parts may be drawn, whatever the view (the fog of war); null: any. Takes effect with the next `update`. */
  setKnown(ids: ReadonlySet<string> | null): void;
  /** Called with the shown ids after each change. Returns the remover. */
  onChange(fn: (shown: string[]) => void): () => void;
}

interface Entry {
  id: string;
  box: THREE.Box3;
  far: number | null;
  /** The radius of the sphere around its box: what it can cover on screen. */
  radius: number;
  members: THREE.Object3D[];
  shown: boolean;
  /** What its hiding took off layer 0, given back when it shows. */
  moved: THREE.Object3D[];
  /** The objects of its subtree heard while it is hidden: a child added under one is hidden with the part. */
  watched: THREE.Object3D[];
  onAdd: (ev: { child: THREE.Object3D }) => void;
}

/**
 * The parts of a built scene, read once: the tagged objects anywhere under `root`, and the loose things (direct
 * children of `levels`) that lie inside a part's box, which join the smallest such part. A thing across parts, a
 * hidden one and an excluded one stay drawn always. Nothing is hidden until the first `update`.
 */
export function createParts(root: THREE.Object3D, levels: readonly THREE.Object3D[], o: PartsOptions): Parts {
  root.updateMatrixWorld(true);
  const list = mapParts(root);
  const groups = tagged(root);
  const exclude = new Set(o.exclude ?? []);
  const entries: Entry[] = list.map((p) => {
    const box = new THREE.Box3(new THREE.Vector3(...p.min), new THREE.Vector3(...p.max));
    return { id: p.id, box, radius: box.getBoundingSphere(new THREE.Sphere()).radius, far: o.far?.get(p.id) ?? null, members: [...(groups.get(p.id)?.objects ?? [])], shown: true, moved: [], watched: [], onAdd: () => {} };
  });
  // a child added under a hidden part (a figure, a mark, a loaded model) is hidden with it, not drawn alone
  const hideTree = (e: Entry, top: THREE.Object3D) => {
    top.traverse((obj) => {
      obj.addEventListener('childadded', e.onAdd);
      e.watched.push(obj);
      if (!obj.layers.isEnabled(0) || (obj as THREE.Light).isLight) return;
      obj.layers.disable(0);
      obj.layers.enable(PART_HIDDEN_LAYER);
      e.moved.push(obj);
    });
  };
  for (const e of entries) e.onAdd = (ev) => hideTree(e, ev.child);
  const byId = new Map(entries.map((e) => [e.id, e]));
  if (entries.length) {
    const thing = new THREE.Box3();
    for (const level of levels) {
      for (const child of level.children) {
        if (exclude.has(child) || !child.visible) continue;
        const id = child.userData?.[PART_KEY];
        if (typeof id === 'string' && byId.has(id)) continue;
        thing.setFromObject(child);
        if (thing.isEmpty()) continue;
        const holder = smallestHolder(entries, thing);
        if (holder) byId.get(holder)!.members.push(child);
      }
    }
  }

  const frustum = new THREE.Frustum();
  const m = new THREE.Matrix4();
  const lastView = new THREE.Matrix4();
  const lastProj = new THREE.Matrix4();
  let lastHeight = NaN;
  let known: ReadonlySet<string> | null = null;
  const camPos = new THREE.Vector3();
  const listeners = new Set<(shown: string[]) => void>();

  const shownIds = () => entries.filter((e) => e.shown).map((e) => e.id);

  /** Hides a part from the camera (off layer 0, onto PART_HIDDEN_LAYER), or gives back what its hiding moved. */
  const apply = (e: Entry) => {
    if (e.shown) {
      for (const obj of e.watched) obj.removeEventListener('childadded', e.onAdd);
      e.watched.length = 0;
      for (const obj of e.moved) {
        // a layers.set while hidden is the caller's mask now: only what still sits on the hidden layer goes back to 0
        if (!obj.layers.isEnabled(PART_HIDDEN_LAYER)) continue;
        obj.layers.enable(0);
        obj.layers.disable(PART_HIDDEN_LAYER);
      }
      e.moved.length = 0;
      for (const obj of e.members) delete obj.userData[PART_HIDDEN];
      return;
    }
    for (const member of e.members) {
      member.userData[PART_HIDDEN] = true;
      hideTree(e, member);
    }
  };

  return {
    list: () => list.map((p) => ({ id: p.id, min: [...p.min] as Vec3, max: [...p.max] as Vec3 })),
    shown: (id) => byId.get(id)?.shown ?? true,
    shownIds,
    members: (id) => byId.get(id)?.members ?? [],
    at: (p) => {
      let best: string | null = null;
      let size = Infinity;
      const v = new THREE.Vector3();
      for (const e of entries) {
        if (!e.box.containsPoint(p)) continue;
        e.box.getSize(v);
        const s = v.x * v.y * v.z;
        if (s < size) {
          size = s;
          best = e.id;
        }
      }
      return best;
    },
    distance: (id, p) => byId.get(id)?.box.distanceToPoint(p) ?? Infinity,
    update(camera, heightPx) {
      if (entries.length === 0) return false;
      const proj = (camera as THREE.PerspectiveCamera).projectionMatrix;
      if (heightPx === lastHeight && lastView.equals(camera.matrixWorldInverse) && lastProj.equals(proj)) return false;
      lastHeight = heightPx;
      lastView.copy(camera.matrixWorldInverse);
      lastProj.copy(proj);
      m.multiplyMatrices(proj, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(m);
      camera.getWorldPosition(camPos);
      // pixels per metre at 1 m for a perspective camera (none for others: no pixel rule)
      const persp = camera as THREE.PerspectiveCamera;
      const perMetre = persp.isPerspectiveCamera && heightPx > 0 ? heightPx / 2 / Math.tan(THREE.MathUtils.degToRad(persp.fov) / 2) : 0;
      const fogFar = o.fogFar ?? Infinity;
      let changed = false;
      for (const e of entries) {
        let shown = (known === null || known.has(e.id)) && frustum.intersectsBox(e.box);
        if (shown) {
          // the nearest the part can be; the radius it covers on screen at that distance, at the most
          const d = e.box.distanceToPoint(camPos);
          if (d > Math.min(e.far ?? Infinity, fogFar)) shown = false;
          else if (perMetre > 0 && d > 0 && (e.radius / d) * perMetre < PART_MIN_PX) shown = false;
        }
        if (shown === e.shown) continue;
        e.shown = shown;
        apply(e);
        changed = true;
      }
      if (changed) {
        const ids = shownIds();
        for (const fn of [...listeners]) fn(ids);
      }
      return changed;
    },
    setKnown(ids) {
      known = ids;
      // the same view is decided again
      lastHeight = NaN;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/**
 * Where a decorative loop is: the part it names (null: none), what it animates (measured where it is now) or a world
 * point (null: the part's box), its own distance.
 */
export interface DecorPlace { part: string | null; at: THREE.Object3D | THREE.Vector3 | null; far: number | null }

/**
 * A loop's place as the scene declared it, for `decorMode`: its part only when it names one the map has (a loop placed
 * by its point alone is never tied to the part around that point: a lamp's light reaches past its zone), its point
 * as given (a `Vec3` is a world point).
 */
export function decorPlace(
  loop: { part: string | null; at: THREE.Object3D | readonly number[] | null; far: number | null },
  parts: Parts,
): DecorPlace {
  const part = loop.part !== null && parts.list().some((p) => p.id === loop.part) ? loop.part : null;
  const at = loop.at === null ? null : 'isObject3D' in loop.at ? loop.at : new THREE.Vector3(loop.at[0], loop.at[1], loop.at[2]);
  return { part, at, far: loop.far };
}

const atNow = new THREE.Vector3();

export type DecorMode = 'run' | 'slow' | 'lazy' | 'rest';

/**
 * How a decorative loop runs for a camera: a loop with no place goes along ('lazy': with every frame drawn for something
 * else, and slowly alone, so it never keeps the page drawing at full rate); in its named part, hidden, it rests; within its
 * distance (DECOR_FAR_M or its own, times the detail scale) from its point, or from its part's box, it runs; up to
 * SLOW_BAND times that it steps slowly; farther it rests. An unknown part counts as none.
 */
export function decorMode(place: DecorPlace, camera: THREE.Vector3, parts: Parts, scale: number): DecorMode {
  const part = place.part !== null && parts.distance(place.part, camera) !== Infinity ? place.part : null;
  if (part === null && place.at === null) return 'lazy';
  if (part !== null && !parts.shown(part)) return 'rest';
  const at = place.at === null ? null : 'isObject3D' in place.at ? place.at.getWorldPosition(atNow) : place.at;
  const d = at ? camera.distanceTo(at) : parts.distance(part!, camera);
  const far = (place.far ?? DECOR_FAR_M) * scale;
  if (d <= far) return 'run';
  if (d <= far * SLOW_BAND) return 'slow';
  return 'rest';
}
