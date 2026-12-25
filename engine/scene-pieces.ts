// The addressable geometry of the scene file: things of `b.object` and the sides and floors of `room()`. Each
// stays merged until the table touches it; then it can be lifted out, hidden or put back. Reached as ctx.pieces.

import * as THREE from 'three';
import type { Mech, MechStateDef, ObjectBody, ObjectStop, PartMat, Traits, Vec2, Vec3 } from '../shared/model.ts';
import type { PartFoot } from '../shared/objects/blockers.ts';
import type { BreakStyle } from '../shared/objects/shatter.ts';
import { cornersOf, partOrder, type BatchPart } from './core/kit.ts';
import type { BuiltScene, ObjectDef } from './scene.ts';
import { t } from '../shared/i18n.ts';

export interface RoomSide {
  /** `<room>-wall-<i>`, i as in RoomDef.outline. */
  key: string;
  name: string;
  level: string;
  /** What a record of this side stores as `body.frame`: [x, z, ry] of its start in the level's local metres, rounded as there. */
  frame: [number, number, number];
  /** World metres: the start of the side at floor height, and the angle of its length about +Y. Its own frame is s along the side, y up, z out of the room's inside face. */
  origin: THREE.Vector3;
  ry: number;
  len: number;
  height: number;
  cut: number;
  /** Thickness. */
  t: number;
  /** As room() cut them: [s0, s1] along the side, from `sill` up to `top`. */
  openings: Array<{ s0: number; s1: number; sill: number; top: number }>;
  outer: THREE.Material; inner: THREE.Material; trim: THREE.Material;
  /** The group the cutaway hides; the same object as Room.walls[i] and CutWall.upper. */
  upper: THREE.Group;
}
export interface RoomFloor {
  /** `<room>-floor`. */
  key: string;
  name: string;
  level: string;
  /** World metres: height of its top face. */
  y: number;
  /** [x, z] in the level's local metres, as the RoomDef gives it. */
  outline: Vec2[];
  depth: number;
  material: THREE.Material;
}
export interface RoomInfo { id: string; sides: RoomSide[]; floor: RoomFloor | null }

export interface ScenePiece {
  key: string;
  kind: 'thing' | 'wall' | 'floor';
  /**
   * From the ObjectDef or the RoomDef. `mech`: the states the ObjectDef declares, in the piece's own
   * frame (from its pivot, radians), as its record stores them; `stops`: its stops, as its record stores them.
   */
  def: { name: string; note: string; solid: boolean; walk: boolean; mech?: Mech; stops?: ObjectStop[]; support?: { min: Vec3; max: Vec3 }; remember?: boolean; cursed?: boolean; breaks?: BreakStyle; traits?: Traits } | null;
  level: string;
  /** Where it stands as built: world metres. */
  pivot: THREE.Vector3;
  /** World box of the whole piece as built. */
  box: THREE.Box3;
  /**
   * One per kit call, in call order: its world box as built, the colour of its material, how that material takes light
   * (what a break reads), and its footprint as built (a turned box, a disc, or the box of a tilted part).
   */
  parts: ReadonlyArray<{ box: THREE.Box3; color: string; mat?: PartMat; foot: PartFoot }>;
}
/** What lift() made. `upper` is null for everything but a side of a room. */
export interface Lifted { group: THREE.Group; upper: THREE.Group | null }
export interface ScenePieces {
  list(): readonly ScenePiece[];
  get(key: string): ScenePiece | undefined;
  rooms(): readonly RoomInfo[];
  /** The key of the side or floor whose surface holds this world point; null for anything else. */
  surfaceAt(point: THREE.Vector3): string | null;
  /** The key of the piece of kind 'thing' that owns this face of a static mesh; null for anything else. A search over the parts of that mesh by vertex range. */
  pieceAt(mesh: THREE.Object3D, faceIndex: number): string | null;
  /** The key and kind of the piece a face belongs to, merged (a frame counts as its side) or lifted out; null for unnamed geometry. */
  ownerAt(mesh: THREE.Object3D, faceIndex: number): { key: string; kind: ScenePiece['kind'] } | null;
  /** Whether a record with this body belongs to the piece the key names in this build: true for a body without `frame`, else the frames agree within 5 cm and 0.01 rad. false for an unknown key. */
  fits(key: string, body: ObjectBody): boolean;
  /** The piece on its own, as built; the same groups on every call until settle(). A side comes as two groups, the second inside its `upper` (4.2). */
  lift(key: string): Lifted | null;
  /** Not drawn at all. */
  hide(key: string): void;
  /** Back in the merged mesh. */
  settle(key: string): void;
  state(key: string): 'merged' | 'lifted' | 'hidden';
  /** Triangles of one part as built, world metres, flat x, y, z: what the fracture and the physics read. */
  triangles(key: string, part: number): Float32Array;
  /**
   * Draws a side or a floor from these meshes instead of its own: its ranges are hidden, `lower` goes under the level group
   * and `upper` into the side's `upper` group, which the cutaway keeps switching. null: as built.
   */
  setSurface(key: string, meshes: { lower: THREE.Object3D | null; upper: THREE.Object3D | null } | null): void;
  /** Hides or shows the frame of one opening of a side. */
  showFrame(key: string, opening: number, shown: boolean): void;
}

