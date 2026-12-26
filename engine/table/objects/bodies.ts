// The things with a shape of their own as this page draws them: parts of a batch while they stand still, a group of
// their own while they move, wear a model or a picture, or grow. What the store says of one goes in by `sync`.

import * as THREE from 'three';
import { assetUrl } from '../../../shared/ids.ts';
import type { Id, ShapeSpec, Vec3 } from '../../../shared/model.ts';
import { chainOf } from '../../../shared/objects/carry.ts';
import type { FigurineVisual } from '../figure/types.ts';
import type { Table3D as Table } from '../stage3d.ts';
import type { Batches, BatchKind, ObjectMaterials } from './batch.ts';
import type { Groups } from './groups.ts';
import { createModels, type ModelSlot } from './models.ts';
import type { Moves } from './moves.ts';
import { createPictures, pictureSpot, type PictureSpot } from './pictures.ts';
import { lerpPose, mechanismOf, mechMatrix, poseMatrix, samePose, type Mechanism, type Pose, type Seen } from './pose.ts';
import { restyle } from './restyle.ts';
import { buildShape, disposeShape } from './shapes.ts';
import { appearT, GLOW_COLOR, glowColorOf, glowOf, growth, leavesAs, STASH_GLOW_COLOR } from './traits/jjk/appear.ts';
import type { ShapeMesh } from './types.ts';
import { createVanishings, dropGlow, glowOver, portalFor, type Glow, type Vanishing } from './vanish.ts';

/** Seconds an object takes to glide to a new pose. */
export const GLIDE_S = 0.25;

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
  /** Not drawn now, with the figurine that holds it. */
  away: boolean;
  mech: Mechanism | null;
  /** The glow of cursed energy over a thing «Созидание» makes while it grows (appear.ts); its own material. */
  glow: Glow | null;
  /** What is drawn of it while its light is out (`meshesNow`). */
  out: { look: string; meshes: ShapeMesh[] } | null;
}

const wearOfView = (v: Seen) => (v.wreck !== null ? 0 : v.wear);
/** «Картинка» of a thing with a shape of its own; a model is looked at as it is. */
const pictureOf = (v: Seen): string | null => (v.body.kind === 'shape' && v.body.shape.kind !== 'model' ? v.traits?.picture?.top ?? null : null);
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

export interface BodiesHost { table: Table; groups: Groups; moves: Moves; batches: Batches; mats: ObjectMaterials }

export type Bodies = ReturnType<typeof createBodies>;

