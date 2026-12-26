// What a ray through the scene meets: the surface under the pointer, the floor a thing or a figurine is put on, and how far
// the first thing drawn is. One raycaster for all of it; every ask sets the layers it needs.
//
// A thing may lie on any face that looks up. A figurine (`feet`) stands on fewer of them: not on a wall, its cut edge, its
// frames and lintels, not on a thing of the scene file nobody may walk on, not on a rail, a fence or a low wall of loose
// geometry. The ray goes on through those to the floor behind, as it does through the side of a wall, but not down into
// another storey, not to where a wall hides the whole of a figurine, and never through a roof that is drawn.

import * as THREE from 'three';
import { CEILING_LAYER } from './ceiling.ts';
import { batchParts, partOfFace } from './core/kit.ts';
import { PART_HIDDEN, PART_HIDDEN_LAYER } from './parts.ts';
import type { BuiltScene } from './scene.ts';
import { faceOf, type FaceHit, type ScenePieces } from './scene-pieces.ts';

/** The userData key of a mesh that is a wall of a raised map: the height of the floor it stands on, metres. */
export const WALL_FOOT = 'wallFoot';

/** The userData key of a group whose things the table lets one stand on, however narrow. */
export const WALKED = 'walked';

/**
 * The userData key of a group whose geometry nobody took apart into walls and floors, a level out of a file: how narrow a
 * place is, is measured there and not read off its part. The value is the height the cutaway leaves of it, metres: what
 * faces up at it is the top of a wall. Infinity: there is no such height.
 */
export const LOOSE = 'loose';

/** So near to that height it is a top of a wall, metres. */
const AT_CUT = 0.05;
/** How narrow loose geometry is, is felt out in steps of this many metres. */
const FEEL = 0.1;
/** What has its underside so close under its top is laid over something and no wall, metres. */
const PLANK = 0.6;
/** The other side of a sheet of no thickness is no nearer than this, metres. */
const SKIN = 1e-3;

/** How a floor is asked for. */
export interface GroundAsk {
  /** For a figurine: only what is meant to be stood on. */
  feet?: boolean;
  /** `groundBelow`: a hidden level does not count. Under the pointer it never does. */
  shown?: boolean;
}

/** A face looks up when its normal is at least this much +Y. */
const UPWARD = 0.55;
/** A part of the scene narrower than this may be a rail or the edge of a wall, metres. */
const NARROW = 0.5;
/** The floor beside a narrow part is looked for this far from its side, metres. */
const BESIDE = 0.2;
/** Up to this much lower the floor beside goes on: a step, a kerb, metres. */
const STEP = 0.4;
/** So much lower is another storey, metres: a beam over a pit is a bridge, a rail over a floor is a rail. */
const STOREY = 1.9;
/** A side is a face this close to upright. */
const UPRIGHT = 0.3;
/** Pointed at by its side, a step is stood on this far in from the edge, and a thing is stood before at this distance, metres. */
const ONTO = 0.15;
const BEFORE = 0.3;
/** A solid is looked for up to this high over a spot, metres. */
const TALL = 12;
/** Who stands behind a wall is seen over it when this height over the spot is, metres. */
const HEAD = 1.6;

export interface SurfacesHost {
  camera: THREE.Camera;
  canvas: Pick<HTMLCanvasElement, 'getBoundingClientRect'>;
  /** The levels and the scenery; the list may change while the page runs. */
  standOn: THREE.Object3D[];
  built: Pick<BuiltScene, 'roof' | 'ceilings' | 'walls' | 'skip'>;
  pieces: Pick<ScenePieces, 'get' | 'ownerAt' | 'rooms'>;
}

export type Surfaces = ReturnType<typeof createSurfaces>;

const lookedThrough = (m: THREE.Material | undefined): boolean =>
  m === undefined || m.transparent || !m.colorWrite || ((m as THREE.MeshPhysicalMaterial).transmission ?? 0) > 0
  || ((m as THREE.MeshStandardMaterial).alphaMap ?? null) !== null;