/** What a face pick answers: the point, the unit world normal of the face, the mesh and the index of the face in it. */
export interface FaceHit { point: THREE.Vector3; normal: THREE.Vector3; object: THREE.Object3D; faceIndex: number }

/** The face of a ray hit with its normal in world space; null for a hit without a face (a sprite, a line). */
export function faceOf(hit: THREE.Intersection): FaceHit | null {
  if (!hit.face || hit.faceIndex == null) return null;
  const normal = hit.face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
  return { point: hit.point.clone(), normal, object: hit.object, faceIndex: hit.faceIndex };
}

/** How far a stored frame may be from the side as built and still belong to it (4.3). */
const FRAME_DIST = 0.05;
const FRAME_ANGLE = 0.01;
/** Slack of surfaceAt: a picked point lies on a face up to rounding, and trims stand proud of the faces. */
const SURFACE_EPS = 0.01;
const TRIM_REACH = 0.1;

type Mode = 'merged' | 'lifted' | 'hidden';

interface Entry {
  piece: ScenePiece;
  /** The parts under the piece's own tag (or claimed), in the order of `piece.parts`. */
  own: BatchPart[];
  /** `own` and, for a side, the parts of its frames: what lift, hide and settle move. */
  all: BatchPart[];
  side: RoomSide | null;
  floor: RoomFloor | null;
  levelGroup: THREE.Group;
  mode: Mode;
  lifted: Lifted | null;
  surface: { lower: THREE.Object3D | null; upper: THREE.Object3D | null } | null;
  framesOff: Set<number>;
}

/** How a material takes light: see-through glass, metal, or matte. */
const matOf = (m: THREE.Material | THREE.Material[]): PartMat => {
  const one = (Array.isArray(m) ? m[0] : m) as { transmission?: number; transparent?: boolean; opacity?: number; metalness?: number } | undefined;
  if (!one) return 'matte';
  if ((one.transmission ?? 0) > 0.3 || (one.transparent === true && (one.opacity ?? 1) < 0.85)) return 'glass';
  return (one.metalness ?? 0) >= 0.5 ? 'metal' : 'matte';
};

const colorOf = (m: THREE.Material | THREE.Material[]): string => {
  const color = ((Array.isArray(m) ? m[0] : m) as { color?: unknown } | undefined)?.color;
  return color instanceof THREE.Color ? `#${color.getHexString()}` : '#808080';
};

