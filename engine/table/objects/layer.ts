// The object layer of one page: what the store holds becomes batches, objects drawn alone, lifted or hidden scene
// pieces and marks of destroyed things; and the layer answers picks, boxes, footprints and the
// triangles the physics of a break reads. Public code: the game master's parts reach it only through setExtra.

import type { nothing, TemplateResult } from 'lit-html';
import * as THREE from 'three';
import { assetUrl } from '../../../shared/ids.ts';
import type { Id, Mech, MechState, ObjectBody, ShapeSpec, Vec2, Vec3 } from '../../../shared/model.ts';
import type { Blocker } from '../../../shared/objects/blockers.ts';
import { mechOf, moving, offsetAt, offsetOf } from '../../../shared/objects/mech.ts';
import type { MechOffset } from '../../../shared/objects/mech.ts';
import { chainOf, tokenPoseAt } from '../../../shared/objects/carry.ts';
import { motionRuns, poseAt } from '../../../shared/objects/motion.ts';
import { areaOutline } from '../../../shared/objects/zones.ts';
import type { ObjectGm, ObjectPublic, ObjectView } from '../../../shared/view.ts';
import type { InputHandler } from '../../input-core.ts';
import { lookAtPoint } from '../../net/marks.ts';
import { levelAt, levelFrom } from '../../levels.ts';
import { REFLOOR_NEAR } from '../../world/camera-limits.ts';
import type { Lifted } from '../../scene-pieces.ts';
import { acquireModel, createModelFigure } from '../figure/model.ts';
import type { ModelTemplate } from '../figure/model.ts';
import type { FigurineVisual, VisualEnv } from '../figure/types.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { tokenLayer } from '../tokens/attach.ts';
import { createBatches, createObjectMaterials, GHOST_OPACITY, WEAR_DARK } from './batch.ts';
import { carriedBy, pageCarry } from './carrying.ts';
import type { BatchKind } from './batch.ts';
import { WALKED } from '../../surfaces.ts';
import { modelsWithin } from './budget.ts';
import { footprintOf } from './footprints.ts';
import { hoverTip, pickAt } from './pick.ts';
import { createPictures, pictureSpot, type PictureSpot } from './pictures.ts';
import { appearRuns, appearT, GLOW_COLOR, glowColorOf, glowOf, growth, STASH_GLOW_COLOR, STASH_VANISH_MS, stashVanishOf, leavesAs, VANISH_MS, vanishOf } from './traits/jjk/appear.ts';
import { handPicked } from './traits/jjk/held.ts';
import { inkSurface } from '../../fx/code/ink-portal.ts';
import { buildShape, disposeShape } from './shapes.ts';
import type { ObjectHit, ObjectsLayer, ObjectsOptions, ShapeMesh } from './types.ts';
import type { WreckLayer } from './wreck.ts';

/** Seconds an object takes to glide to a new pose. */
export const GLIDE_S = 0.25;
/** Metres above its floor the mark of a destroyed object lies. */
const MARK_LIFT = 0.02;
const MARK_OPACITY = 0.6;
const MARK_COLOR = 0x3a332c;
const OUTLINE_COLOR = 0xe8d9a8;

type Extra = ((id: Id) => TemplateResult | typeof nothing) | null;
type Seen = ObjectPublic | ObjectGm;
interface Pose { p: Vec3; ry: number; s: number }

/** Meshes given copies of their materials for a look, and what to put back. */
interface Restyle {
  originals: Map<THREE.Mesh, { material: THREE.Material | THREE.Material[]; cast: boolean }>;
  clones: THREE.Material[];
}

interface ModelSlot {
  asset: string;
  yaw: number;
  state: 'loading' | 'ready' | 'failed';
  template: ModelTemplate | null;
  release: (() => void) | null;
  figure: FigurineVisual | null;
  /** The figure's materials share the template's, so a look works on copies. */
  style: Restyle;
}

interface Drawn {
  id: Id;
  view: Seen;
  shape: ShapeSpec;
  key: string;
  meshes: ShapeMesh[];
  level: string;
  walk: boolean;
  ghost: boolean;
  pose: Pose;
  glide: { from: Pose; t: number } | null;
  /** The look its alone group was built with; '' when it has none. */
  aloneLook: string;
  alone: THREE.Group | null;
  model: ModelSlot | null;
  /** Shown at all: false while destroyed. */
  shown: boolean;
  mech: Mechanism | null;
  /** The glow of cursed energy over a thing «Созидание» makes while it grows (appear.ts); its own material. */
  glow: Glow | null;
  /** What is drawn of it while its light is out (`meshesNow`). */
  out: { look: string; meshes: ShapeMesh[] } | null;
}

interface Glow { group: THREE.Group; mat: THREE.MeshBasicMaterial }

/**
 * A dismissed thing of «Созидание» dissolving where it stood: its group, the geometry it owns now, its glow; a thing put
 * back into a stash goes into a small ink painting at its middle instead (`portal`).
 */
interface Vanishing {
  group: THREE.Object3D; meshes: ShapeMesh[]; glow: Glow | null; t0: number; portal: ReturnType<typeof inkSurface> | null;
  /** The model of a thing that goes into a stash's painting; it is given back at the end. */
  slot: ModelSlot | null;
}

/** A mechanism as the page holds it. */
interface Mechanism { mech: Mech; state: MechState }

interface PieceState extends Restyle {
  key: Id;
  look: string;
  lifted: Lifted | null;
  base: THREE.Vector3 | null;
  ghost: boolean;
}

/** Puts the materials and shadows of a look back and frees its copies. */
function unstyle(r: Restyle): void {
  for (const [mesh, was] of r.originals) {
    mesh.material = was.material;
    mesh.castShadow = was.cast;
  }
  r.originals.clear();
  for (const m of r.clones) m.dispose();
  r.clones = [];
}

/** The wear and hidden looks on every mesh under `roots`, on copies of the materials so shared ones stay as they are. */
function restyle(r: Restyle, roots: ReadonlyArray<THREE.Object3D | null>, ghost: boolean, wear: 0 | 1 | 2, noShadow: boolean): void {
  unstyle(r);
  const dark = WEAR_DARK[wear];
  const copies = new Map<THREE.Material, THREE.Material>();
  const one = (m: THREE.Material): THREE.Material => {
    let c = copies.get(m);
    if (c) return c;
    c = m.clone();
    const colored = c as THREE.Material & { color?: THREE.Color };
    if (colored.color instanceof THREE.Color) colored.color.multiplyScalar(dark);
    if (ghost) {
      c.transparent = true;
      c.opacity = GHOST_OPACITY;
      c.depthWrite = false;
    }
    copies.set(m, c);
    r.clones.push(c);
    return c;
  };
  for (const root of roots) {
    root?.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      r.originals.set(obj, { material: obj.material, cast: obj.castShadow });
      if (wear > 0 || ghost) obj.material = Array.isArray(obj.material) ? obj.material.map(one) : one(obj.material);
      if (noShadow || ghost) obj.castShadow = false;
    });
  }
}

export interface LayerParts {
  wreck: WreckLayer | null;
  card: { refresh(): void } | null;
}

