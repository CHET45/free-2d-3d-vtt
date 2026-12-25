// The auras of the figurines on a 3D page (auras.ts): a flat disc with a rim at the feet, which goes where the figurine
// is drawn. It is level: on stairs a part of it goes into the steps. Over a flat map raised it lies under the picture of
// the fog (engine/map3d/fog.ts), so no more of it shows than of the floor.

import * as THREE from 'three';
import type { Id } from '../../shared/model.ts';
import { auraRings } from './auras.ts';
import type { AuraRing } from './auras.ts';
import type { Table3D as Table } from './stage3d.ts';
import { tokenLayer } from './tokens/attach.ts';

const SIDES = 72;
/** Off the floor, metres: on a raised map under the fog, which lies at 12 mm. */
const LIFT = 0.025;
const UNDER_FOG = 0.006;
const FILL = 0.16;
const RIM = 0.8;

export function attachAuras3d(table: Table): (() => void) | null {
  const { ctx, store } = table;
  const manager = tokenLayer(ctx)?.manager;
  if (!manager) return null;
  const disc = new THREE.CircleGeometry(1, SIDES).rotateX(-Math.PI / 2);
  const rim = new THREE.BufferGeometry().setFromPoints(Array.from({ length: SIDES }, (_, i) => {
    const a = (i / SIDES) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
  }));
  const dashes = rim.clone().setAttribute('lineDistance', new THREE.Float32BufferAttribute(Array.from({ length: SIDES }, (_, i) => i), 1));
  const surface = { transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const group = new THREE.Group();
  group.name = 'token-auras';
  ctx.scene.add(group);
  interface Shown { ring: AuraRing; at: THREE.Group; fill: THREE.MeshBasicMaterial; line: THREE.LineBasicMaterial }
  const shown = new Map<Id, Shown>();
  const drop = (id: Id): void => {
    const s = shown.get(id);
    if (!s) return;
    s.at.removeFromParent();
    s.fill.dispose();
    s.line.dispose();
    shown.delete(id);
  };
  const sync = (): void => {
    const rings = auraRings(store.tokens());
    for (const id of [...shown.keys()]) if (!rings.some((r) => r.id === id)) drop(id);
    for (const ring of rings) {
      const was = shown.get(ring.id)?.ring;
      if (was && was.r === ring.r && was.color === ring.color && was.secret === ring.secret) continue;
      drop(ring.id);
      const fill = new THREE.MeshBasicMaterial({ ...surface, color: ring.color, opacity: FILL, side: THREE.DoubleSide });
      const line = ring.secret ? new THREE.LineDashedMaterial({ ...surface, color: ring.color, opacity: RIM, dashSize: 1, gapSize: 1 })
        : new THREE.LineBasicMaterial({ ...surface, color: ring.color, opacity: RIM });
      const at = new THREE.Group();
      at.add(new THREE.Mesh(disc, fill), new THREE.LineLoop(ring.secret ? dashes : rim, line));
      for (const o of at.children) o.renderOrder = 2;
      at.scale.set(ring.r, 1, ring.r);
      at.visible = false;
      group.add(at);
      shown.set(ring.id, { ring, at, fill, line });
    }
    ctx.redraw();
  };
  const feet = new THREE.Vector3();
  const offs = [
    store.on('tokens', () => {
      if (shown.size > 0 || [...store.tokens()].some((x) => x.aura)) sync();
    }),
    ctx.addFrame({
      shadows: false,
      tick() {
        let moved = false;
        for (const [id, { at }] of shown) {
          const h = manager.handle(id);
          const on = h?.visible === true;
          if (on !== at.visible) moved = true;
          at.visible = on;
          if (!on) continue;
          h.feet(feet, true);
          // a circle of the map, on the floor under one that stands high over it
          feet.y -= h.lift?.() ?? 0;
          feet.y += table.slots.snapSpot ? UNDER_FOG : LIFT;
          if (at.position.equals(feet)) continue;
          at.position.copy(feet);
          moved = true;
        }
        return moved;
      },
    }),
  ];
  sync();
  return () => {
    for (const off of offs) off();
    for (const id of [...shown.keys()]) drop(id);
    group.removeFromParent();
    for (const g of [disc, rim, dashes]) g.dispose();
  };
}
