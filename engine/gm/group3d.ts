// Several figurines of a 3D page in the GM's hand at once, the same way as on the flat view: Shift+click adds one or takes
// it out, a frame drawn with Shift takes all that are seen inside it (on a tablet «Несколько фигурок» holds the Shift, touch.ts). Dragging one of them, or carrying it by two clicks,
// takes the others along by the same way, each onto the floor under it. While the hand moves only the figurine in it is
// streamed; the others follow on this screen and are sent where they land.

import * as THREE from 'three';
import type { Id, Vec3 } from '../../shared/model.ts';
import { t } from '../../shared/i18n.ts';
import type { Table3D } from '../table/stage3d.ts';
import type { TokenLayer } from '../table/tokens/attach.ts';
import { facingAlong } from '../table/tokens/math.ts';
import { createFigureGroup, GROUP_ORDER, inFrame, wayInside } from './table/figure-group.ts';
import type { Spot } from './table/figure-group.ts';

const RING = 0xffd36b;
/** Floors looked for in one frame of a drag: a ray through a heavy scene is not free, and the rest keep the last floor. */
const FLOORS_PER_FRAME = 8;
/** A floor this far over a figurine's own height is still its floor: a step, a kerb. */
const STEP_UP = 1.2;
/** What stands nearer to the camera than the figurine by less than this does not cover it. */
const COVER = 0.4;

export interface Group3d {
  ids(): Id[];
  dispose(): void;
}