/** The layer and what the entry point drives it with. */
export interface ObjectLayerCore extends ObjectsLayer {
  /** Applies what the store holds now. */
  sync(): void;
  /** Glides and the batches that changed; true while anything of the layer moved or was rebuilt. */
  tick(dt: number): boolean;
  readonly input: InputHandler;
  /** Escape: drops the selected object; true when there was one. */
  escape(): boolean;
  /** After a level switch. */
  refreshVisibility(): void;
  /** After «Качество»: a lifted piece of a weak device casts no shadow without it. */
  refreshQuality(): void;
  /** A figurine was selected: the object selection goes. */
  tokenSelected(): void;
  /** Figurines moved: what they carry follows them as they are drawn. `ids` absent: any figurine. */
  tokensMoved(ids?: readonly Id[]): void;
  extra(): Extra;
  /** The pose an object is drawn at now, mid-move on the server clock and mid-glide included; null when it is not drawn. */
  poseOf(id: Id): { p: Vec3; ry: number } | null;
  /**
   * Where a thing of its own shape burns as drawn now, world metres: the middle of its parts that shine by themselves,
   * else of its top; and the floor under it. null when it is not drawn, broken, or on a floor not shown.
   */
  flameOf(id: Id): { at: Vec3; floor: number } | null;
  parts: LayerParts;
  /** `moving`: objects animated and figurines ridden by this layer in the last frame; 0 lets the page idle. */
  stats(): { calls: number; batches: number; vertices: number; rebuilds: number; built: number; moving: number };
}

const cores = new WeakMap<ObjectsLayer, ObjectLayerCore>();

/** The game master's block of the card, as setExtra last set it; null on a player's page and before. */
export function extraOf(layer: ObjectsLayer): Extra {
  return cores.get(layer)?.extra() ?? null;
}

const UP = new THREE.Vector3(0, 1, 0);
const AXES = { x: new THREE.Vector3(1, 0, 0), y: UP, z: new THREE.Vector3(0, 0, 1) } as const;

/** The mechanism of a view, if it has one. */
const mechanismOf = (v: ObjectView): Mechanism | null => {
  const m = v.view === 'absent' ? undefined : mechOf(v);
  return m === undefined ? null : { mech: m.mech, state: m.state };
};

/** In the own frame: turned about the axis through the hinge, then moved. Identity in the state an object is built in. */
function mechMatrix(off: MechOffset): THREE.Matrix4 {
  const [hx, hy, hz] = off.hinge;
  return new THREE.Matrix4().makeTranslation(off.t[0] + hx, off.t[1] + hy, off.t[2] + hz)
    .multiply(new THREE.Matrix4().makeRotationAxis(AXES[off.axis], off.angle))
    .multiply(new THREE.Matrix4().makeTranslation(-hx, -hy, -hz));
}
const isIdentity = (off: MechOffset) => off.angle === 0 && off.t[0] === 0 && off.t[1] === 0 && off.t[2] === 0;
const isSeen = (v: ObjectView | undefined): v is Seen => v !== undefined && v.view !== 'absent';
const samePose = (a: Pose, b: Pose) => a.p[0] === b.p[0] && a.p[1] === b.p[1] && a.p[2] === b.p[2] && a.ry === b.ry && a.s === b.s;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const k = Math.min(1, Math.max(0, t));
  const e = k * k * (3 - 2 * k);
  return {
    p: [a.p[0] + (b.p[0] - a.p[0]) * e, a.p[1] + (b.p[1] - a.p[1]) * e, a.p[2] + (b.p[2] - a.p[2]) * e],
    ry: a.ry + wrap(b.ry - a.ry) * e,
    s: a.s + (b.s - a.s) * e,
  };
}

/** Ground [x, z] outlines of footprints, as the rule turns them. */
function outlinesOf(list: readonly Blocker[]): Vec2[][] {
  return list.map((b) => {
    if (b.kind === 'poly') return b.pts.map(([x, z]): Vec2 => [x, z]);
    if (b.kind === 'disc') return Array.from({ length: 32 }, (_, i): Vec2 => [b.c[0] + b.r * Math.cos((i / 32) * Math.PI * 2), b.c[1] + b.r * Math.sin((i / 32) * Math.PI * 2)]);
    const c = Math.cos(b.ry);
    const s = Math.sin(b.ry);
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([u, v]): Vec2 => {
      const x = u * b.half[0];
      const z = v * b.half[1];
      return [b.c[0] + x * c + z * s, b.c[1] - x * s + z * c];
    });
  });
}

/** Flat polygons on the ground of the world, lying at `y`, in the frame of a group at `origin`. */
function flatGeometry(rings: readonly Vec2[][], y: number, origin: THREE.Vector3): THREE.BufferGeometry {
  const parts = rings.filter((r) => r.length >= 3).map((ring) => {
    const g = new THREE.ShapeGeometry(new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x - origin.x, -(z - origin.z)))));
    g.rotateX(-Math.PI / 2);
    g.translate(0, y - origin.y, 0);
    return g.index !== null ? g.toNonIndexed() : g;
  });
  const total = parts.reduce((s, g) => s + g.getAttribute('position').count, 0);
  const pos = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of parts) {
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    uv.set(g.getAttribute('uv').array as Float32Array, o * 2);
    o += g.getAttribute('position').count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeVertexNormals();
  return out;
}

