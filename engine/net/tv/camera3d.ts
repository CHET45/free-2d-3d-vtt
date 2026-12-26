// The camera of a 3D scene, or of a flat map raised, on a screen for a television: it flies after the party (follow.ts)
// from the side the scene's first view has, with the walls between cut away.

import * as THREE from 'three';
import type { AppContext } from '../../app.ts';
import { levelAt } from '../../levels.ts';
import type { TvCamera } from './follow.ts';
import { framePose, keepsPose, tvSide, type Pose } from './pose.ts';

/** @param raised a flat map raised, or a level of storeys: its floors choose themselves which of them is seen (`showLevelAt`) */
export function tvCamera3d(ctx: AppContext, raised: boolean): TvCamera {
  const { rig, built } = ctx;
  const first = ctx.def.views[0];
  const side = tvSide(first);
  const lens = () => ({ fov: rig.camera.fov * Math.PI / 180, aspect: rig.camera.aspect });
  const fly = (p: Pose, cut: boolean): void => {
    // a roof or a wall between the camera and the party goes, as for any look inside
    if (ctx.state.cutaway === false) ctx.setToggle('cutaway', true);
    rig.flyTo({ position: new THREE.Vector3(...p.position), target: new THREE.Vector3(...p.target) }, cut || ctx.device.reducedMotion);
  };
  const height = (floor: number): number => (built.levels[floor]?.def.y ?? 0) + built.origin.y;
  return {
    floorOf: (y) => levelAt(built.levels, y, built.origin.y),
    frame(points, floor, cut) {
      if (raised) ctx.showLevelAt(height(floor));
      // the storeys over the party would lie on it
      else built.levels.forEach((l, i) => { if (i > 0 && ctx.state[`level:${l.def.id}`] !== i <= floor) ctx.setToggle(`level:${l.def.id}`, i <= floor); });
      const now: Pose = { position: rig.camera.position.toArray(), target: rig.controls.target.toArray() };
      if (!cut && keepsPose(now, points, side, lens())) return;
      fly(framePose(points, side, lens()), cut);
    },
    whole(cut) {
      const v = rig.fit({ position: new THREE.Vector3(...first.position), target: new THREE.Vector3(...first.target) });
      rig.flyTo(v, cut || ctx.device.reducedMotion);
    },
    // a flight the GM asks for takes the place of this one
    stop() {},
  };
}
