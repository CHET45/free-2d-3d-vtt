// The object layer of one page, put together: what the store holds becomes things drawn in batches or alone (bodies.ts),
// lifted or hidden pieces of the scene (props.ts) and marks of destroyed things (wreck-marks.ts); and the layer answers
// picks, boxes, footprints and the triangles the physics of a break reads. Public code: the game master's parts reach it
// only through setExtra.

import type { nothing, TemplateResult } from 'lit-html';
import * as THREE from 'three';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { chainOf } from '../../../shared/objects/carry.ts';
import type { ObjectView } from '../../../shared/view.ts';
import type { InputHandler, Pointer } from '../../input-core.ts';
import { lookAtPoint } from '../../net/marks.ts';
import { REFLOOR_NEAR } from '../../world/camera-limits.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { createBatches, createObjectMaterials } from './batch.ts';
import { createBodies } from './bodies.ts';
import { carriedBy } from './carrying.ts';
import { footprintOf } from './footprints.ts';
import { ghostOf } from './ghost.ts';
import { outlinesOf } from './ground.ts';
import { createGroups } from './groups.ts';
import { createMoves } from './moves.ts';
import { hoverTip } from './pick.ts';
import { createPicker } from './picker.ts';
import { isSeen } from './pose.ts';
import { createProps } from './props.ts';
import { createRiders } from './riders.ts';
import { createSelection } from './selection.ts';
import { staticNear } from './static-near.ts';
import type { ObjectHit, ObjectsLayer, ObjectsOptions } from './types.ts';
import { createMarks } from './wreck-marks.ts';
import type { WreckLayer } from './wreck.ts';

export { GLIDE_S } from './bodies.ts';

type Extra = ((id: Id) => TemplateResult | typeof nothing) | null;

export interface LayerParts {
  wreck: WreckLayer | null;
  card: { refresh(): void } | null;
}