export function createObjectLayer(table: Table, o: ObjectsOptions = {}): ObjectLayerCore {
  const { ctx, store } = table;
  const gm = table.role === 'gm';
  const origin = ctx.built.origin;
  // the lowest first; the floors of a raised map come into the list while the page runs
  const { levels } = ctx.built;
  const shownLevel = (level: string): boolean => ctx.shownAt(levelFrom(levels.find((l) => l.def.id === level) ?? levels[0], origin.y));
  const levelFor = (y: number): string => levels[levelAt(levels, y, origin.y)].def.id;

  const root = new THREE.Group();
  root.name = 'objects';
  root.position.copy(origin);
  ctx.scene.add(root);
  const loose = new Map<string, THREE.Group>();
  const walkers = new Map<string, THREE.Group>();
  const container = (level: string, walk: boolean): THREE.Group => {
    const map = walk ? walkers : loose;
    let g = map.get(level);
    if (!g) {
      g = new THREE.Group();
      g.name = walk ? 'objects-walk' : `objects-${level}`;
      g.userData[WALKED] = walk;
      if (!walk) {
        g.visible = shownLevel(level);
        root.add(g);
      }
      map.set(level, g);
    }
    // a floor told of again has another group
    if (walk) (levels.find((l) => l.def.id === level) ?? levels[0]).group.add(g);
    return g;
  };

  const mats = createObjectMaterials(o);
  const batches = createBatches({ container, material: (kind) => mats.material(kind) });
  const drawn = new Map<Id, Drawn>();
  const pieceStates = new Map<Id, PieceState>();
  const marks = new Map<Id, { key: string; mesh: THREE.Mesh }>();
  const markMaterial = new THREE.MeshBasicMaterial({ color: MARK_COLOR, transparent: true, opacity: MARK_OPACITY, depthWrite: false });
  {
    const cracks = o.pattern?.('cracks') ?? null;
    if (cracks) {
      const map = cracks.clone();
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.needsUpdate = true;
      markMaterial.map = map;
    }
  }
  const parts: LayerParts = { wreck: null, card: null };
  let built = 0;
  let selected: Id | null = null;
  const listeners = new Set<(id: Id | null) => void>();
  let extra: Extra = null;
  /** The game master's lines under an object's hover tip (its hint), as setTipExtra last set it; null on a player's page. */
  let tipExtra: ((id: Id) => string) | null = null;
  let outline: THREE.Box3Helper | null = null;
  let live = true;

  // ── mechanisms and timed moves ────────────────────────────────────────────
  /** Objects whose ready animation or timed move runs or waits for its moment: the layer asks for frames only for these. */
  const animating = new Set<Id>();
  const clockNow = (): number => table.clock.now();
  /** The offset to draw now: the end state with reduced motion, else the moment of the server clock. */
  const offsetNow = (m: Mechanism): MechOffset => (ctx.device.reducedMotion ? offsetOf(m.mech, m.state.v) : offsetAt(m.mech, m.state, clockNow()));
  const runs = (m: Mechanism | null): boolean => m !== null && !ctx.device.reducedMotion && moving(m.mech, m.state, clockNow());
  const carry = pageCarry(table);
  /** A carried record whose carrier is on its way: drawn each frame where the carrier has it (shared/objects/carry.ts). */
  const rides = (v: Seen): boolean => carry.ridePose(v, clockNow()) !== null;
  const moveRuns = (v: Seen): boolean => !ctx.device.reducedMotion && (motionRuns(v.motion, clockNow()) || rides(v));
  /** The record's pose to draw now: mid-move at the moment of the server clock, the end with reduced motion. */
  const movedPose = (v: Seen): Pose => {
    const ride = (ctx.device.reducedMotion ? null : carry.ridePose(v, clockNow())) ?? carry.cardPose(v, clockNow());
    if (ride !== null) return { p: ride.p, ry: ride.ry, s: v.s };
    if (ctx.device.reducedMotion || v.motion === undefined) return { p: v.p, ry: v.ry, s: v.s };
    const at = poseAt(v, clockNow());
    return { p: at.p, ry: at.ry, s: v.s };
  };
  /** `v`: the view of a shown object, null for one that plays nothing (destroyed, a surface). */
  const track = (id: Id, v: Seen | null) => {
    if (v !== null && (runs(mechanismOf(v)) || moveRuns(v) || grows(v))) animating.add(id);
    else animating.delete(id);
  };
  /** A thing «Созидание» made, growing on the server clock (appear.ts); never with reduced motion. */
  const grows = (v: Seen): boolean => !ctx.device.reducedMotion && appearRuns(v, clockNow());
  /** The glow's own material: additive light over the thing's faces, drawn in front of them without a fight for depth. */
  const glowMaterial = (color: number) => new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  /** A thing taken out of a stash glows pale as paper; one «Созидание» makes, green. */
  const glowColor = (v: Seen): number => glowColorOf(v);
  const glowOver = (meshes: readonly ShapeMesh[], color = GLOW_COLOR): Glow => {
    const mat = glowMaterial(color);
    const group = new THREE.Group();
    group.name = 'object-glow';
    for (const m of meshes) {
      const mesh = new THREE.Mesh(m.geometry, mat);
      mesh.renderOrder = 3;
      group.add(mesh);
    }
    return { group, mat };
  };
  const dropGlow = (d: Drawn) => {
    if (!d.glow) return;
    d.glow.group.removeFromParent();
    d.glow.mat.dispose();
    d.glow = null;
  };
  /** Things dismissed on this page that still dissolve; the layer asks for frames while there are any. */
  const vanishing: Vanishing[] = [];
  const dropVanishing = (v: Vanishing) => {
    if (v.slot) dropModel(v.slot);
    else v.group.removeFromParent();
    v.glow?.mat.dispose();
    disposeShape(v.meshes);
    if (v.portal) {
      v.portal.mesh.removeFromParent();
      v.portal.material.dispose();
      v.portal.geometry.dispose();
    }
  };

  // ── figurines riding on things ────────────────────────────────────────────
  /** The figurines that ride on something, as the store holds them; refreshed when figurines change. */
  let riders: Id[] = [];
  /** The figurines this layer drew where their carrier has them in the frame before. */
  const riding = new Set<Id>();
  const refreshRiders = () => {
    riders = store.tokens().filter((t) => t.carrier !== undefined).map((t) => t.id);
  };
  /** Whether a timed move runs in the chain of objects that carries the figurine `id` at `now`. */
  const carrierRuns = (id: Id, now: number): boolean => {
    const c = store.token(id)?.carrier;
    return c !== undefined && chainOf(carry.read, c).some((x) => x.kind === 'object' && motionRuns(carry.read.object(x.id)?.motion, now));
  };
  /**
   * Puts every figurine whose carrier is on a timed move where the carrier has it at this moment of the server clock;
   * one whose carrier stopped goes back to its record, which already holds the end. True while any rides.
   */
  const rideTokens = (): boolean => {
    if (riders.length === 0 && riding.size === 0) return false;
    const manager = tokenLayer(ctx)?.manager;
    if (!manager) return false;
    const now = clockNow();
    const still = new Set<Id>();
    for (const id of riders) {
      const t = store.token(id);
      if (t === undefined || ctx.device.reducedMotion || !carrierRuns(id, now)) continue;
      const at = tokenPoseAt(carry.read, t, now);
      if (at === null) continue;
      manager.move(id, at.p, at.ry, { snap: true, up: t.up });
      still.add(id);
    }
    for (const id of riding) {
      if (still.has(id)) continue;
      const t = store.token(id);
      if (t !== undefined) manager.move(id, t.p, t.ry, { snap: true, up: t.up });
    }
    riding.clear();
    for (const id of still) riding.add(id);
    return still.size > 0;
  };

  // ── models ──────────────────────────────────────────────────────────────
  let ownEnv: VisualEnv | null = null;
  const env = (): VisualEnv => {
    const shared = tokenLayer(ctx)?.env;
    if (shared) return shared;
    ownEnv ??= {
      assetUrl,
      quality: ctx.state.quality !== false,
      weak: ctx.device.weak,
      lighting: ctx.def?.lighting ?? 'day',
      anisotropy: 4,
      viewport: new THREE.Vector2(1, 1),
      invalidate: () => ctx.markDirty(),
    };
    return ownEnv;
  };
  let allowed = new Set<Id>();
  const recount = () => {
    const items = [...drawn.values()].filter((d) => d.model !== null && d.shown).map((d) => ({
      id: d.id,
      since: d.view.since,
      stats: d.model?.state === 'ready' && d.model.template ? d.model.template.stats : null,
    }));
    allowed = modelsWithin(items, ctx.device.weak);
  };
  const dropModel = (slot: ModelSlot | null) => {
    if (!slot) return;
    unstyle(slot.style);
    slot.figure?.object.removeFromParent();
    slot.figure?.dispose();
    slot.figure = null;
    // the template goes back after the figure made from it
    slot.release?.();
    slot.release = null;
    slot.template = null;
    slot.state = 'failed';
  };
  const loadModel = (d: Drawn, shape: Extract<ShapeSpec, { kind: 'model' }>): ModelSlot => {
    const slot: ModelSlot = {
      asset: shape.asset, yaw: shape.yaw, state: 'loading', template: null, release: null, figure: null,
      style: { originals: new Map(), clones: [] },
    };
    acquireModel(shape.asset, env()).then(
      ({ template, release }) => {
        if (!live || drawn.get(d.id)?.model !== slot) {
          release();
          return;
        }
        slot.state = 'ready';
        slot.template = template;
        slot.release = release;
        refreshModels();
      },
      () => {
        if (!live || drawn.get(d.id)?.model !== slot) return;
        slot.state = 'failed';
        refreshModels();
      },
    );
    return slot;
  };
  const modelState = (d: Drawn): 'failed' | 'over' | null => {
    if (!d.model) return null;
    if (d.model.state === 'failed') return 'failed';
    return d.model.state === 'ready' && !allowed.has(d.id) ? 'over' : null;
  };

  // ── objects with a shape ──────────────────────────────────────────────────
  const matrixOf = (pose: Pose): THREE.Matrix4 =>
    new THREE.Matrix4().compose(
      new THREE.Vector3(pose.p[0] - origin.x, pose.p[1] - origin.y, pose.p[2] - origin.z),
      new THREE.Quaternion().setFromAxisAngle(UP, pose.ry),
      new THREE.Vector3(pose.s, pose.s, pose.s),
    );
  const worldMatrix = (pose: Pose): THREE.Matrix4 => matrixOf(pose).premultiply(new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z));
  /** What the mechanism of a drawn object adds to its pose now; identity without one. */
  const mechNow = (d: Drawn): THREE.Matrix4 => (d.mech ? mechMatrix(offsetNow(d.mech)) : new THREE.Matrix4());
  const shownPose = (d: Drawn): Pose => {
    const at = movedPose(d.view);
    return d.glide ? lerpPose(d.glide.from, at, d.glide.t / GLIDE_S) : at;
  };
  const wearOfView = (v: Seen) => (v.wreck !== null ? 0 : v.wear);

  /** «Картинка» of a thing with a shape of its own; a model is looked at as it is. */
  const pictureOf = (v: Seen): string | null => (v.body.kind === 'shape' && v.body.shape.kind !== 'model' ? v.traits?.picture?.top ?? null : null);
  const pictures = createPictures({
    assetUrl: table.assetUrl ?? assetUrl,
    weak: ctx.device.weak,
    loaded(id) {
      if (!live) return;
      for (const d of drawn.values()) if (pictureOf(d.view) === id) place(d);
      ctx.markDirty();
    },
  });
  /** The picture to draw now and where it lies; null for none, or while it loads. */
  const pictureNow = (d: Drawn): { id: string; spot: PictureSpot } | null => {
    const id = pictureOf(d.view);
    const size = id === null ? null : pictures.size(id);
    const spot = size === null ? null : pictureSpot(d.id, d.meshes, d.view.s, size.w, size.h);
    return id === null || spot === null ? null : { id, spot };
  };

  /** Of a thing whose light is out: the flame of a fire is gone, a lamp's shining parts are dull. */
  const lampOut = (v: Seen): 'fire' | 'lamp' | null => {
    const light = v.traits?.light;
    return light === undefined || light.on ? null : light.tone === 'fire' ? 'fire' : 'lamp';
  };
  const meshesNow = (d: Drawn): ShapeMesh[] => {
    const out = lampOut(d.view);
    if (out === null) return d.meshes;
    // one list per look: a batch compares it to know whether anything changed
    if (d.out?.look !== out) {
      const rest = d.meshes.filter((m) => m.mat !== 'glow');
      // a thing of flame alone stays to be seen and clicked
      const meshes = out === 'fire' && rest.length > 0 ? rest : d.meshes.map((m) => (m.mat === 'glow' ? { ...m, mat: 'matte' as const } : m));
      d.out = { look: out, meshes };
    }
    return d.out.meshes;
  };

  const dropAlone = (d: Drawn) => {
    dropGlow(d);
    if (!d.alone) return;
    d.alone.removeFromParent();
    d.alone = null;
    d.aloneLook = '';
  };
  const placeAlone = (d: Drawn) => {
    const figure = d.model && d.model.state === 'ready' && d.model.template && allowed.has(d.id) ? d.model : null;
    const kind: BatchKind | null = d.ghost ? 'ghost' : null;
    const wear = wearOfView(d.view);
    const pic = figure ? null : pictureNow(d);
    const look = `${figure ? 'model' : 'shape'}|${d.ghost}|${wear}|${d.key}|${d.walk}|${d.level}|${pic?.id ?? ''}|${pic?.spot.flat}|${lampOut(d.view) ?? ''}`;
    if (!d.alone || d.aloneLook !== look) {
      dropAlone(d);
      const g = new THREE.Group();
      g.name = `object-${d.id}`;
      g.userData.objectId = d.id;
      if (figure && figure.template) {
        figure.figure ??= createModelFigure(figure.template, d.shape.kind === 'model' ? d.shape.yaw : 0, env());
        restyle(figure.style, [figure.figure.object], d.ghost, wear, false);
        const holder = new THREE.Group();
        const height = d.shape.kind === 'model' ? d.shape.height : 1;
        holder.scale.setScalar(height / Math.max(1e-6, figure.template.metrics.height));
        holder.add(figure.figure.object);
        g.add(holder);
      } else {
        if (d.model?.figure) {
          unstyle(d.model.style);
          d.model.figure.object.removeFromParent();
          d.model.figure.dispose();
          d.model.figure = null;
        }
        for (const m of meshesNow(d)) {
          const mesh = new THREE.Mesh(m.geometry, mats.alone(kind ?? m.mat, wear));
          mesh.castShadow = (kind ?? m.mat) !== 'glass' && kind !== 'ghost';
          mesh.receiveShadow = true;
          mesh.visible = pic?.spot.flat !== true;
          g.add(mesh);
        }
        const top = pic ? pictures.mesh(pic.id, pic.spot, d.ghost, wear) : null;
        if (top) g.add(top);
      }
      container(d.level, d.walk).add(g);
      d.alone = g;
      d.aloneLook = look;
    }
    const m = matrixOf(shownPose(d)).multiply(mechNow(d));
    // a thing «Созидание» makes grows from the middle of its base, lit by cursed energy that fades
    const t = grows(d.view) ? appearT(d.view.since, clockNow()) : 1;
    if (t < 1) m.multiply(new THREE.Matrix4().makeScale(growth(t), growth(t), growth(t)));
    m.decompose(d.alone.position, d.alone.quaternion, d.alone.scale);
    d.alone.visible = d.walk || ctx.shownAt(shownPose(d).p[1]);
    const light = t < 1 && !figure ? glowOf(t) : 0;
    if (light > 0) {
      if (!d.glow || d.glow.group.parent !== d.alone) {
        dropGlow(d);
        d.glow = glowOver(d.meshes, glowColor(d.view));
        d.alone.add(d.glow.group);
      }
      d.glow.mat.opacity = light;
    } else dropGlow(d);
  };
  const place = (d: Drawn) => {
    if (!d.shown) {
      batches.remove(d.id);
      dropAlone(d);
      return;
    }
    if (d.model || d.glide || animating.has(d.id) || carry.cardPose(d.view, clockNow()) !== null || pictureNow(d) !== null) {
      batches.remove(d.id);
      placeAlone(d);
      return;
    }
    dropAlone(d);
    batches.set({ id: d.id, level: d.level, walk: d.walk, ghost: d.ghost, wear: wearOfView(d.view), matrix: matrixOf(d.pose).multiply(mechNow(d)), meshes: meshesNow(d) });
  };
  const forget = (id: Id) => {
    const d = drawn.get(id);
    if (!d) return;
    batches.remove(id);
    dropAlone(d);
    dropModel(d.model);
    disposeShape(d.meshes);
    drawn.delete(id);
    animating.delete(id);
  };
  /**
   * A thing «Созидание» made that left the table (dismissed, dissolved past the limit, undone): its last pose shrinks
   * into a flash of cursed energy on this page, which then frees the geometry. Anything else is forgotten at once.
   */
  const dismiss = (id: Id) => {
    const d = drawn.get(id);
    const goes = d === undefined ? null : leavesAs(d.view);
    if (!d || goes === null || !d.shown || ctx.device.reducedMotion) return forget(id);
    const stashed = goes.stashed;
    // a model shrinks only into a stash's painting; a thing «Созидание» made of a model goes at once, as before
    if (d.model && !(stashed && d.model.figure)) return forget(id);
    const box = boxOf(id);
    batches.remove(id);
    dropAlone(d);
    let group: THREE.Object3D;
    let glow: Glow | null = null;
    let slot: ModelSlot | null = null;
    if (d.model) {
      slot = d.model;
      group = (slot.figure as FigurineVisual).object;
      d.model = null;
    } else {
      const own = new THREE.Group();
      own.name = `object-vanish-${id}`;
      for (const m of d.meshes) own.add(new THREE.Mesh(m.geometry, mats.alone(m.mat, wearOfView(d.view))));
      matrixOf(shownPose(d)).decompose(own.position, own.quaternion, own.scale);
      glow = glowOver(d.meshes, stashed ? STASH_GLOW_COLOR : GLOW_COLOR);
      own.add(glow.group);
      container(d.level, d.walk).add(own);
      group = own;
    }
    let portal: Vanishing['portal'] = null;
    if (stashed && box) {
      // a painting a little wider than the thing, at its middle, turned to this screen's camera
      const size = box.getSize(new THREE.Vector3());
      const side = Math.min(1.5, Math.max(0.35, Math.max(size.x, size.y, size.z) * 1.3));
      portal = inkSurface({ ink: '#151515', wash: '#8c8c8c', aspect: 1, seed: (id.charCodeAt(0) % 10) + 0.5 });
      portal.mesh.scale.set(side, side, 1);
      box.getCenter(portal.mesh.position);
      container(d.level, d.walk).add(portal.mesh);
    }
    vanishing.push({ group, meshes: d.meshes, glow, slot, t0: performance.now(), portal });
    drawn.delete(id);
    animating.delete(id);
    ctx.markDirty();
  };
  /** One frame of every dissolve; true while any runs. */
  const vanishTick = (): boolean => {
    if (vanishing.length === 0) return false;
    const now = performance.now();
    for (const v of [...vanishing]) {
      const t = (now - v.t0) / (v.portal ? STASH_VANISH_MS : VANISH_MS);
      if (t >= 1) {
        dropVanishing(v);
        vanishing.splice(vanishing.indexOf(v), 1);
        continue;
      }
      const k = v.portal ? { ...stashVanishOf(t), glow: 0.5 * stashVanishOf(t).open } : { ...vanishOf(t), open: 0 };
      const base = v.group.userData.baseScale as number | undefined ?? v.group.scale.x;
      v.group.userData.baseScale = base;
      v.group.scale.setScalar(base * k.scale);
      if (v.glow) v.glow.mat.opacity = k.glow;
      if (v.portal) {
        v.portal.uniforms.uOpen.value = k.open;
        v.portal.uniforms.uTime.value = t;
        v.portal.mesh.visible = k.open > 0.001;
        v.portal.mesh.quaternion.copy(ctx.rig.camera.quaternion);
      }
    }
    return true;
  };

  const syncShape = (v: Seen, shape: ShapeSpec) => {
    const key = JSON.stringify(shape);
    let d = drawn.get(v.id);
    const pose: Pose = { p: [v.p[0], v.p[1], v.p[2]], ry: v.ry, s: v.s };
    const ghost = v.view === 'gm' && v.hidden;
    const shown = v.wreck === null;
    if (d && d.key !== key) {
      forget(v.id);
      d = undefined;
    }
    if (!d) {
      built++;
      const meshes = buildShape(shape, { weak: ctx.device.weak });
      d = {
        id: v.id, view: v, shape, key, meshes, level: levelFor(pose.p[1]), walk: v.walk, ghost, pose,
        glide: null, aloneLook: '', alone: null, model: null, shown, mech: mechanismOf(v), glow: null, out: null,
      };
      drawn.set(v.id, d);
      if (shape.kind === 'model') d.model = loadModel(d, shape);
    } else {
      const was = d.shown && (d.alone !== null || batches.has(d.id));
      // a timed move plays itself on the server clock; any other new pose glides there
      // and replaces a glide in progress, so that every page draws the same pose of the shared clock
      if (moveRuns(v)) d.glide = null;
      else if (!samePose(d.pose, pose) && was && shown && !ctx.device.reducedMotion) d.glide = { from: shownPose(d), t: 0 };
      d.view = v;
      d.pose = pose;
      d.ghost = ghost;
      d.walk = v.walk;
      d.shown = shown;
      d.level = levelFor(pose.p[1]);
      d.mech = mechanismOf(v);
    }
    track(v.id, shown ? v : null);
    place(d);
  };

  // ── marks of destroyed things ─────────────────────────────────────────────
  const dropMark = (id: Id) => {
    const m = marks.get(id);
    if (!m) return;
    m.mesh.removeFromParent();
    m.mesh.geometry.dispose();
    marks.delete(id);
  };
  const syncMark = (id: Id, v: ObjectView | undefined, wanted: boolean) => {
    if (!wanted) return dropMark(id);
    const list = footprintOf(id, v, ctx.pieces);
    if (!list.length) return dropMark(id);
    const y = Math.min(...list.map((b) => b.y0)) + MARK_LIFT;
    const key = JSON.stringify(list);
    const was = marks.get(id);
    if (was && was.key === key) return;
    dropMark(id);
    const mesh = new THREE.Mesh(flatGeometry(outlinesOf(list), y, origin), markMaterial);
    mesh.name = `object-mark-${id}`;
    mesh.renderOrder = 1;
    mesh.userData.markY = y;
    mesh.visible = ctx.shownAt(y);
    root.add(mesh);
    marks.set(id, { key, mesh });
  };

  // ── scene pieces ───────────────────────────────────────────────
  const pieceState = (key: Id): PieceState => {
    let st = pieceStates.get(key);
    if (!st) {
      st = { key, look: '', lifted: null, base: null, ghost: false, originals: new Map(), clones: [] };
      pieceStates.set(key, st);
    }
    return st;
  };
  const settlePiece = (st: PieceState) => {
    unstyle(st);
    if (ctx.pieces.state(st.key) !== 'merged') ctx.pieces.settle(st.key);
    st.lifted = null;
    st.base = null;
    st.look = '';
    st.ghost = false;
  };
  const hidePiece = (st: PieceState) => {
    unstyle(st);
    if (ctx.pieces.state(st.key) !== 'hidden') ctx.pieces.hide(st.key);
    st.lifted = null;
    st.base = null;
    st.look = '';
    st.ghost = false;
  };
  const liftPiece = (st: PieceState, ghost: boolean, wear: 0 | 1 | 2, pose: Pose | null, mech: MechOffset | null = null) => {
    const noShadow = ctx.device.weak && !ctx.state.quality;
    const look = `${ghost}|${wear}|${noShadow}`;
    const lifted = st.lifted && ctx.pieces.state(st.key) === 'lifted' ? st.lifted : ctx.pieces.lift(st.key);
    if (!lifted) return;
    const fresh = st.lifted !== lifted;
    if (fresh) {
      unstyle(st);
      st.base = lifted.group.position.clone();
    }
    st.lifted = lifted;
    st.ghost = ghost;
    const base = st.base ?? lifted.group.position;
    // the group's frame is the piece's own, from its pivot: the displacement of the record, then the mechanism inside it
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(base.x + (pose?.p[0] ?? 0), base.y + (pose?.p[1] ?? 0), base.z + (pose?.p[2] ?? 0)),
      new THREE.Quaternion().setFromAxisAngle(UP, pose?.ry ?? 0),
      new THREE.Vector3().setScalar(pose?.s ?? 1),
    );
    if (mech) m.multiply(mechMatrix(mech));
    m.decompose(lifted.group.position, lifted.group.quaternion, lifted.group.scale);
    if (!fresh && st.look === look) return;
    st.look = look;
    restyle(st, [lifted.group, lifted.upper], ghost, wear, noShadow);
  };
  const forgetPiece = (key: Id) => {
    const st = pieceStates.get(key);
    animating.delete(key);
    if (!st) return;
    settlePiece(st);
    pieceStates.delete(key);
  };

  const syncPiece = (v: ObjectView) => {
    // out of the moving set first: every early return below (orphan, absent, gone, destroyed) leaves it out, and only
    // `track` at the end puts back a piece whose move or swing still runs
    animating.delete(v.id);
    const st = pieceState(v.id);
    const piece = ctx.pieces.get(v.id);
    if (!piece || !ctx.pieces.fits(v.id, v.body)) {
      // an orphan: whatever this page did to the piece is undone, and nothing more is done
      settlePiece(st);
      syncMark(v.id, v, false);
      return;
    }
    const surface = piece.kind === 'wall' || piece.kind === 'floor';
    if (!isSeen(v)) {
      hidePiece(st);
      syncMark(v.id, v, false);
      return;
    }
    const ghost = v.view === 'gm' && v.hidden;
    const gone = v.view === 'gm' && v.gone;
    if (gone || v.wreck !== null) {
      hidePiece(st);
      syncMark(v.id, v, !gone && v.wreck !== null && v.wreck.pieces.length === 0);
      return;
    }
    syncMark(v.id, v, false);
    track(v.id, surface ? null : v);
    const at = movedPose(v);
    const moved = !surface && (at.p[0] !== 0 || at.p[1] !== 0 || at.p[2] !== 0 || at.ry !== 0 || at.s !== 1 || moveRuns(v));
    const mech = surface ? null : mechanismOf(v);
    const off = mech ? offsetNow(mech) : null;
    const away = off !== null && (!isIdentity(off) || runs(mech));
    if (ghost || v.wear > 0 || moved || away) liftPiece(st, ghost, v.wear, moved ? at : null, away ? off : null);
    else settlePiece(st);
  };

  // ── selection, outline ──────────────────────────────────────────────
  const emit = () => {
    for (const fn of [...listeners]) fn(selected);
  };
  const selectable = (id: Id): boolean => {
    const v = store.object(id);
    if (v === undefined) return ctx.pieces.get(id) !== undefined;
    return isSeen(v);
  };

  const boxOf = (id: Id): THREE.Box3 | null => {
    const d = drawn.get(id);
    if (d) {
      const box = new THREE.Box3();
      const m = worldMatrix(shownPose(d)).multiply(mechNow(d));
      for (const mesh of d.meshes) {
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) box.union(mesh.geometry.boundingBox.clone().applyMatrix4(m));
      }
      return box.isEmpty() ? null : box;
    }
    const v = store.object(id);
    const st = pieceStates.get(id);
    if (st?.lifted) {
      st.lifted.group.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(st.lifted.group);
      if (st.lifted.upper) box.union(new THREE.Box3().setFromObject(st.lifted.upper));
      if (!box.isEmpty()) return box;
    }
    const piece = ctx.pieces.get(id);
    if (piece && (!v || v.body.kind === 'piece')) return piece.box.clone();
    if (isSeen(v) && v.body.kind === 'zone') {
      const list = footprintOf(id, v, ctx.pieces);
      if (!list.length) return null;
      const box = new THREE.Box3();
      for (const ring of outlinesOf(list)) for (const [x, z] of ring) box.expandByPoint(new THREE.Vector3(x, list[0].y0, z));
      box.expandByPoint(new THREE.Vector3(box.min.x, Math.max(...list.map((b) => b.y1)), box.min.z));
      return box;
    }
    return null;
  };

  const flameOf = (id: Id): { at: Vec3; floor: number } | null => {
    const d = drawn.get(id);
    if (!d || !d.shown || d.view.wreck !== null) return null;
    const pose = shownPose(d);
    if (!d.walk && !ctx.shownAt(pose.p[1])) return null;
    const box = new THREE.Box3();
    const shining = d.meshes.filter((m) => m.mat === 'glow');
    for (const { geometry } of shining.length > 0 ? shining : d.meshes) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (geometry.boundingBox) box.union(geometry.boundingBox);
    }
    if (box.isEmpty()) return null;
    const at = box.getCenter(new THREE.Vector3());
    if (shining.length === 0) at.y = box.max.y;
    at.applyMatrix4(worldMatrix(pose).multiply(mechNow(d)));
    // what a figurine carries lights the floor the figurine stands on
    const root = chainOf(carry.read, d.view.carrier).at(-1);
    const bearer = root?.kind === 'token' ? store.token(root.id) : undefined;
    return { at: [at.x, at.y, at.z], floor: bearer?.p[1] ?? pose.p[1] };
  };

  const refreshOutline = () => {
    if (!gm) return;
    const box = selected !== null ? boxOf(selected) : null;
    if (!box) {
      if (outline) {
        outline.removeFromParent();
        outline.geometry.dispose();
        (outline.material as THREE.Material).dispose();
        outline = null;
      }
      return;
    }
    if (!outline) {
      outline = new THREE.Box3Helper(box.clone(), OUTLINE_COLOR);
      outline.name = 'objects-outline';
      ctx.scene.add(outline);
    } else {
      outline.box.copy(box);
    }
  };

  const select = (id: Id | null) => {
    if (id !== null && !selectable(id)) return;
    if (id !== null && store.selection() !== null) store.select(null);
    if (id === selected) return;
    selected = id;
    refreshOutline();
    ctx.markDirty();
    emit();
  };

  // ── syncing the store ─────────────────────────────────────────────────────
  const sync = () => {
    if (!live) return;
    refreshRiders();
    const seen = new Set<Id>();
    for (const v of store.objects()) {
      seen.add(v.id);
      if (v.body.kind === 'shape') {
        if (isSeen(v)) {
          syncShape(v, v.body.shape);
          const d = drawn.get(v.id);
          syncMark(v.id, v, v.wreck !== null && v.wreck.pieces.length === 0 && d !== undefined);
        }
      } else if (v.body.kind === 'piece') {
        if (drawn.has(v.id)) forget(v.id);
        syncPiece(v);
      } else {
        if (drawn.has(v.id)) forget(v.id);
        dropMark(v.id);
      }
    }
    for (const id of [...drawn.keys()]) if (!seen.has(id)) dismiss(id);
    for (const id of [...pieceStates.keys()]) {
      if (seen.has(id)) continue;
      forgetPiece(id);
    }
    for (const id of [...marks.keys()]) if (!seen.has(id)) dropMark(id);
    pictures.keep(new Set([...drawn.values()].map((d) => pictureOf(d.view)).filter((id) => id !== null)));
    recount();
    for (const d of drawn.values()) if (d.model) place(d);
    if (selected !== null && !selectable(selected)) {
      selected = null;
      emit();
    }
    refreshOutline();
    // objects that can be stood on are floor for the camera too
    ctx.rig.refloor(REFLOOR_NEAR);
    ctx.markDirty();
  };

  function refreshModels(): void {
    recount();
    for (const d of drawn.values()) if (d.model) place(d);
    ctx.markDirty();
  }

  const refreshVisibility = () => {
    // a floor of a raised map heard of after what stands on it
    for (const d of drawn.values()) {
      const level = levelFor(d.pose.p[1]);
      if (level === d.level) continue;
      d.level = level;
      place(d);
    }
    for (const [level, g] of loose) g.visible = shownLevel(level);
    for (const d of drawn.values()) if (d.alone) d.alone.visible = d.walk || ctx.shownAt(shownPose(d).p[1]);
    for (const m of marks.values()) m.mesh.visible = ctx.shownAt(m.mesh.userData.markY as number);
    parts.wreck?.refreshVisibility();
    ctx.markDirty();
  };

  // ── picking ───────────────────────────────────────────────────────────────
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pick = (clientX: number, clientY: number): ObjectHit | null => {
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, ctx.rig.camera);
    raycaster.camera = ctx.rig.camera;
    const targets: THREE.Object3D[] = [...batches.meshes()];
    for (const d of drawn.values()) if (d.alone) targets.push(d.alone);
    // only what this ray asks: the objects moved since the last frame, not the whole scene on every pointer move
    for (const t of targets) t.updateWorldMatrix(true, true);
    const face = ctx.pickFace(clientX, clientY);
    const exact = pickAt({
      raycaster,
      targets,
      batches,
      face,
      pieces: ctx.pieces,
      debris: (ray) => parts.wreck?.pick(ray) ?? null,
    });
    const exactView = exact === null ? undefined : store.object(exact.id);
    if (exactView !== undefined && exactView.view !== 'absent' && handPicked(exactView)) return exact;
    // Small shared props remain easy to select in a holder's hand: the visible ball gets at least a 12 px radius.
    // This only widens interaction, never its support or collision geometry, and never reaches through a nearer wall.
    let near: ObjectHit | null = null;
    let distance = Infinity;
    for (const v of store.objects()) {
      if (!isSeen(v) || !handPicked(v) || v.wreck !== null) continue;
      const box = boxOf(v.id);
      if (box === null || box.isEmpty()) continue;
      const center = box.getCenter(new THREE.Vector3());
      if (!ctx.shownAt(center.y)) continue;
      const radius = Math.max(0.2, box.getSize(new THREE.Vector3()).length() / 2);
      const projected = center.clone().project(ctx.rig.camera);
      if (projected.z < -1 || projected.z > 1) continue;
      const edge = center.clone().add(new THREE.Vector3(radius, 0, 0)).project(ctx.rig.camera);
      const pixels = Math.max(12, Math.abs(edge.x - projected.x) * rect.width / 2);
      if (Math.hypot(clientX - (rect.left + (projected.x + 1) * rect.width / 2), clientY - (rect.top + (1 - projected.y) * rect.height / 2)) > pixels) continue;
      const d = center.distanceTo(raycaster.ray.origin);
      if (face && face.point.distanceTo(raycaster.ray.origin) < d - radius) continue;
      if (exact && exact.point.distanceTo(raycaster.ray.origin) < d - radius) continue;
      if (d >= distance) continue;
      distance = d;
      near = { id: v.id, point: center, normal: raycaster.ray.direction.clone().negate() };
    }
    return near ?? exact;
  };
  const tipOf = (id: Id): string => {
    const v = store.object(id);
    if (v === undefined) return ctx.pieces.get(id)?.def?.name ?? '';
    if (!isSeen(v)) return '';
    const d = drawn.get(id);
    return hoverTip({
      name: v.name,
      wear: v.wear,
      destroyed: v.wreck !== null,
      hidden: v.view === 'gm' && v.hidden,
      model: d ? modelState(d) : null,
    });
  };
  const input: InputHandler = {
    click(p) {
      const hit = pick(p.x, p.y);
      if (hit) {
        select(hit.id);
        return true;
      }
      if (selected !== null) select(null);
      return false;
    },
    hover(p) {
      const hit = pick(p.x, p.y);
      if (!hit) return null;
      const own = tipOf(hit.id);
      const more = tipExtra?.(hit.id) ?? '';
      const tip = own && more ? `${own}\n${more}` : own || more;
      return tip ? { tip, cursor: 'pointer' } : { cursor: 'pointer' };
    },
  };

  // ── what a figurine stands behind and on ──
  // a thing one walks on is in the group of its level, which the page looks through already
  const unscreen = ctx.addScreens?.(() => [
    ...batches.meshes().filter((m) => m.userData.walk !== true),
    // what a figurine holds does not cover it
    ...[...drawn.values()].flatMap((d) => (d.alone && !d.walk && d.view.carrier === undefined ? [d.alone] : [])),
  ]);
  ctx.setWalk?.((key) => {
    const v = store.object(key);
    return v && isSeen(v) && v.body.kind === 'piece' && ctx.pieces.fits(key, v.body) ? v.walk : null;
  });

  // ── the physics, the ghost ────────────────────────────────
  const staticNear = (box: THREE.Box3, q: { hidden: boolean; without?: readonly Id[] }): Float32Array => {
    const without = new Set(q.without ?? []);
    const out: number[] = [];
    const skip = new Set<THREE.Object3D>([root, ...walkers.values()]);
    for (const st of pieceStates.values()) {
      const away = without.has(st.key) || (!q.hidden && st.ghost);
      if (!away || !st.lifted) continue;
      skip.add(st.lifted.group);
      if (st.lifted.upper) skip.add(st.lifted.upper);
    }
    const named = new Set([...without].flatMap((k) => [`piece-${k}`, `piece-${k}-upper`, `surface-${k}`]));
    const partsOf = new Map<THREE.Object3D, Array<{ start: number; count: number; tag: string | null }>>();
    for (const b of ctx.built.batches) {
      for (const p of b.parts) {
        let list = partsOf.get(p.mesh);
        if (!list) partsOf.set(p.mesh, (list = []));
        list.push(p);
      }
    }
    for (const list of partsOf.values()) list.sort((a, b) => a.start - b.start);
    const leftOut = (mesh: THREE.Object3D, vertex: number, face: number): boolean => {
      if (without.size === 0) return false;
      const list = partsOf.get(mesh);
      if (!list) return false;
      let lo = 0;
      let hi = list.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const p = list[mid];
        if (vertex < p.start) hi = mid - 1;
        else if (vertex >= p.start + p.count) lo = mid + 1;
        else {
          if (p.tag !== null) return without.has(p.tag.replace(/#f\d+$/, ''));
          const claimed = ctx.pieces.pieceAt(mesh, face);
          return claimed !== null && without.has(claimed);
        }
      }
      return false;
    };
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const tri = new THREE.Box3();
    const push = () => {
      if (a.equals(b) && b.equals(c)) return;
      tri.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
      if (!tri.intersectsBox(box)) return;
      out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    };
    const walk = (obj: THREE.Object3D) => {
      if (skip.has(obj) || named.has(obj.name)) return;
      if (obj instanceof THREE.Mesh && !ctx.built.skip.includes(obj)) {
        const mat = obj.material as THREE.Material | THREE.Material[];
        const visible = Array.isArray(mat) ? mat.some((m) => m.visible) : mat.visible;
        const pos = obj.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
        if (visible && pos) {
          obj.updateWorldMatrix(true, false);
          const index = obj.geometry.index;
          const n = index ? index.count : pos.count;
          for (let i = 0; i + 2 < n; i += 3) {
            const ia = index ? index.getX(i) : i;
            const ib = index ? index.getX(i + 1) : i + 1;
            const ic = index ? index.getX(i + 2) : i + 2;
            if (leftOut(obj, ia, i / 3)) continue;
            a.fromBufferAttribute(pos, ia).applyMatrix4(obj.matrixWorld);
            b.fromBufferAttribute(pos, ib).applyMatrix4(obj.matrixWorld);
            c.fromBufferAttribute(pos, ic).applyMatrix4(obj.matrixWorld);
            push();
          }
        }
      }
      for (const child of obj.children) walk(child);
    };
    for (const l of levels) walk(l.group);
    walk(ctx.built.scenery);
    for (const d of drawn.values()) {
      // a hidden object still counts with `hidden`
      if (d.view.wreck !== null || without.has(d.id) || (d.ghost && !q.hidden)) continue;
      if (!d.view.solid && !d.view.walk) continue;
      const m = worldMatrix(d.pose).multiply(mechNow(d));
      for (const mesh of d.meshes) {
        const pos = mesh.geometry.getAttribute('position');
        for (let i = 0; i + 2 < pos.count; i += 3) {
          a.fromBufferAttribute(pos, i).applyMatrix4(m);
          b.fromBufferAttribute(pos, i + 1).applyMatrix4(m);
          c.fromBufferAttribute(pos, i + 2).applyMatrix4(m);
          push();
        }
      }
    }
    return new Float32Array(out);
  };

  const ghostOf = (body: Extract<ObjectBody, { kind: 'shape' | 'zone' }>): { object: THREE.Object3D; dispose(): void } => {
    const group = new THREE.Group();
    group.name = 'object-ghost';
    const geometries: THREE.BufferGeometry[] = [];
    const material = new THREE.MeshBasicMaterial({ vertexColors: body.kind === 'shape', transparent: true, opacity: GHOST_OPACITY, depthWrite: false });
    if (body.kind === 'shape') {
      for (const m of buildShape(body.shape, { weak: ctx.device.weak })) {
        geometries.push(m.geometry);
        group.add(new THREE.Mesh(m.geometry, material));
      }
    } else {
      material.color.set(body.color);
      material.side = THREE.DoubleSide;
      const ring = areaOutline(body.area);
      const flat = new THREE.ShapeGeometry(new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z))));
      flat.rotateX(-Math.PI / 2);
      flat.translate(0, MARK_LIFT, 0);
      geometries.push(flat);
      group.add(new THREE.Mesh(flat, material));
    }
    return {
      object: group,
      dispose() {
        group.removeFromParent();
        for (const g of geometries) g.dispose();
        material.dispose();
      },
    };
  };

  // ── the layer ─────────────────────────────────────────────────────────────
  const core: ObjectLayerCore = {
    selected: () => selected,
    select,
    onSelect(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    pick,
    boxOf,
    footprint: (id) => footprintOf(id, store.object(id), ctx.pieces),
    ghost: ghostOf,
    staticNear,
    looseNear: (box, q) => parts.wreck?.near(box, q) ?? [],
    focus(id) {
      const box = boxOf(id);
      if (!box) return;
      const at = new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
      ctx.showLevelAt(at.y);
      // a player's camera stays where the game master locked it
      lookAtPoint(ctx, at, gm);
    },
    setExtra(fn) {
      extra = fn;
      parts.card?.refresh();
    },
    setTipExtra(fn) {
      tipExtra = fn;
    },
    dispose() {
      if (!live) return;
      live = false;
      unscreen?.();
      ctx.setWalk?.(null);
      for (const id of [...drawn.keys()]) forget(id);
      for (const v of vanishing.splice(0)) dropVanishing(v);
      for (const key of [...pieceStates.keys()]) forgetPiece(key);
      for (const id of [...marks.keys()]) dropMark(id);
      selected = null;
      refreshOutline();
      batches.dispose();
      pictures.dispose();
      mats.dispose();
      markMaterial.map?.dispose();
      markMaterial.dispose();
      for (const g of walkers.values()) g.removeFromParent();
      root.removeFromParent();
      listeners.clear();
      ctx.markDirty();
    },
    sync,
    tick(dt) {
      let moved = false;
      for (const d of drawn.values()) {
        if (!d.glide) continue;
        d.glide.t += dt;
        moved = true;
        if (d.glide.t >= GLIDE_S) d.glide = null;
        place(d);
      }
      // a ready animation follows the server clock; its last frame puts the object back into its batch or merged mesh
      for (const id of [...animating]) {
        moved = true;
        const d = drawn.get(id);
        if (d) {
          track(id, d.shown ? d.view : null);
          place(d);
          continue;
        }
        const v = store.object(id);
        if (v !== undefined && pieceStates.has(id)) syncPiece(v);
        else animating.delete(id);
      }
      if (rideTokens()) moved = true;
      // a thing in a standee's hand turns with the picture: placed again only when the camera turned
      if (carry.turned()) {
        for (const d of drawn.values()) {
          if (d.view.carrier === undefined || animating.has(d.id) || carry.cardPose(d.view, clockNow()) === null) continue;
          place(d);
          moved = true;
        }
      }
      if (vanishTick()) moved = true;
      if (moved) {
        refreshOutline();
        ctx.rig.refloor(REFLOOR_NEAR);
      }
      return batches.flush() || moved;
    },
    input,
    escape() {
      if (selected === null) return false;
      select(null);
      return true;
    },
    refreshVisibility,
    refreshQuality() {
      for (const v of store.objects()) if (pieceStates.has(v.id)) syncPiece(v);
      ctx.markDirty();
    },
    tokensMoved(ids) {
      refreshRiders();
      let carried = false;
      for (const v of store.objects()) {
        if (v.view === 'absent' || v.carrier === undefined) continue;
        if (ids !== undefined && !ids.some((id) => carriedBy(carry.read, v.carrier, id))) continue;
        const d = drawn.get(v.id);
        if (d) {
          track(v.id, d.shown ? d.view : null);
          place(d);
          carried = true;
        } else if (pieceStates.has(v.id)) syncPiece(v);
      }
      // the figurine itself is marked by its own layer; a carried thing casts into the moving map alone
      if (carried) ctx.markShadows();
    },
    tokenSelected() {
      if (store.selection() !== null && selected !== null) {
        selected = null;
        refreshOutline();
        emit();
      }
    },
    extra: () => extra,
    poseOf(id) {
      const d = drawn.get(id);
      if (!d || !d.shown) return null;
      const at = shownPose(d);
      return { p: at.p, ry: at.ry };
    },
    flameOf,
    parts,
    stats() {
      const s = batches.stats();
      return { calls: ctx.renderer?.info?.render?.calls ?? 0, batches: s.batches, vertices: s.vertices, rebuilds: s.rebuilds, built, moving: animating.size + riding.size };
    },
  };
  cores.set(core, core);
  return core;
}