/** The footprint of a part as built: a box turned about the upright axis stays turned, a standing cylinder is a disc, a tilted part is the box of its vertices in the world's axes. */
function footOf(p: BatchPart, origin: THREE.Vector3): PartFoot {
  const y0 = p.box.min.y + origin.y;
  const y1 = p.box.max.y + origin.y;
  const ax = new THREE.Vector3().setFromMatrixColumn(p.matrix, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(p.matrix, 1);
  const az = new THREE.Vector3().setFromMatrixColumn(p.matrix, 2);
  const upright = Math.abs(up.y) >= up.length() * (1 - 1e-6);
  if (!upright) {
    const c = p.box.getCenter(new THREE.Vector3()).add(origin);
    return { kind: 'box', c: [c.x, c.z], half: [(p.box.max.x - p.box.min.x) / 2, (p.box.max.z - p.box.min.z) / 2], ry: 0, y0, y1 };
  }
  if (p.round) {
    // The disc sits on the cylinder's axis, local (0, 0, 0); with an odd number of segments the box is off it. The
    // ring's first vertex lies on +z at the full radius, so the farthest side of the box from the axis is the radius.
    const axis = new THREE.Vector3().applyMatrix4(p.matrix).add(origin);
    const reach = Math.max(p.local.max.x, -p.local.min.x, p.local.max.z, -p.local.min.z);
    return { kind: 'disc', c: [axis.x, axis.z], r: reach * Math.max(ax.length(), az.length()), y0, y1 };
  }
  const c = p.local.getCenter(new THREE.Vector3()).applyMatrix4(p.matrix).add(origin);
  const hx = ((p.local.max.x - p.local.min.x) / 2) * ax.length();
  const hz = ((p.local.max.z - p.local.min.z) / 2) * az.length();
  return { kind: 'box', c: [c.x, c.z], half: [hx, hz], ry: Math.atan2(-ax.z, ax.x), y0, y1 };
}

function insidePolygon(pts: readonly Vec2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function disposeGroup(g: THREE.Group | null): void {
  if (!g) return;
  g.removeFromParent();
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.geometry.dispose();
  });
}

const DEG = Math.PI / 180;
/** Millimetres and thousandths of a radian, as the table's readers store them. */
const mm = (n: number) => Math.round(n * 1000) / 1000 + 0;
const rad = (deg: number) => {
  const r = Math.atan2(Math.sin(deg * DEG), Math.cos(deg * DEG));
  return Math.min(3.141, Math.max(-3.141, mm(r)));
};

/** The states an ObjectDef declares, moved into the own frame of the piece built at `pivot` (world) on a scene at `origin`. */
export function mechOfDef(d: ObjectDef, origin: THREE.Vector3, pivot: THREE.Vector3): Mech | undefined {
  const own = (x: number, y: number, z: number): Vec3 => [mm(x + origin.x - pivot.x), mm(y + origin.y - pivot.y), mm(z + origin.z - pivot.z)];
  if (d.door) {
    const h = own(d.door.hinge[0], 0, d.door.hinge[1]);
    return { kind: d.door.cage ? 'cage' : 'door', hinge: [h[0], h[2]], angle: rad(d.door.angle ?? 90) };
  }
  if (d.lever) {
    const l = d.lever;
    const mech: Mech = { kind: 'lever', hinge: own(l.hinge[0], l.hinge[1], l.hinge[2]), axis: l.axis ?? 'x', angle: rad(l.angle ?? -60) };
    if (l.target) mech.link = { target: l.target, down: l.down ?? 'open', up: l.up ?? 'closed' };
    return mech;
  }
  if (d.states) {
    return {
      kind: 'states', ms: d.ms ?? 1000,
      states: d.states.map((st) => {
        const out: MechStateDef = { id: st.id, label: st.label };
        if (st.tilt) out.tilt = { axis: st.tilt.axis, hinge: own(st.tilt.hinge[0], st.tilt.hinge[1], st.tilt.hinge[2]), angle: rad(st.tilt.angle) };
        if (st.p) out.p = [mm(st.p[0]), mm(st.p[1]), mm(st.p[2])];
        if (st.ry !== undefined) out.ry = rad(st.ry);
        if (st.solid !== undefined) out.solid = st.solid;
        if (st.sight !== undefined) out.sight = st.sight;
        return out;
      }),
    };
  }
  return undefined;
}

/** The stops an ObjectDef declares, as the record of its piece stores them: displacements from where it is built, radians. */
export function stopsOfDef(d: ObjectDef): ObjectStop[] | undefined {
  return d.stops?.map((st) => ({ id: st.id, label: st.label, p: st.p ? [mm(st.p[0]), mm(st.p[1]), mm(st.p[2])] : [0, 0, 0], ry: st.ry === undefined ? 0 : rad(st.ry) }));
}

export interface ScenePiecesOptions {
  /**
   * The merged meshes changed: a range written away or put back (lift, hide, settle, a surface, a frame). The scene's
   * shadow map is drawn from them and stays cached until told (engine/loop.ts markDirty); without this a piece that
   * settles at the end of its move or mechanism casts in neither map.
   */
  changed?(): void;
}