export function createSurfaces({ camera, canvas, standOn, built, pieces }: SurfacesHost) {
  const raycaster = new THREE.Raycaster();
  // A sprite or a fat line under a ray cannot be hit-tested without it, and a ray that starts at a world point never sets it
  raycaster.camera = camera;
  const ndc = new THREE.Vector2();
  const normal = new THREE.Vector3();
  const above = new THREE.Vector3();
  const straightDown = new THREE.Vector3(0, -1, 0);
  const straightUp = new THREE.Vector3(0, 1, 0);
  const screens = new Set<() => readonly THREE.Object3D[]>();
  let walkOf: ((key: string) => boolean | null) | null = null;
  let holeAt: ((p: THREE.Vector3) => boolean) | null = null;

  /** Like shown, but a part the view hides is still there: the camera keeps riding over its floor. */
  const standing = (obj: THREE.Object3D): boolean => {
    for (let p: THREE.Object3D | null = obj; p; p = p.parent) if (!p.visible) return false;
    return true;
  };
  const shown = (obj: THREE.Object3D): boolean => {
    for (let p: THREE.Object3D | null = obj; p; p = p.parent) if (!p.visible || p.userData[PART_HIDDEN] === true) return false;
    return true;
  };
  /** Rays meet what is on layer 0 and what a hidden part moved off it; a ceiling only when `ceilings` and one shows (a hidden one is never hit anyway). */
  const rayLayers = (ceilings = false): void => {
    raycaster.layers.set(0);
    raycaster.layers.enable(PART_HIDDEN_LAYER);
    if (ceilings && built.ceilings.some((c) => c.group.visible)) raycaster.layers.enable(CEILING_LAYER);
  };
  /** The raycaster through a point of the screen. */
  const aim = (clientX: number, clientY: number, ceilings = false): THREE.Raycaster => {
    rayLayers(ceilings);
    const rect = canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    return raycaster;
  };
  const opened = (hit: THREE.Intersection): boolean => holeAt !== null && holeAt(hit.point) && looseOf(hit) !== null;
  /** What a ray of the eye meets, all but what is not drawn before a figurine (`setHole`). */
  const seen = (targets: THREE.Object3D[]): THREE.Intersection[] => raycaster.intersectObjects(targets, true).filter((h) => !opened(h));
  /** The surfaces of the scene drawn and not looked through between the camera and a point, the nearest first. */
  const toward = (p: THREE.Vector3): THREE.Intersection[] => {
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const way = p.clone().sub(eye);
    rayLayers();
    raycaster.far = way.length();
    raycaster.set(eye, way.normalize());
    const hits = raycaster.intersectObjects(withRoof(), true).filter((h) => solid(h) && !lookedThrough(materialOf(h)) && shown(h.object) && !isLaid(h));
    raycaster.far = Infinity;
    return hits;
  };
  const drop = (x: number, y: number, z: number): THREE.Intersection[] => {
    rayLayers();
    raycaster.set(above.set(x, y, z), straightDown);
    return raycaster.intersectObjects(standOn, true);
  };
  /** With several materials the one on the face that was hit. */
  const materialOf = (hit: THREE.Intersection): THREE.Material | undefined => {
    const mat = (hit.object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    return Array.isArray(mat) ? mat[hit.face?.materialIndex ?? 0] : mat;
  };
  /** A mesh that is drawn and not looked through. */
  const solid = (hit: THREE.Intersection): boolean =>
    hit.object instanceof THREE.Mesh && !built.skip.includes(hit.object) && materialOf(hit)?.visible !== false;
  const facesUp = (hit: THREE.Intersection): boolean => {
    if (!hit.face) return false;
    normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
    return normal.y > UPWARD;
  };

  /** A floor, a ceiling, the top of a wall. */
  const isLevel = (hit: THREE.Intersection): boolean =>
    hit.face != null && Math.abs(normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).y) > UPWARD;

  // ── What a figurine stands on ─────────────────────────────────────────────
  const uppers = new Map<THREE.Object3D, number>(built.walls.map((w) => [w.upper, w.point.y]));
  const sideFoot = new Map(pieces.rooms().flatMap((r) => r.sides.map((s) => [s.key, s.origin.y] as const)));
  const ownerOf = (hit: THREE.Intersection) => (hit.faceIndex == null ? null : pieces.ownerAt(hit.object, hit.faceIndex));
  /** The height of the floor the wall under the ray stands on; null: no wall. */
  const wallFoot = (hit: THREE.Intersection, owner: ReturnType<typeof ownerOf>): number | null => {
    const raised: unknown = hit.object.userData[WALL_FOOT];
    if (typeof raised === 'number') return raised;
    if (owner?.kind === 'wall') return sideFoot.get(owner.key) ?? hit.point.y;
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
      const foot = uppers.get(o);
      if (foot !== undefined) return foot;
    }
    return null;
  };

  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const middle = new THREE.Vector3();
  const [ax, ay, az] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  /** The level line across a narrow part under the ray, from the middle of the part to its side; null: the part is broad. */
  const acrossOf = (hit: THREE.Intersection): { mid: THREE.Vector3; dir: THREE.Vector3; half: number } | null => {
    const mesh = hit.object as THREE.Mesh;
    if (mesh instanceof THREE.InstancedMesh || hit.faceIndex == null) return null;
    const part = partOfFace(mesh, hit.faceIndex);
    if (!part && batchParts(mesh)) return null;
    if (!part && !mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    box.copy(part ? part.local : mesh.geometry.boundingBox!);
    const m = part ? part.matrix.clone().premultiply(mesh.matrixWorld) : mesh.matrixWorld;
    ay.setFromMatrixColumn(m, 1);
    // laid over, it is taken as the box it fills
    if (Math.abs(ay.y) < ay.length() * 0.95) {
      box.applyMatrix4(m);
      ax.set(1, 0, 0);
      az.set(0, 0, 1);
      box.getCenter(middle);
    } else {
      ax.setFromMatrixColumn(m, 0);
      az.setFromMatrixColumn(m, 2);
      box.getCenter(middle).applyMatrix4(m);
    }
    box.getSize(size);
    const [wx, wz] = [size.x * ax.length(), size.z * az.length()];
    const wide = Math.min(wx, wz);
    if (wide >= NARROW) return null;
    return { mid: middle.clone(), dir: (wx < wz ? ax : az).clone().setY(0).normalize(), half: wide / 2 };
  };
  /** How much lower the first floor under (x, z) is than `y`; Infinity: another storey or nothing. */
  const fall = (x: number, y: number, z: number): number => {
    raycaster.far = STEP + STOREY;
    const hit = drop(x, y + STEP, z).find((h) => solid(h) && facesUp(h) && shown(h.object));
    raycaster.far = Infinity;
    return hit ? y - hit.point.y : Infinity;
  };
  /** A thing the table lets one walk on hangs in the group of its level and is no part of the scene. */
  const isLaid = (hit: THREE.Intersection): boolean => {
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) if (o.userData[WALKED] === true) return true;
    return false;
  };
  /** What the cutaway leaves of the loose geometry the hit is of; null: it is of a scene made of parts, or a thing of the table. */
  const looseOf = (hit: THREE.Intersection): number | null => {
    if (isLaid(hit)) return null;
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) if (typeof o.userData[LOOSE] === 'number') return o.userData[LOOSE] as number;
    return null;
  };
  /** Whether a ray from (x, y, z) meets something solid within `far`; `sees`: only a face it is true for. */
  const meets = (x: number, y: number, z: number, dir: THREE.Vector3, far: number, sees: (h: THREE.Intersection) => boolean = () => true): boolean => {
    rayLayers();
    raycaster.far = far;
    raycaster.set(above.set(x, y, z), dir);
    const met = raycaster.intersectObjects(standOn, true).some((h) => solid(h) && shown(h.object) && sees(h));
    raycaster.far = Infinity;
    return met;
  };
  /** The same of geometry that is not told apart: the top of a wall by its height, else narrow as rays beside the spot feel it. */
  const isLooseLedge = ({ point: { x, y, z } }: THREE.Intersection, cut: number): boolean => {
    if (Math.abs(y - cut) <= AT_CUT) return true;
    const half = NARROW / 2;
    const out = new THREE.Vector3();
    for (let k = 0; k < 4; k++) {
      const [dx, dz] = [Math.cos(k * Math.PI / 4), Math.sin(k * Math.PI / 4)];
      const down = (d: number): number => fall(x + dx * d, y, z + dz * d);
      if (down(half) <= STEP && down(-half) <= STEP) continue;
      let wide = 0;
      const falls = [1, -1].map((way) => {
        for (let d = FEEL; wide < NARROW; d += FEEL) {
          const f = down(way * d);
          // no floor there, for a wall stands there
          if (f === Infinity && meets(x, y + STEP, z, out.set(dx * way, 0, dz * way), d)) return 0;
          if (f > STEP) return f;
          wide += FEEL;
        }
        return 0;
      });
      if (falls.some((f) => f === 0)) continue;
      if (falls.some((f) => f < Infinity) || !meets(x, y - PLANK, z, straightUp, PLANK, (h) => !facesUp(h))) return true;
    }
    return false;
  };
  /** The top of a rail, a fence, a low wall: a narrow part with the floor well below on both sides of it. */
  const isLedge = (hit: THREE.Intersection): boolean => {
    if (isLaid(hit)) return false;
    const cut = looseOf(hit);
    if (cut !== null) return isLooseLedge(hit, cut);
    const a = acrossOf(hit);
    if (a === null) return false;
    const { x, y, z } = hit.point;
    const off = (a.mid.x - x) * a.dir.x + (a.mid.z - z) * a.dir.z;
    const reach = a.half + BESIDE;
    const falls = [off - reach, off + reach].map((d) => fall(x + a.dir.x * d, y, z + a.dir.z * d));
    return falls.every((f) => f > STEP) && falls.some((f) => f < Infinity);
  };
  const walks = (key: string): boolean => walkOf?.(key) ?? pieces.get(key)?.def?.walk ?? false;

  /** Whether a drawn wall hides the head of a figurine that would stand here. */
  const walledOff = (spot: THREE.Vector3, targets: THREE.Object3D[]): boolean => {
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const head = spot.clone().setY(spot.y + HEAD).sub(eye);
    raycaster.far = head.length();
    raycaster.set(eye, head.normalize());
    const hit = raycaster.intersectObjects(targets, true)
      .find((h) => solid(h) && !lookedThrough(materialOf(h)) && shown(h.object) && wallFoot(h, ownerOf(h)) !== null);
    raycaster.far = Infinity;
    return hit !== undefined;
  };

  /** The level way out of a side; null: the face is no side. */
  const outOf = (hit: THREE.Intersection): THREE.Vector3 | null => {
    if (!hit.face) return null;
    const out = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    return Math.abs(out.y) > UPRIGHT ? null : out.setY(0).normalize();
  };
  /** The top of the step whose side was hit; null: higher than a step over the floor before it, or no step at all. */
  const stepOf = (hit: THREE.Intersection): THREE.Intersection | null => {
    const out = outOf(hit);
    if (out === null || hit.object instanceof THREE.InstancedMesh) return null;
    const mesh = hit.object as THREE.Mesh;
    const part = partOfFace(mesh, hit.faceIndex!);
    if (!part && batchParts(mesh)) return null;
    if (!part && !mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    box.copy(part ? part.local : mesh.geometry.boundingBox!).applyMatrix4(part ? part.matrix.clone().premultiply(mesh.matrixWorld) : mesh.matrixWorld);
    const y = box.max.y;
    const { x, z } = hit.point;
    if (y - hit.point.y > STEP || fall(x + out.x * 0.05, y, z + out.z * 0.05) > STEP) return null;
    const tread = footFloor(drop(x - out.x * ONTO, y + 0.05, z - out.z * ONTO), true);
    return tread !== null && Math.abs(tread.point.y - y) < 0.05 ? { ...tread, distance: hit.distance } : null;
  };
  /** Whether the spot is inside a solid: a face that looks up is over it, and none that looks down is below that one. */
  const buried = (p: THREE.Vector3): boolean => {
    let lid = Infinity;
    for (const h of drop(p.x, p.y + TALL, p.z)) if (h.point.y > p.y + 0.01 && solid(h) && shown(h.object) && facesUp(h)) lid = h.point.y;
    if (lid === Infinity) return false;
    raycaster.set(above.set(p.x, p.y + 0.01, p.z), straightUp);
    return !raycaster.intersectObjects(standOn, true).some((h) => {
      if (h.point.y >= lid || !h.face || !solid(h) || !shown(h.object)) return false;
      return normal.copy(h.face.normal).transformDirection(h.object.matrixWorld).y < 0;
    });
  };
  /** The floor right before the side that was hit. */
  const beforeOf = (hit: THREE.Intersection): THREE.Intersection | null => {
    const out = outOf(hit);
    if (out === null) return null;
    const floor = footFloor(drop(hit.point.x + out.x * BEFORE, hit.point.y + 0.05, hit.point.z + out.z * BEFORE), true);
    return floor !== null && !buried(floor.point) ? { ...floor, distance: hit.distance } : null;
  };

  /** The first of the hits of one ray that a figurine can be put on. `aimed`: a ray of the pointer, which meets sides too. */
  function footFloor(hits: readonly THREE.Intersection[], drawn: boolean, aimed = false): THREE.Intersection | null {
    /** The floor of the highest wall the ray went through. */
    let foot = -Infinity;
    /** The top of a thing nobody walks on, and how low it reaches: there may be nothing else to stand on. */
    let top: { hit: THREE.Intersection; low: number } | null = null;
    /** The first side of something solid the ray went in by. */
    let side: THREE.Intersection | null = null;
    /** It went in through the top of a wall of loose geometry, which tells nobody what stands inside of it. */
    let sunk = false;
    for (const met of hits) {
      let hit = met;
      if (!solid(hit) || (drawn && !shown(hit.object))) continue;
      const owner = ownerOf(hit);
      const wall = wallFoot(hit, owner);
      if (wall !== null) {
        foot = Math.max(foot, wall);
        continue;
      }
      const barred = owner?.kind === 'thing' && !walks(owner.key);
      if (!facesUp(hit)) {
        const step = aimed && !barred ? stepOf(hit) : null;
        if (step === null) {
          if (!barred) side ??= hit;
          continue;
        }
        hit = step;
      } else if (barred) {
        const b = pieces.get(owner.key)?.box;
        top ??= { hit, low: hit.point.y - (b ? b.max.y - b.min.y : 0) };
        continue;
      } else if (owner === null && isLedge(hit)) {
        sunk ||= looseOf(hit) !== null;
        continue;
      } else if (sunk && buried(hit.point)) {
        return null;
      } else if (aimed && side !== null && buried(hit.point)) {
        const floor = beforeOf(side);
        if (floor === null) return null;
        hit = floor;
      }
      if (top !== null && hit.point.y < top.low - STOREY) return top.hit;
      return hit.point.y < foot - STOREY ? null : hit;
    }
    return top?.hit ?? null;
  }

  // ── What the page asks ────────────────────────────────────────────────────
  /** The scene and its roof, which is in no level. */
  const withRoof = (): THREE.Object3D[] => (built.roof.visible ? [...standOn, built.roof] : standOn);
  const ofRoof = (o: THREE.Object3D): boolean => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === built.roof) return true;
    return false;
  };
  // a shown ceiling is a surface to point at and to hang a figurine on («На стену»); never ground
  const first = (clientX: number, clientY: number): THREE.Intersection | undefined => {
    aim(clientX, clientY, true);
    return seen(standOn).find((h) => solid(h) && shown(h.object));
  };

  const pickGround = (clientX: number, clientY: number, ask: GroundAsk = {}): THREE.Vector3 | null => {
    aim(clientX, clientY);
    if (!ask.feet) {
      const hit = seen(standOn).find((h) => solid(h) && facesUp(h) && shown(h.object));
      return hit ? hit.point.clone() : null;
    }
    // the walls on the lowest floor of a raised map are in no level
    const walls = [...screens].flatMap((list) => list().filter((o) => o.userData[WALL_FOOT] !== undefined));
    const targets = [...withRoof(), ...walls];
    const hits = seen(targets);
    const roof = built.roof.visible ? hits.findIndex((h) => ofRoof(h.object) && solid(h) && shown(h.object)) : -1;
    const hit = footFloor(roof < 0 ? hits : hits.slice(0, roof), true, true);
    if (hit === null) return null;
    const passed = hits.some((h) => h.distance < hit.distance && shown(h.object) && wallFoot(h, ownerOf(h)) !== null);
    return passed && walledOff(hit.point, targets) ? null : hit.point.clone();
  };

  return {
    aim,
    /** What the camera turns about: the first drawn surface, a shown ceiling included. */
    accept: (hit: THREE.Intersection): boolean => solid(hit) && shown(hit.object) && !opened(hit),
    raycaster,
    rayLayers,
    pickPoint: (clientX: number, clientY: number): THREE.Vector3 | null => first(clientX, clientY)?.point.clone() ?? null,
    pickFace(clientX: number, clientY: number): FaceHit | null {
      const hit = first(clientX, clientY);
      return hit ? faceOf(hit) : null;
    },
    pickSpot(clientX: number, clientY: number): THREE.Vector3 | null {
      aim(clientX, clientY, true);
      const hits = seen(withRoof());
      // one points over the walls of a raised map at its floor, as on the flat page
      const hit = hits.find((h) => solid(h) && shown(h.object) && h.object.userData[WALL_FOOT] === undefined);
      if (!hit) return null;
      const point = hit.point.clone();
      if (!facesUp(hit)) return point;
      const owner = ownerOf(hit);
      const edge = wallFoot(hit, owner) !== null || (owner === null && !ofRoof(hit.object) && isLedge(hit));
      return edge ? pickGround(clientX, clientY, { feet: true }) ?? point : point;
    },
    pickGround,
    // A hidden level counts unless told otherwise: what stands on it keeps standing there. A ceiling is no floor: its layer is not asked
    groundBelow(p: THREE.Vector3, reach = 1.2, ask: GroundAsk = {}): THREE.Vector3 | null {
      const hits = drop(p.x, p.y + reach, p.z);
      const hit = ask.feet
        ? footFloor(hits, ask.shown === true)
        : hits.find((h) => solid(h) && facesUp(h) && (ask.shown !== true || shown(h.object)));
      return hit ? hit.point.clone() : null;
    },
    footing(p: THREE.Vector3): boolean {
      const hit = drop(p.x, p.y + 0.3, p.z).find((h) => solid(h) && facesUp(h) && standing(h.object));
      return hit !== undefined && Math.abs(hit.point.y - p.y) < 0.3;
    },
    // The floor the camera rides above: a hidden level does not count, the camera passes where nothing is drawn, and
    // through a ceiling, which shows only from below
    floorUnder(x: number, z: number, fromY: number): number | null {
      const hit = drop(x, fromY, z).find((h) => solid(h) && facesUp(h) && standing(h.object));
      return hit ? hit.point.y : null;
    },
    depthAt(clientX: number, clientY: number): number {
      const targets = [...withRoof()];
      for (const list of screens) targets.push(...list());
      aim(clientX, clientY, true);
      const hit = seen(targets).find((h) => solid(h) && !lookedThrough(materialOf(h)) && shown(h.object));
      return hit ? hit.distance : Infinity;
    },
    coversOf(p: THREE.Vector3): THREE.Vector3[] | null {
      const hits = toward(p);
      return hits.some((h) => looseOf(h) === null || (isLevel(h) && !(facesUp(h) && isLedge(h)))) ? null : hits.map((h) => h.point);
    },
    lidOf(p: THREE.Vector3, counts: (at: THREE.Vector3) => boolean): number {
      let lid = Infinity;
      for (const h of toward(p)) {
        if (!isLevel(h) || !counts(h.point)) continue;
        // no more than a plank thick: the top of a wall has nothing so close under it, nor has a lintel over it
        const { x, y, z } = h.point;
        const up = facesUp(h);
        rayLayers();
        raycaster.far = PLANK;
        raycaster.set(above.set(x, up ? y - PLANK : y + PLANK, z), up ? straightUp : straightDown);
        const other = raycaster.intersectObjects(withRoof(), true).find((o) => solid(o) && shown(o.object) && isLevel(o) && Math.abs(o.point.y - y) > SKIN);
        raycaster.far = Infinity;
        if (other) lid = Math.min(lid, y, other.point.y);
      }
      return lid;
    },
    setHole(fn: ((p: THREE.Vector3) => boolean) | null): void {
      holeAt = fn;
    },
    addScreens(list: () => readonly THREE.Object3D[]): () => void {
      screens.add(list);
      return () => screens.delete(list);
    },
    setWalk(fn: ((key: string) => boolean | null) | null): void {
      walkOf = fn;
    },
  };
}
