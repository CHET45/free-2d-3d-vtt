// Numbers of hit points over the figurines on a 3D page: the numbers of hp-pops.ts (common to both clients), placed
// over the head on drawn frames.

import * as THREE from 'three';
import type { Id } from '../../shared/model.ts';
import { mountHpPops } from './hp-pops.ts';
import type { Table3D as Table } from './stage3d.ts';
import { tokenLayer } from './tokens/attach.ts';

/** Over the head, metres, where the name plate starts. */
const RISE = 0.18;
/** Pixels over that point: clear of a name plate with a bar of hit points. */
const OVER_PLATE = 46;

export interface HpFloatsLayer { dispose(): void }

export function attachHpFloats(table: Table): HpFloatsLayer | null {
  const { ctx } = table;
  const tokens = tokenLayer(ctx);
  if (!tokens) return null;
  const manager = tokens.manager;
  /** Of one without a name here nothing by it tells the place, but to who leads it. */
  const told = (id: Id): boolean => manager.named(id) || table.store.canCast(id);
  const pops = mountHpPops(table, ctx.ui.labelLayer, (id) => manager.handle(id)?.visible === true && told(id));

  const head = new THREE.Vector3();
  const place = (width: number, height: number): void => {
    const cam = ctx.rig.camera;
    pops.place((id) => {
      const h = manager.handle(id);
      if (!h || !h.visible || !told(id)) return null;
      h.anchor('top', head);
      head.y += RISE;
      head.applyMatrix4(cam.matrixWorldInverse);
      const behind = head.z >= 0;
      head.applyMatrix4(cam.projectionMatrix);
      if (behind || Math.abs(head.x) > 1.05 || Math.abs(head.y) > 1.05) return null;
      return [(head.x * 0.5 + 0.5) * width, (-head.y * 0.5 + 0.5) * height - OVER_PLATE];
    });
  };
  // DOM only: the frame that shows a new number reuses the cached shadow maps; the CSS animation does the rest
  const offFrame = ctx.addFrame({ tick: () => pops.tick(), place, shadows: false });
  let dead = false;

  return {
    dispose() {
      if (dead) return;
      dead = true;
      offFrame();
      pops.dispose();
    },
  };
}