/** The registry over a built scene: every piece stays in the merged meshes until the table lifts or hides it. */
export function createScenePieces(built: BuiltScene, opts: ScenePiecesOptions = {}): ScenePieces {
  const origin = built.origin;
  const levelGroups = new Map(built.levels.map((l) => [l.def.id, l.group]));
  const sideByKey = new Map<string, RoomSide>();
  const floorByKey = new Map<string, RoomFloor>();
  for (const r of built.rooms) {
    for (const s of r.sides) sideByKey.set(s.key, s);
    if (r.floor) floorByKey.set(r.floor.key, r.floor);
  }
  const uppers = new Set<THREE.Object3D>([...sideByKey.values()].map((s) => s.upper));

  // ── the parts, by tag and by mesh ─────────────────────────────────────────
  const byTag = new Map<string, BatchPart[]>();
  const levelOfPart = new Map<BatchPart, string>();
  const byMesh = new Map<THREE.Object3D, BatchPart[]>();
  for (const batch of built.batches) {
    for (const p of batch.parts) {
      if (batch.level !== null) levelOfPart.set(p, batch.level);
      let list = byMesh.get(p.mesh);
      if (!list) byMesh.set(p.mesh, (list = []));
      list.push(p);
      if (p.tag === null) continue;
      let tagged = byTag.get(p.tag);
      if (!tagged) byTag.set(p.tag, (tagged = []));
      tagged.push(p);
    }
  }
  for (const list of byMesh.values()) list.sort((a, b) => a.start - b.start);
  for (const list of byTag.values()) list.sort((a, b) => partOrder(a) - partOrder(b));

  // ── ranges written away, for one or more reasons at once ──────────────────
  const holds = new Map<BatchPart, Set<string>>();
  const saved = new Map<BatchPart, Float32Array>();
  const positions = (p: BatchPart) => p.mesh.geometry.attributes.position as THREE.BufferAttribute;
  const original = (p: BatchPart): Float32Array =>
    saved.get(p) ?? (positions(p).array as Float32Array).slice(p.start * 3, (p.start + p.count) * 3);
  const touched = (attr: THREE.BufferAttribute, p: BatchPart) => {
    attr.addUpdateRange(p.start * 3, p.count * 3);
    attr.needsUpdate = true;
    opts.changed?.();
  };
  const collapse = (p: BatchPart, why: string) => {
    let set = holds.get(p);
    if (!set) holds.set(p, (set = new Set()));
    if (set.size === 0) {
      const attr = positions(p);
      const a = attr.array as Float32Array;
      saved.set(p, a.slice(p.start * 3, (p.start + p.count) * 3));
      // the range's own first vertex, not the origin: the bounds of the merged mesh stay where they were
      const x = a[p.start * 3];
      const y = a[p.start * 3 + 1];
      const z = a[p.start * 3 + 2];
      for (let v = p.start + 1; v < p.start + p.count; v++) {
        a[v * 3] = x;
        a[v * 3 + 1] = y;
        a[v * 3 + 2] = z;
      }
      touched(attr, p);
    }
    set.add(why);
  };
  const release = (p: BatchPart, why: string) => {
    const set = holds.get(p);
    if (!set || !set.delete(why) || set.size > 0) return;
    holds.delete(p);
    const keep = saved.get(p);
    saved.delete(p);
    if (!keep) return;
    const attr = positions(p);
    (attr.array as Float32Array).set(keep, p.start * 3);
    touched(attr, p);
  };

  // ── the pieces ────────────────────────────────────────────────────────────
  const describe = (key: string, kind: ScenePiece['kind'], def: ScenePiece['def'], level: string, own: BatchPart[]): ScenePiece => {
    const box = new THREE.Box3();
    for (const p of own) box.union(p.box);
    if (!box.isEmpty()) box.translate(origin);
    const pivot = box.isEmpty() ? origin.clone() : new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
    const parts = own.map((p) => ({ box: p.box.clone().translate(origin), color: colorOf(p.mesh.material), mat: matOf(p.mesh.material), foot: footOf(p, origin) }));
    return { key, kind, def, level, pivot, box, parts };
  };
  const entry = (piece: ScenePiece, own: BatchPart[], all: BatchPart[]): Entry => ({
    piece, own, all,
    side: sideByKey.get(piece.key) ?? null,
    floor: floorByKey.get(piece.key) ?? null,
    levelGroup: levelGroups.get(piece.level) ?? built.levels[0].group,
    mode: 'merged', lifted: null, surface: null, framesOff: new Set(),
  });

  const entries = new Map<string, Entry>();
  for (const [key, e] of built.pieces) {
    const own = byTag.get(key) ?? [];
    const side = sideByKey.get(key);
    const floor = floorByKey.get(key);
    const def: ScenePiece['def'] = e.kind === 'thing' && e.def
      ? { name: e.def.name, note: e.def.note ?? '', solid: e.def.solid ?? true, walk: e.def.walk ?? false }
      : e.kind === 'wall'
        ? { name: side?.name ?? t('Стена'), note: '', solid: true, walk: false }
        : { name: floor?.name ?? t('Пол'), note: '', solid: true, walk: true };
    const frames = side ? side.openings.flatMap((_o, n) => byTag.get(`${key}#f${n}`) ?? []) : [];
    const piece = describe(key, e.kind, def, e.level, own);
    const mech = e.kind === 'thing' && e.def ? mechOfDef(e.def, origin, piece.pivot) : undefined;
    if (mech && piece.def) piece.def.mech = mech;
    const stops = e.kind === 'thing' && e.def ? stopsOfDef(e.def) : undefined;
    if (stops && piece.def) piece.def.stops = stops;
    if (e.kind === 'thing' && e.def?.remember === true && piece.def) piece.def.remember = true;
    if (e.kind === 'thing' && e.def?.cursed === true && piece.def) piece.def.cursed = true;
    if (e.kind === 'thing' && e.def?.breaks !== undefined && piece.def) piece.def.breaks = e.def.breaks;
    if (e.kind === 'thing' && e.def?.traits !== undefined && piece.def) piece.def.traits = e.def.traits;
    const sup = e.kind === 'thing' ? e.def?.support : undefined;
    if (sup && piece.def) {
      const own = (v: Vec3): Vec3 => [mm(v[0] + origin.x - piece.pivot.x), mm(v[1] + origin.y - piece.pivot.y), mm(v[2] + origin.z - piece.pivot.z)];
      piece.def.support = { min: own(sup.min), max: own(sup.max) };
    }
    entries.set(key, entry(piece, own, [...own, ...frames]));
  }
  const find = (key: string) => entries.get(key);

  // ── lifting ───────────────────────────────────────────────────────────────
  const frameIndex = (tag: string | null): number => {
    const m = tag ? /#f(\d+)$/.exec(tag) : null;
    return m ? Number(m[1]) : -1;
  };
  /** One mesh per tag and material, the vertices relative to the pivot, with the shared materials of the merged meshes. */
  const copyOf = (e: Entry, parts: BatchPart[], name: string, at: THREE.Vector3): THREE.Group => {
    const group = new THREE.Group();
    group.name = name;
    group.position.copy(at);
    const buckets = new Map<string, BatchPart[]>();
    for (const p of parts) {
      const material = p.mesh.material as THREE.Material;
      const k = `${p.tag ?? ''}|${material.uuid}`;
      let list = buckets.get(k);
      if (!list) buckets.set(k, (list = []));
      list.push(p);
    }
    for (const list of buckets.values()) {
      // unindexed copies: a welded (claimed, untagged) part gives each corner of its triangles its own vertex
      const n = list.reduce((s, p) => s + p.faceCount * 3, 0);
      const pos = new Float32Array(n * 3);
      const nor = new Float32Array(n * 3);
      const uv = new Float32Array(n * 2);
      const more = (['color', 'uv1'] as const).filter((name) => list[0].mesh.geometry.attributes[name] !== undefined)
        .map((name) => ({ name, size: list[0].mesh.geometry.attributes[name].itemSize, out: new Float32Array(n * list[0].mesh.geometry.attributes[name].itemSize) }));
      let o = 0;
      for (const p of list) {
        const src = original(p);
        const g = p.mesh.geometry;
        const normals = g.attributes.normal.array as Float32Array;
        const uvs = g.attributes.uv.array as Float32Array;
        const corners = cornersOf(p);
        for (let i = 0; i < corners.length; i++) {
          const v = corners[i];
          const s = v - p.start;
          pos[(o + i) * 3] = src[s * 3] - at.x;
          pos[(o + i) * 3 + 1] = src[s * 3 + 1] - at.y;
          pos[(o + i) * 3 + 2] = src[s * 3 + 2] - at.z;
          nor[(o + i) * 3] = normals[v * 3];
          nor[(o + i) * 3 + 1] = normals[v * 3 + 1];
          nor[(o + i) * 3 + 2] = normals[v * 3 + 2];
          uv[(o + i) * 2] = uvs[v * 2];
          uv[(o + i) * 2 + 1] = uvs[v * 2 + 1];
          for (const { name, size, out } of more) for (let k = 0; k < size; k++) out[(o + i) * size + k] = g.attributes[name].array[v * size + k];
        }
        o += corners.length;
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      for (const { name, size, out } of more) geometry.setAttribute(name, new THREE.BufferAttribute(out, size));
      geometry.computeBoundingSphere();
      const first = list[0];
      const mesh = new THREE.Mesh(geometry, first.mesh.material);
      mesh.castShadow = first.mesh.castShadow;
      mesh.receiveShadow = first.mesh.receiveShadow;
      const f = frameIndex(first.tag);
      if (f >= 0) {
        mesh.name = `frame-${f}`;
        mesh.visible = !e.framesOff.has(f);
      }
      group.add(mesh);
    }
    return group;
  };
  const why = (key: string) => `piece:${key}`;
  const drop = (e: Entry) => {
    if (!e.lifted) return;
    disposeGroup(e.lifted.group);
    disposeGroup(e.lifted.upper);
    e.lifted = null;
  };
  const lift = (key: string): Lifted | null => {
    const e = find(key);
    if (!e) return null;
    if (e.mode === 'lifted' && e.lifted) return e.lifted;
    for (const p of e.all) collapse(p, why(key));
    const at = e.piece.pivot.clone().sub(origin);
    const upperParts = e.all.filter((p) => p.mesh.parent !== null && uppers.has(p.mesh.parent));
    const lowerParts = e.all.filter((p) => !upperParts.includes(p));
    const group = copyOf(e, lowerParts, `piece-${key}`, at);
    e.levelGroup.add(group);
    let upper: THREE.Group | null = null;
    if (e.side) {
      upper = copyOf(e, upperParts, `piece-${key}-upper`, at);
      e.side.upper.add(upper);
    }
    e.lifted = { group, upper };
    e.mode = 'lifted';
    return e.lifted;
  };
  const hide = (key: string) => {
    const e = find(key);
    if (!e) return;
    for (const p of e.all) collapse(p, why(key));
    drop(e);
    e.mode = 'hidden';
  };
  const settle = (key: string) => {
    const e = find(key);
    if (!e) return;
    for (const p of e.all) release(p, why(key));
    drop(e);
    e.mode = 'merged';
  };

  // ── sides and floors ──────────────────────────────────────────────────────
  const sideHolds = (s: RoomSide, p: THREE.Vector3): boolean => {
    const dx = p.x - s.origin.x;
    const dz = p.z - s.origin.z;
    const along = dx * Math.cos(s.ry) - dz * Math.sin(s.ry);
    const across = dx * Math.sin(s.ry) + dz * Math.cos(s.ry);
    const y = p.y - s.origin.y;
    if (along < -SURFACE_EPS || along > s.len + SURFACE_EPS) return false;
    if (y < -SURFACE_EPS || y > s.height + SURFACE_EPS) return false;
    if (across < -s.t - TRIM_REACH || across > TRIM_REACH) return false;
    return !s.openings.some((o) => along > o.s0 && along < o.s1 && y > o.sill && y < o.top);
  };
  const floorLocal = (f: RoomFloor, p: THREE.Vector3) => insidePolygon(f.outline, p.x - origin.x, p.z - origin.z);
  const surfaceAt = (p: THREE.Vector3): string | null => {
    const floors = [...floorByKey.values()];
    for (const f of floors) if (Math.abs(p.y - f.y) <= SURFACE_EPS && floorLocal(f, p)) return f.key;
    for (const s of sideByKey.values()) if (sideHolds(s, p)) return s.key;
    for (const f of floors) if (p.y <= f.y + SURFACE_EPS && p.y >= f.y - f.depth - SURFACE_EPS && floorLocal(f, p)) return f.key;
    return null;
  };

  const setSurface = (key: string, meshes: { lower: THREE.Object3D | null; upper: THREE.Object3D | null } | null) => {
    const e = entries.get(key);
    if (!e || (!e.side && !e.floor)) return;
    if (e.surface) {
      e.surface.lower?.removeFromParent();
      e.surface.upper?.removeFromParent();
      e.surface = null;
    }
    if (!meshes) {
      for (const p of e.own) release(p, 'surface');
      return;
    }
    for (const p of e.own) collapse(p, 'surface');
    if (meshes.lower) e.levelGroup.add(meshes.lower);
    if (meshes.upper) (e.side ? e.side.upper : e.levelGroup).add(meshes.upper);
    e.surface = { ...meshes };
  };

  const showFrame = (key: string, opening: number, shown: boolean) => {
    const e = entries.get(key);
    if (!e?.side) return;
    for (const p of byTag.get(`${key}#f${opening}`) ?? []) {
      if (shown) release(p, 'frame');
      else collapse(p, 'frame');
    }
    if (shown) e.framesOff.delete(opening);
    else e.framesOff.add(opening);
    for (const g of [e.lifted?.group, e.lifted?.upper]) {
      for (const m of g?.children ?? []) if (m.name === `frame-${opening}`) m.visible = shown;
    }
  };

  /** The tag of the kit call a face of a merged mesh came from. */
  const tagAt = (mesh: THREE.Object3D, faceIndex: number): string | null => {
    const list = byMesh.get(mesh);
    if (!list) return null;
    let lo = 0;
    let hi = list.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const p = list[mid];
      if (faceIndex < p.faceStart) hi = mid - 1;
      else if (faceIndex >= p.faceStart + p.faceCount) lo = mid + 1;
      else return p.tag;
    }
    return null;
  };
  const pieceAt = (mesh: THREE.Object3D, faceIndex: number): string | null => {
    const tag = tagAt(mesh, faceIndex);
    return tag !== null && entries.get(tag)?.piece.kind === 'thing' ? tag : null;
  };
  const ownerAt = (mesh: THREE.Object3D, faceIndex: number): { key: string; kind: ScenePiece['kind'] } | null => {
    let key = byMesh.has(mesh) ? tagAt(mesh, faceIndex) : null;
    if (key === null && !byMesh.has(mesh)) {
      for (let o: THREE.Object3D | null = mesh; o && key === null; o = o.parent) {
        const named = /^(?:piece|surface)-(.+)$/.exec(o.name)?.[1] ?? null;
        key = named === null || entries.has(named) ? named : named.replace(/-upper$/, '');
      }
    }
    const e = key === null ? undefined : entries.get(key) ?? entries.get(key.replace(/#f\d+$/, ''));
    return e ? { key: e.piece.key, kind: e.piece.kind } : null;
  };

  return {
    list: () => [...entries.values()].map((e) => e.piece),
    get: (key) => find(key)?.piece,
    rooms: () => built.rooms,
    surfaceAt,
    pieceAt,
    ownerAt,
    fits(key, body) {
      const e = find(key);
      if (!e) return false;
      if (body.kind !== 'piece' || !body.frame) return true;
      if (!e.side) return false;
      const [x, z, ry] = e.side.frame;
      const [bx, bz, bry] = body.frame;
      return Math.hypot(bx - x, bz - z) <= FRAME_DIST + 1e-9 && Math.abs(wrapAngle(bry - ry)) <= FRAME_ANGLE + 1e-9;
    },
    lift,
    hide,
    settle,
    state: (key) => find(key)?.mode ?? 'merged',
    triangles(key, part) {
      const p = find(key)?.own[part];
      if (!p) return new Float32Array(0);
      const out = original(p).slice();
      for (let i = 0; i < out.length; i += 3) {
        out[i] += origin.x;
        out[i + 1] += origin.y;
        out[i + 2] += origin.z;
      }
      return out;
    },
    setSurface,
    showFrame,
  };
}