/** `size`: the sides of a flat map raised, metres; null: a scene of code, whose floor alone says where one may stand. */
export function mountGroup3d(table: Table3D, tokens: TokenLayer, size: { w: number; h: number } | null): Group3d {
  const { ctx, store } = table;
  const { manager } = tokens;
  const group = createFigureGroup(table, (ids) => {
    manager.mark('group', ids, RING);
    ctx.redraw();
  });
  tokens.setGrip((id) => group.many() && group.has(id));

  /** The others of the group are on their way behind the one in hand: their landings are not another drag. */
  let landing = false;
  /** The floors found in this drag, by figurine: for which spot, and the height (null: none there). */
  const floors = new Map<Id, { x: number; z: number; y: number | null }>();
  let turn = 0;
  const at = new THREE.Vector3();
  const box = document.createElement('div');
  box.className = 'gm-frame';
  box.hidden = true;
  ctx.ui.labelLayer.append(box);

  /**
   * The floor at (x, z) near the height `y`, else near the height the figurine stands at now; null: none. It is the same
   * as the hand finds (`pickGround`), and a hidden floor counts only for one who stands on a hidden floor already.
   */
  const floorAt = (x: number, y: number, z: number, own: number): number | null => {
    const ask = { feet: true, shown: ctx.shownAt(own) };
    const below = (from: number): number | null => ctx.groundBelow(at.set(x, from, z), STEP_UP, ask)?.y ?? null;
    return below(y) ?? (Math.abs(y - own) < 0.01 ? null : below(own));
  };

  /** Where the others go while `lead` is taken from `from` to `to`. `exact`: every floor is looked for now. */
  function followers(lead: Id, from: Readonly<Vec3>, to: Readonly<Vec3>, exact: boolean): Map<Id, Vec3> {
    const others = group.ids().flatMap((id) => {
      const p = id === lead ? undefined : store.token(id)?.p;
      return p ? [{ id, x: p[0], y: p[1], z: p[2] }] : [];
    });
    const [dx, dz] = size ? wayInside(others, to[0] - from[0], to[2] - from[2], size.w, size.h) : [to[0] - from[0], to[2] - from[2]];
    const rise = to[1] - from[1];
    const spots = new Map<Id, Vec3>();
    let looked = 0;
    others.forEach((_, i) => {
      // another one is first every frame, so that each gets its floor in turn
      const m = others[(i + turn) % others.length]!;
      const [x, z] = table.slots.snapSpot?.(store.charOf(m.id)?.look ?? null, m.x + dx, m.z + dz) ?? [m.x + dx, m.z + dz];
      let floor = floors.get(m.id);
      if (!floor || exact || ((floor.x !== x || floor.z !== z) && looked < FLOORS_PER_FRAME)) {
        looked += 1;
        floor = { x, z, y: floorAt(x, m.y + rise, z, m.y) };
        floors.set(m.id, floor);
      }
      if (floor.y !== null) spots.set(m.id, [x, floor.y, z]);
    });
    turn += FLOORS_PER_FRAME;
    return spots;
  }

  /** The others under the hand's figurine, this frame; whether any was moved. */
  const feet = new THREE.Vector3();
  const follow = (): boolean => {
    const lead = manager.inHand();
    const from = tokens.heldFrom();
    if (lead === null || !from || !group.many() || !group.has(lead)) {
      if (floors.size > 0) floors.clear();
      return false;
    }
    const hand = manager.handle(lead)?.feet(feet, false);
    if (!hand || (hand.x === from[0] && hand.z === from[2])) return false;
    let moved = false;
    for (const [id, [x, y, z]] of followers(lead, from, [hand.x, hand.y, hand.z], false)) {
      const h = manager.handle(id);
      if (!h) continue;
      h.feet(at, false);
      h.pose().carry(x - at.x, y - at.y, z - at.z);
      moved = true;
    }
    return moved;
  };

  // ── the frame: which figurines are seen inside it
  const canvas = ctx.renderer.domElement;
  const v = new THREE.Vector3();
  const { camera } = ctx.rig;
  /** Client coordinates of a point; null when it is behind the camera. */
  const onScreen = (p: THREE.Vector3): [number, number] | null => {
    const r = canvas.getBoundingClientRect();
    v.copy(p).project(camera);
    return v.z > 1 ? null : [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
  };
  const covered = (p: THREE.Vector3): boolean => {
    const s = onScreen(p);
    return s !== null && ctx.depthAt(s[0], s[1]) < p.distanceTo(camera.position) - COVER;
  };
  function seenIn(a: [number, number], b: [number, number]): Id[] {
    const points = new Map<Id, { middle: THREE.Vector3; top: THREE.Vector3 }>();
    const spots: Spot[] = [];
    for (const h of manager.handles()) {
      // the debug crowd is of this screen alone
      if (!h.visible || !store.token(h.id)) continue;
      const foot = h.feet(new THREE.Vector3());
      const middle = foot.clone().setY(foot.y + h.height / 2);
      const s = onScreen(middle);
      if (!s) continue;
      points.set(h.id, { middle, top: foot.setY(foot.y + h.height) });
      spots.push({ id: h.id, x: s[0], z: s[1] });
    }
    // one behind a wall is left out: the frame takes what the eye sees in it
    return inFrame(spots, a, b).filter((id) => {
      const p = points.get(id)!;
      return !covered(p.middle) || !covered(p.top);
    });
  }
  function showFrame(a: [number, number], b: [number, number]): void {
    const r = ctx.ui.labelLayer.getBoundingClientRect();
    box.hidden = false;
    box.style.left = `${Math.min(a[0], b[0]) - r.left}px`;
    box.style.top = `${Math.min(a[1], b[1]) - r.top}px`;
    box.style.width = `${Math.abs(a[0] - b[0])}px`;
    box.style.height = `${Math.abs(a[1] - b[1])}px`;
  }

  const visible = (x: number, y: number): Id | null => manager.pick(x, y, (h) => h.visible && store.token(h.id) !== undefined);
  const offs: Array<() => void> = [
    ctx.input.layer({
      down(p) {
        if (!p.shift || (p.alt && !p.kept) || p.button !== 0) return null;
        const a: [number, number] = [p.x, p.y];
        const id = visible(p.x, p.y);
        return {
          cursor: 'crosshair',
          move: (q) => showFrame(a, [q.x, q.y]),
          end(q, how) {
            const drawn = !box.hidden;
            box.hidden = true;
            if (how === 'tap' && id !== null) group.toggle(id);
            if (how !== 'drop' || !drawn) return;
            const found = seenIn(a, [q.x, q.y]);
            if (found.length > 0) group.add(found);
          },
        };
      },
      // a click past the figurines lets the group go; one on a figurine is the layer below's
      click(p) {
        if (!p.shift && visible(p.x, p.y) === null) group.clear();
        return false;
      },
    }, GROUP_ORDER),
    // after the figurines' own hook: it opens the frame that the poses are written into
    ctx.addFrame({ tick: follow }),
    tokens.onDrop((lead, p, from) => {
      if (landing || !group.many() || !group.has(lead) || (p[0] === from[0] && p[2] === from[2])) return;
      landing = true;
      // dragged along already: they stand there; carried by two clicks, they glide
      const along = floors.size > 0;
      try {
        const spots = followers(lead, from, p, true);
        for (const [id, spot] of spots) {
          const now = store.token(id);
          if (now) tokens.land(id, spot, facingAlong(now.p[0], now.p[2], spot[0], spot[2], now.ry), along);
        }
        const left = group.ids().length - 1 - spots.size;
        if (left > 0) ctx.ui.flashHint(t`Без пола под ногами остались на месте: ${left}`);
      } finally {
        landing = false;
        floors.clear();
      }
    }),
  ];
  return {
    ids: group.ids,
    dispose() {
      for (const off of offs.splice(0).reverse()) off();
      tokens.setGrip(null);
      group.dispose();
      box.remove();
    },
  };
}
