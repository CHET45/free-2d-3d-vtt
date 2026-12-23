// The drag of the selected object on the GM page: a ghost follows on the ground, the object glides there on release.
// A zone has no mesh a ray could hit, so its drag starts on a ground point inside its footprint, or on its chip.

import type * as THREE from 'three';
import type { Id, ObjectBody, Vec3 } from '../../../shared/model.ts';
import { inZone } from '../../../shared/objects/zones.ts';
import type { ObjectGm } from '../../../shared/view.ts';
import { TAP_PX } from '../../input-core.ts';
import type { Gesture } from '../../input-core.ts';
import type { ObjectsLayer } from '../../table/objects/types.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { settleLoose } from './break.ts';
import { refusalText } from './place.ts';

/** Above the selection of objects, under the figurines (100): a figurine that stands in a selected zone is still taken. */
const LAYER_ORDER = 95;
/** As the drag of a figurine: above the sheet (20) and the selection (10), so one Escape puts the object back first. */
const ESCAPE_ORDER = 30;

type Movable = ObjectGm & { body: Extract<ObjectBody, { kind: 'shape' | 'zone' }> };

interface Drag {
  id: Id;
  /** Where the object stood. */
  from: Vec3;
  /** The ground point the drag started from; the object keeps its offset to the pointer. */
  start: Vec3;
  to: Vec3 | null;
  ghost: { object: THREE.Object3D; dispose(): void } | null;
  body: Movable['body'];
  ry: number;
  s: number;
}

const mm = (n: number): number => Math.round(n * 1000) / 1000 + 0;
const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

/**
 * Starts the drag of the selected object: an input layer at order 95 and the chips of zones. A shape is taken by its
 * mesh, a zone by a ground point inside its footprint or by its chip. The drop sends one `patch { p }`; once it is
 * answered ok, the rubble that lay on the object's old box may settle.
 */