/** The layer and what the entry point drives it with. */
export interface ObjectLayerCore extends ObjectsLayer {
  /**
   * Applies what the store holds now; with `ids`, of these things alone and of what rides on them. What it draws anew asks
   * for the frame itself, and for the shadows of the table only when it casts one: a new name draws nothing.
   */
  sync(ids?: readonly Id[]): void;
  /** Glides and the batches that changed; true while anything of the layer moved or was rebuilt. */
  tick(dt: number): boolean;
  readonly input: InputHandler;
  /** `pick` for one event of the pointer: every handler of the page that asks of the same event gets the one answer. */
  pickOf(p: Pointer): ObjectHit | null;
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

export function createObjectLayer(table: Table, o: ObjectsOptions = {}): ObjectLayerCore {
  const { ctx, store } = table;
  const groups = createGroups(ctx);
  const mats = createObjectMaterials(o);
  const batches = createBatches({ container: groups.of, material: (kind) => mats.material(kind) });
  const marks = createMarks(ctx, groups.root, o.pattern?.('cracks') ?? null);
  const moves = createMoves(table);
  const riders = createRiders(table, moves);
  const bodies = createBodies({ table, groups, moves, batches, mats });
  const props = createProps(ctx, moves, marks);
  const parts: LayerParts = { wreck: null, card: null };
  let extra: Extra = null;
  /** The game master's lines under an object's hover tip (its hint), as setTipExtra last set it; null on a player's page. */
  let tipExtra: ((id: Id) => string) | null = null;
  let live = true;

  const boxOf = (id: Id): THREE.Box3 | null => {
    if (bodies.has(id)) return bodies.boxOf(id);
    const v = store.object(id);
    const lifted = props.liftedBox(id);
    if (lifted) return lifted;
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
  const selectable = (id: Id): boolean => {
    const v = store.object(id);
    if (v === undefined) return ctx.pieces.get(id) !== undefined;
    return isSeen(v);
  };
  const selection = createSelection(table, { can: selectable, boxOf });

  // ── syncing the store ─────────────────────────────────────────────────────
  const syncOne = (v: ObjectView) => {
    if (v.body.kind === 'shape') {
      if (isSeen(v)) {
        bodies.sync(v, v.body.shape);
        marks.sync(v.id, v, v.wreck !== null && v.wreck.pieces.length === 0);
      }
    } else if (v.body.kind === 'piece') {
      bodies.forget(v.id);
      props.sync(v);
    } else {
      bodies.forget(v.id);
      marks.drop(v.id);
    }
  };
  /** These things, and whatever has one of them among its carriers: it stands where they do. */
  const withRiders = (ids: readonly Id[]): Set<Id> => {
    const all = new Set(ids);
    for (const v of store.objects()) {
      if (v.view === 'absent' || v.carrier === undefined || all.has(v.id)) continue;
      if (chainOf(moves.carry.read, v.carrier).some((c) => c.kind === 'object' && ids.includes(c.id))) all.add(v.id);
    }
    return all;
  };
  const sync = (ids?: readonly Id[]) => {
    if (!live) return;
    riders.refresh();
    if (ids === undefined) {
      const seen = new Set<Id>();
      for (const v of store.objects()) {
        seen.add(v.id);
        syncOne(v);
      }
      bodies.dismissOthers(seen);
      props.keep(seen);
      marks.keep(seen);
    } else {
      for (const id of withRiders(ids)) {
        const v = store.object(id);
        if (v !== undefined) syncOne(v);
        else {
          bodies.dismiss(id);
          props.forget(id);
          marks.drop(id);
        }
      }
    }
    bodies.settle();
    const chosen = selection.now();
    if (chosen !== null) {
      if (!selectable(chosen)) selection.leave();
      selection.outline();
      ctx.redraw();
    }
    // objects that can be stood on are floor for the camera too
    ctx.rig.refloor(REFLOOR_NEAR);
  };

  // ── picking ───────────────────────────────────────────────────────────────
  const pick = createPicker({ table, batches, bodies, boxOf, debris: (ray) => parts.wreck?.pick(ray) ?? null });
  const tipOf = (id: Id): string => {
    const v = store.object(id);
    if (v === undefined) return ctx.pieces.get(id)?.def?.name ?? '';
    if (!isSeen(v)) return '';
    return hoverTip({
      name: v.name,
      wear: v.wear,
      destroyed: v.wreck !== null,
      hidden: v.view === 'gm' && v.hidden,
      model: bodies.trouble(id),
    });
  };
  let asked: { p: Pointer; hit: ObjectHit | null } | null = null;
  const pickOf = (p: Pointer): ObjectHit | null => {
    if (asked?.p !== p) asked = { p, hit: pick(p.x, p.y) };
    return asked.hit;
  };
  const input: InputHandler = {
    click(p) {
      const hit = pickOf(p);
      if (hit) {
        selection.set(hit.id);
        return true;
      }
      if (selection.now() !== null) selection.set(null);
      return false;
    },
    hover(p) {
      const hit = pickOf(p);
      if (!hit) return null;
      const own = tipOf(hit.id);
      const more = tipExtra?.(hit.id) ?? '';
      const tip = own && more ? `${own}\n${more}` : own || more;
      return tip ? { tip, cursor: 'pointer' } : { cursor: 'pointer' };
    },
  };

  // ── what a figurine stands behind and on ──
  // a thing one walks on is in the group of its level, which the page looks through already
  const unscreen = ctx.addScreens?.(() => [...batches.meshes().filter((m) => m.userData.walk !== true), ...bodies.screens()]);
  ctx.setWalk?.((key) => {
    const v = store.object(key);
    return v && isSeen(v) && v.body.kind === 'piece' && ctx.pieces.fits(key, v.body) ? v.walk : null;
  });

  // ── the layer ─────────────────────────────────────────────────────────────
  const core: ObjectLayerCore = {
    selected: selection.now,
    select: selection.set,
    onSelect: selection.onChange,
    pick,
    pickOf,
    boxOf,
    footprint: (id) => footprintOf(id, store.object(id), ctx.pieces),
    ghost: (body) => ghostOf(body, ctx.device.weak),
    staticNear: (box, q) => staticNear({ ctx, groups, props, bodies }, box, q),
    looseNear: (box, q) => parts.wreck?.near(box, q) ?? [],
    focus(id) {
      const box = boxOf(id);
      if (!box) return;
      const at = new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
      ctx.showLevelAt(at.y);
      // a player's camera stays where the game master locked it
      lookAtPoint(ctx, at, table.role === 'gm');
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
      bodies.clear();
      props.clear();
      selection.dispose();
      batches.dispose();
      bodies.dispose();
      mats.dispose();
      marks.dispose();
      groups.dispose();
      ctx.markDirty();
    },
    sync,
    tick(dt) {
      let moved = bodies.glide(dt);
      // a ready animation follows the server clock; its last frame puts the object back into its batch or merged mesh
      for (const id of moves.running()) {
        moved = true;
        if (bodies.follow(id)) continue;
        const v = store.object(id);
        if (v !== undefined && props.has(id)) props.sync(v);
        else moves.drop(id);
      }
      if (riders.tick()) moved = true;
      // a thing in a standee's hand turns with the picture: placed again only when the camera turned
      if (moves.carry.turned() && bodies.turnHeld()) moved = true;
      if (bodies.withHolders()) moved = true;
      if (bodies.vanish()) moved = true;
      if (moved) {
        selection.outline();
        ctx.rig.refloor(REFLOOR_NEAR);
      }
      return batches.flush() || moved;
    },
    input,
    escape() {
      if (selection.now() === null) return false;
      selection.set(null);
      return true;
    },
    refreshVisibility() {
      bodies.relevel();
      groups.refresh();
      bodies.refreshVisibility();
      marks.refresh();
      parts.wreck?.refreshVisibility();
      ctx.markDirty();
    },
    refreshQuality() {
      for (const v of store.objects()) if (props.has(v.id)) props.sync(v);
      ctx.markDirty();
    },
    tokensMoved(ids) {
      riders.refresh();
      let carried = false;
      for (const v of store.objects()) {
        if (v.view === 'absent' || v.carrier === undefined) continue;
        if (ids !== undefined && !ids.some((id) => carriedBy(moves.carry.read, v.carrier, id))) continue;
        if (bodies.follow(v.id)) carried = true;
        else if (props.has(v.id)) props.sync(v);
      }
      // the figurine itself is marked by its own layer; a carried thing casts into the moving map alone
      if (carried) ctx.markShadows();
    },
    tokenSelected() {
      if (store.selection() !== null) selection.leave();
    },
    extra: () => extra,
    poseOf: bodies.poseOf,
    flameOf: bodies.flameOf,
    parts,
    stats() {
      const s = batches.stats();
      return { calls: ctx.renderer?.info?.render?.calls ?? 0, batches: s.batches, vertices: s.vertices, rebuilds: s.rebuilds, built: bodies.built(), moving: moves.count() + riders.count() };
    },
  };
  cores.set(core, core);
  return core;
}
