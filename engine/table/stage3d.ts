// The scene side of a table on the 3D app: the camera flies to a figurine showing its level, figurines enter at the
// scene's spawn point dropped onto the floor, the menu has the graphics settings and their diagnostics.

import * as THREE from 'three';
import type { Vec3 } from '../../shared/model.ts';
import type { AppContext } from '../app.ts';
import { lookAtPoint } from '../net/marks.ts';
import { openQualitySettings } from '../settings/panel.ts';
import type { TableStage } from './host.ts';
import type { Table } from './table.ts';

export function stage3d(ctx: AppContext): TableStage {
  return {
    focus(p, free) {
      ctx.showLevelAt(p[1]);
      lookAtPoint(ctx, new THREE.Vector3(p[0], p[1], p[2]), free);
    },
    spawn() {
      const home = ctx.spawnPoint();
      return [home.x, home.y, home.z];
    },
    ground(p) {
      const g = ctx.groundBelow(new THREE.Vector3(p[0], p[1], p[2]), undefined, { feet: true });
      return g ? ([g.x, g.y, g.z] as Vec3) : null;
    },
    settings: () => openQualitySettings(ctx),
    diagnose: () => ctx.diagnose(),
    // a page without the settings (a test's stand-in) gets the full label
    throwsDice: true,
    richRolls: () => !ctx.quality || ctx.quality.info().preset === 'high',
  };
}

/** The table of a 3D page: its host is the whole app. The 3D layers read it as `Table`. */
export type Table3D = Table<AppContext>;
