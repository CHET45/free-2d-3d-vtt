// The scene side of a table on the 3D app: the camera flies to a figurine showing its level, figurines enter at the
// scene's spawn point dropped onto the floor, the menu has the graphics settings and their diagnostics.

import * as THREE from 'three';
import type { Vec3 } from '../../shared/model.ts';
import type { AppContext } from '../app.ts';
import { lookAtPoint } from '../net/marks.ts';
import { openQualitySettings } from '../settings/panel.ts';
import { barBottom, bringShift, openStage } from '../stage-keys.ts';
import type { TableStage } from './host.ts';
import type { Table } from './table.ts';
import { screenOf, wayTo } from './tokens/screen.ts';

export function stage3d(ctx: AppContext): TableStage {
  return {
    focus(p, free) {
      ctx.showLevelAt(p[1]);
      lookAtPoint(ctx, new THREE.Vector3(p[0], p[1], p[2]), free);
    },
    bring(p, free) {
      const { rig } = ctx;
      if (rig.isLocked() && !free) return;
      ctx.showLevelAt(p[1]);
      const at = new THREE.Vector3(p[0], p[1], p[2]);
      const rect = ctx.renderer.domElement.getBoundingClientRect();
      const open = openStage({ x: rect.left, y: rect.top, w: rect.width, h: rect.height }, ctx.ui.shell.dock.width());
      rig.camera.updateMatrixWorld();
      const ahead = at.clone().sub(rig.camera.position).dot(rig.camera.getWorldDirection(new THREE.Vector3())) > 0;
      const [x, y] = screenOf(at, rect, rig.camera);
      const [dx, dy] = bringShift(x, y, open, barBottom(ctx.ui.shell.strip));
      if (ahead && dx === 0 && dy === 0) return;
      const go = ahead ? wayTo(at, x - dx, y - dy, rect, rig.camera) : null;
      if (go === null) return lookAtPoint(ctx, at, free);
      ctx.focusPlace(null);
      rig.flyTo({ position: rig.camera.position.clone().add(go), target: rig.controls.target.clone().add(go) }, false, free);
      ctx.ui.setView(null);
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