export function createBodies({ table, groups, moves, batches, mats }: BodiesHost) {
  const { ctx, store } = table;
  const { origin } = ctx.built;
  const drawn = new Map<Id, Drawn>();
  const models = createModels(ctx);
  const vanishings = createVanishings(models.drop);
  /** Shapes built since the page opened. */
  let built = 0;
  let live = true;
  const pictures = createPictures({
    assetUrl: table.assetUrl ?? assetUrl,
    weak: ctx.device.weak,
    loaded(id) {
      if (!live) return;
      for (const d of drawn.values()) if (pictureOf(d.view) === id) place(d);
      ctx.markShadows();
    },
  });

  /** What the mechanism of a drawn object adds to its pose now; identity without one. */
  const mechNow = (d: Drawn): THREE.Matrix4 => (d.mech ? mechMatrix(moves.offset(d.mech)) : new THREE.Matrix4());
  const shownPose = (d: Drawn): Pose => {
    const at = moves.pose(d.view);
    return d.glide ? lerpPose(d.glide.from, at, d.glide.t / GLIDE_S) : at;
  };
  const aloneSeen = (d: Drawn): boolean => d.walk || ctx.shownAt(shownPose(d).p[1]);
  /** The picture to draw now and where it lies; null for none, or while it loads. */
  const pictureNow = (d: Drawn): { id: string; spot: PictureSpot } | null => {
    const id = pictureOf(d.view);
    const size = id === null ? null : pictures.size(id);
    const spot = size === null ? null : pictureSpot(d.id, d.meshes, d.view.s, size.w, size.h);
    return id === null || spot === null ? null : { id, spot };
  };

  // ── drawing ───────────────────────────────────────────────────────────────
  const unglow = (d: Drawn) => {
    if (!d.glow) return;
    dropGlow(d.glow);
    d.glow = null;
  };
  /** What is drawn apart from the batches changed: a frame, with the shadows of the table drawn anew. The batches tell of themselves (`flush`). */
  const aloneChanged = () => ctx.markShadows();
  const dropAlone = (d: Drawn) => {
    unglow(d);
    if (!d.alone) return;
    aloneChanged();
    d.alone.removeFromParent();
    d.alone = null;
    d.aloneLook = '';
  };
  const at = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3() };
  const placeAlone = (d: Drawn) => {
    const slot = models.ready(d);
    const kind: BatchKind | null = d.ghost ? 'ghost' : null;
    const wear = wearOfView(d.view);
    const pic = slot ? null : pictureNow(d);
    const look = `${slot ? 'model' : 'shape'}|${d.ghost}|${wear}|${d.key}|${d.walk}|${d.level}|${pic?.id ?? ''}|${pic?.spot.flat}|${lampOut(d.view) ?? ''}`;
    if (!d.alone || d.aloneLook !== look) {
      dropAlone(d);
      const g = new THREE.Group();
      g.name = `object-${d.id}`;
      g.userData.objectId = d.id;
      if (slot) {
        const { object } = models.figure(slot, d.shape.kind === 'model' ? d.shape.yaw : 0);
        restyle(slot.style, [object], d.ghost, wear, false);
        const holder = new THREE.Group();
        const height = d.shape.kind === 'model' ? d.shape.height : 1;
        holder.scale.setScalar(height / Math.max(1e-6, slot.template.metrics.height));
        holder.add(object);
        g.add(holder);
      } else {
        if (d.model?.figure) models.undress(d.model);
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
      groups.of(d.level, d.walk).add(g);
      d.alone = g;
      d.aloneLook = look;
      aloneChanged();
    }
    const m = poseMatrix(shownPose(d), origin).multiply(mechNow(d));
    // a thing «Созидание» makes grows from the middle of its base, lit by cursed energy that fades
    const t = moves.grows(d.view) ? appearT(d.view.since, moves.now()) : 1;
    if (t < 1) m.multiply(new THREE.Matrix4().makeScale(growth(t), growth(t), growth(t)));
    m.decompose(at.position, at.quaternion, at.scale);
    const seen = aloneSeen(d);
    const { position, quaternion, scale } = d.alone;
    if (seen !== d.alone.visible || !position.equals(at.position) || !quaternion.equals(at.quaternion) || !scale.equals(at.scale)) {
      position.copy(at.position);
      quaternion.copy(at.quaternion);
      scale.copy(at.scale);
      d.alone.visible = seen;
      aloneChanged();
    }
    const light = t < 1 && !slot ? glowOf(t) : 0;
    if (light > 0) {
      if (!d.glow || d.glow.group.parent !== d.alone) {
        unglow(d);
        // a thing taken out of a stash glows pale as paper; one «Созидание» makes, green
        d.glow = glowOver(d.meshes, glowColorOf(d.view));
        d.alone.add(d.glow.group);
      }
      d.glow.mat.opacity = light;
    } else unglow(d);
  };
  function place(d: Drawn): void {
    d.away = moves.carry.away(d.view);
    if (!d.shown || d.away) {
      batches.remove(d.id);
      dropAlone(d);
      return;
    }
    if (d.model || d.glide || moves.has(d.id) || moves.carry.cardPose(d.view, moves.now()) !== null || pictureNow(d) !== null) {
      batches.remove(d.id);
      placeAlone(d);
      return;
    }
    dropAlone(d);
    batches.set({ id: d.id, level: d.level, walk: d.walk, ghost: d.ghost, wear: wearOfView(d.view), matrix: poseMatrix(d.pose, origin).multiply(mechNow(d)), meshes: meshesNow(d) });
  }
  const placeModels = () => {
    models.recount(drawn.values());
    for (const d of drawn.values()) if (d.model) place(d);
  };

  // ── coming and going ──────────────────────────────────────────────────────
  const forget = (id: Id) => {
    const d = drawn.get(id);
    if (!d) return;
    batches.remove(id);
    dropAlone(d);
    models.drop(d.model);
    disposeShape(d.meshes);
    drawn.delete(id);
    moves.drop(id);
  };
  /** Box as drawn now, world metres. */
  const boxOf = (d: Drawn): THREE.Box3 | null => {
    const box = new THREE.Box3();
    const m = poseMatrix(shownPose(d)).multiply(mechNow(d));
    for (const mesh of d.meshes) {
      mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingBox) box.union(mesh.geometry.boundingBox.clone().applyMatrix4(m));
    }
    return box.isEmpty() ? null : box;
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
    const box = boxOf(d);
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
      poseMatrix(shownPose(d), origin).decompose(own.position, own.quaternion, own.scale);
      glow = glowOver(d.meshes, stashed ? STASH_GLOW_COLOR : GLOW_COLOR);
      own.add(glow.group);
      groups.of(d.level, d.walk).add(own);
      group = own;
    }
    let portal: Vanishing['portal'] = null;
    if (stashed && box) {
      portal = portalFor(id, box);
      groups.of(d.level, d.walk).add(portal.mesh);
    }
    vanishings.add({ group, meshes: d.meshes, glow, slot, portal });
    drawn.delete(id);
    moves.drop(id);
    ctx.markShadows();
  };
  /** Its move or growth is asked again, and it is drawn where it is now. */
  const follow = (d: Drawn) => {
    moves.track(d.id, d.shown ? d.view : null);
    place(d);
  };

  return {
    has: (id: Id): boolean => drawn.has(id),
    /** A thing as the store holds it now. */
    sync(v: Seen, shape: ShapeSpec): void {
      let d = drawn.get(v.id);
      const key = d?.shape === shape ? d.key : JSON.stringify(shape);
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
          id: v.id, view: v, shape, key, meshes, level: groups.levelFor(pose.p[1]), walk: v.walk, ghost, pose,
          glide: null, aloneLook: '', alone: null, model: null, shown, away: false, mech: mechanismOf(v), glow: null, out: null,
        };
        drawn.set(v.id, d);
        if (shape.kind === 'model') {
          d.model = models.load(shape, (slot) => live && drawn.get(v.id)?.model === slot, () => {
            placeModels();
            ctx.markShadows();
          });
        }
      } else {
        const was = d.shown && (d.alone !== null || batches.has(d.id));
        // a timed move plays itself on the server clock; any other new pose glides there
        // and replaces a glide in progress, so that every page draws the same pose of the shared clock
        if (moves.travels(v)) d.glide = null;
        else if (!samePose(d.pose, pose) && was && shown && !ctx.device.reducedMotion) d.glide = { from: shownPose(d), t: 0 };
        d.view = v;
        d.pose = pose;
        d.ghost = ghost;
        d.walk = v.walk;
        d.shown = shown;
        d.level = groups.levelFor(pose.p[1]);
        d.mech = mechanismOf(v);
      }
      follow(d);
    },
    /** It left the table: what «Созидание» made goes in its own way, the rest at once. */
    dismiss,
    /** After every `sync` of one snapshot: those not `seen` leave. */
    dismissOthers(seen: ReadonlySet<Id>): void {
      for (const id of [...drawn.keys()]) if (!seen.has(id)) dismiss(id);
    },
    /** After the changes of one message: the pictures and models of what is there are counted anew. */
    settle(): void {
      pictures.keep(new Set([...drawn.values()].map((d) => pictureOf(d.view)).filter((id) => id !== null)));
      placeModels();
    },
    forget,
    /** Asks a thing's move again and draws it where it is now; false when no thing here has the id. */
    follow(id: Id): boolean {
      const d = drawn.get(id);
      if (d) follow(d);
      return d !== undefined;
    },
    /** The glides of one frame; true while any runs. */
    glide(dt: number): boolean {
      let moved = false;
      for (const d of drawn.values()) {
        if (!d.glide) continue;
        d.glide.t += dt;
        moved = true;
        if (d.glide.t >= GLIDE_S) d.glide = null;
        place(d);
      }
      return moved;
    },
    /** The camera turned: a thing in a standee's hand turns with the picture. True when there is one. */
    turnHeld(): boolean {
      let moved = false;
      for (const d of drawn.values()) {
        if (d.view.carrier === undefined || moves.has(d.id) || moves.carry.cardPose(d.view, moves.now()) === null) continue;
        place(d);
        moved = true;
      }
      return moved;
    },
    /** What the hands of invisible figurines hold goes and comes back with them. True while any is away. */
    withHolders(): boolean {
      let any = false;
      for (const d of drawn.values()) {
        if (d.view.carrier === undefined) continue;
        const away = moves.carry.away(d.view);
        if (away !== d.away) place(d);
        any ||= away;
      }
      return any;
    },
    /** What left the table dissolves; true while anything does. */
    vanish: (): boolean => vanishings.tick(ctx.rig.camera),
    /** A floor of a raised map heard of after what stands on it. */
    relevel(): void {
      for (const d of drawn.values()) {
        const level = groups.levelFor(d.pose.p[1]);
        if (level === d.level) continue;
        d.level = level;
        place(d);
      }
    },
    /** After a level switch. */
    refreshVisibility(): void {
      for (const d of drawn.values()) if (d.alone) d.alone.visible = aloneSeen(d);
    },
    boxOf(id: Id): THREE.Box3 | null {
      const d = drawn.get(id);
      return d ? boxOf(d) : null;
    },
    /** `ObjectLayerCore.poseOf`. */
    poseOf(id: Id): { p: Vec3; ry: number } | null {
      const d = drawn.get(id);
      if (!d || !d.shown) return null;
      const at = shownPose(d);
      return { p: at.p, ry: at.ry };
    },
    /** `ObjectLayerCore.flameOf`. */
    flameOf(id: Id): { at: Vec3; floor: number } | null {
      const d = drawn.get(id);
      if (!d || !d.shown || d.away || d.view.wreck !== null) return null;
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
      at.applyMatrix4(poseMatrix(pose).multiply(mechNow(d)));
      // what a figurine carries lights the floor the figurine stands on
      const root = chainOf(moves.carry.read, d.view.carrier).at(-1);
      const bearer = root?.kind === 'token' ? store.token(root.id) : undefined;
      return { at: [at.x, at.y, at.z], floor: bearer?.p[1] ?? pose.p[1] };
    },
    /** Why a thing's model is not drawn, for its tip. */
    trouble(id: Id): 'failed' | 'over' | null {
      const d = drawn.get(id);
      return d ? models.trouble(d) : null;
    },
    /** What is drawn apart from the batches. */
    alone: (): THREE.Object3D[] => [...drawn.values()].flatMap((d) => (d.alone ? [d.alone] : [])),
    /** The same, as a thing that hides what is behind it: one that is walked on is in the group of its level, what a figurine holds does not cover it. */
    screens: (): THREE.Object3D[] => [...drawn.values()].flatMap((d) => (d.alone && !d.walk && d.view.carrier === undefined ? [d.alone] : [])),
    /** What is solid or stood on and stands whole, where its record has it, world metres. `hidden`: a hidden object counts too. */
    standing(q: { hidden: boolean; without: ReadonlySet<Id> }): Array<{ meshes: readonly ShapeMesh[]; matrix: THREE.Matrix4 }> {
      return [...drawn.values()].flatMap((d) => {
        if (d.view.wreck !== null || q.without.has(d.id) || (d.ghost && !q.hidden)) return [];
        if (!d.view.solid && !d.view.walk) return [];
        return [{ meshes: d.meshes, matrix: poseMatrix(d.pose).multiply(mechNow(d)) }];
      });
    },
    built: (): number => built,
    /** Everything goes, also what still dissolves; nothing loads into the layer any more. */
    clear(): void {
      live = false;
      for (const id of [...drawn.keys()]) forget(id);
      vanishings.clear();
    },
    /** After `clear`, once no material of the batches is drawn. */
    dispose: (): void => pictures.dispose(),
  };
}