export function startMoving(table: Table, layer: ObjectsLayer): { dispose(): void } {
  const { ctx, store } = table;
  let drag: Drag | null = null;

  const movable = (id: Id | null): Movable | null => {
    const o = id === null ? undefined : store.object(id);
    if (!o || o.view !== 'gm' || (o.body.kind !== 'shape' && o.body.kind !== 'zone')) return null;
    return o as Movable;
  };

  const begin = (o: Movable, start: Vec3): Drag => {
    const d: Drag = { id: o.id, from: [...o.p], start, to: null, ghost: null, body: o.body, ry: o.ry, s: o.s };
    drag = d;
    return d;
  };

  const follow = (at: Vec3 | null): void => {
    const d = drag;
    if (!d || !at) return;
    d.to = [mm(d.from[0] + at[0] - d.start[0]), mm(d.from[1] + at[1] - d.start[1]), mm(d.from[2] + at[2] - d.start[2])];
    if (!d.ghost) {
      d.ghost = layer.ghost(d.body);
      d.ghost.object.rotation.y = d.ry;
      d.ghost.object.scale.setScalar(d.s);
      ctx.scene.add(d.ghost.object);
    }
    d.ghost.object.position.set(d.to[0], d.to[1], d.to[2]);
    ctx.markDirty();
  };

  /** `drop`: send the place the ghost reached. Otherwise the object stays where it is. */
  const finish = (drop: boolean): void => {
    const d = drag;
    if (!d) return;
    drag = null;
    if (d.ghost) {
      d.ghost.object.removeFromParent();
      d.ghost.dispose();
      ctx.markDirty();
    }
    if (!drop || !d.to) return;
    const box = layer.boxOf(d.id);
    void store.objectSet({ kind: 'patch', id: d.id, set: { p: d.to } }).then(async (res) => {
      if (!res.ok) {
        table.toast(refusalText(res));
        return;
      }
      await settleLoose(table, layer, box ? [box] : []);
    });
  };

  const ground = (x: number, y: number): Vec3 | null => {
    const g = ctx.pickGround(x, y);
    return g ? vec(g) : null;
  };

  /**
   * A gesture whose drag this layer took; the one that Escape ended hears nothing more. `bare`: it was taken on the
   * ground of a zone with nothing in front, where a tap is the click on empty ground that the selection would have
   * heard, and that click lets the object go.
   */
  const gesture = (mine: () => boolean, bare: boolean): Gesture => ({
    cursor: 'grabbing',
    move(p) {
      if (mine()) follow(ground(p.x, p.y));
    },
    end(_p, how) {
      if (!mine()) return;
      finish(how === 'drop');
      if (how === 'tap' && bare) layer.select(null);
    },
  });

  const offLayer = ctx.input.layer({
    down(p) {
      if (drag) return null;
      const o = movable(layer.selected());
      if (!o) return null;
      let start: Vec3 | null;
      const hit = layer.pick(p.x, p.y);
      if (o.body.kind === 'zone') {
        // a zone lies on the ground: whatever stands in it is in front and keeps its click
        if (hit && hit.id !== o.id) return null;
        start = ground(p.x, p.y);
        if (!start || !inZone(o.body.area, o.p, o.ry, o.s, start, 0)) return null;
      } else {
        if (hit?.id !== o.id) return null;
        start = ground(p.x, p.y) ?? vec(hit.point);
      }
      const current = begin(o, start);
      return gesture(() => drag === current, o.body.kind === 'zone' && !hit);
    },
  }, LAYER_ORDER);

  const offEscape = ctx.input.bindKey('Escape', () => {
    if (!drag) return false;
    finish(false);
    return true;
  }, ESCAPE_ORDER);

  // ── the chip of a selected zone ──
  let chipDrag: { pointer: number; x: number; y: number; moved: boolean; current: Drag } | null = null;

  const stopChip = (): void => {
    chipDrag = null;
    document.removeEventListener('pointermove', onChipMove);
    document.removeEventListener('pointerup', onChipUp);
    document.removeEventListener('pointercancel', onChipCancel);
  };

  const onChipMove = (e: PointerEvent): void => {
    const c = chipDrag;
    if (!c || e.pointerId !== c.pointer) return;
    if (drag !== c.current) {
      stopChip();
      return;
    }
    if (!c.moved && Math.hypot(e.clientX - c.x, e.clientY - c.y) <= TAP_PX) return;
    c.moved = true;
    follow(ground(e.clientX, e.clientY));
  };

  const onChipUp = (e: PointerEvent): void => {
    const c = chipDrag;
    if (!c || e.pointerId !== c.pointer) return;
    stopChip();
    if (drag !== c.current) return;
    if (c.moved) follow(ground(e.clientX, e.clientY));
    finish(c.moved);
  };

  const onChipCancel = (e: PointerEvent): void => {
    const c = chipDrag;
    if (!c || e.pointerId !== c.pointer) return;
    stopChip();
    if (drag === c.current) finish(false);
  };

  const onChipDown = (e: PointerEvent): void => {
    if (e.button !== 0 || drag || chipDrag || ctx.input.mode() !== null) return;
    const chip = (e.target as Element | null)?.closest?.('.obj-chip[data-id]');
    const id = chip?.getAttribute('data-id') ?? null;
    if (id === null || id !== layer.selected()) return;
    const o = movable(id);
    if (!o || o.body.kind !== 'zone') return;
    // the chip floats over the zone: its middle follows the pointer, wherever on the chip it was taken
    const current = begin(o, [...o.p]);
    chipDrag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false, current };
    document.addEventListener('pointermove', onChipMove);
    document.addEventListener('pointerup', onChipUp);
    document.addEventListener('pointercancel', onChipCancel);
  };
  ctx.ui.labelLayer.addEventListener('pointerdown', onChipDown);

  return {
    dispose() {
      offLayer();
      offEscape();
      ctx.ui.labelLayer.removeEventListener('pointerdown', onChipDown);
      stopChip();
      finish(false);
    },
  };
}
