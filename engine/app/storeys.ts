// The floors of a raised map (engine/map3d/storeys.ts) as levels of the running scene, over the ones it was built with;
// and the one looked at of these, or of the storeys of a level (engine/level3d/floors.ts), with the camera.

import * as THREE from 'three';
import { t } from '../../shared/i18n.ts';
import type { BuiltScene } from '../scene.ts';
import type { CameraRig } from '../world/camera.ts';
import type { SunShadows } from '../world/sun-shadows.ts';
import type { Storeys } from './context.ts';
import { levelKey, type Levels } from './levels.ts';
import type { Looks } from './looks.ts';
import { standables, type Picking } from './picking.ts';
import type { Places } from './places.ts';
import type { Switches } from './switches.ts';

export interface StoreysHost {
  scene: THREE.Scene;
  built: BuiltScene;
  rig: Pick<CameraRig, 'camera' | 'controls' | 'flyTo' | 'isLocked'>;
  reducedMotion: boolean;
  state: Record<string, boolean>;
  /** The box the camera's target stays in: it reaches the highest floor. */
  bounds: THREE.Box3;
  levels: Levels;
  places: Places;
  looks: Looks;
  picking: Picking;
  switches: Switches;
  sunShadows: SunShadows;
}

export function createStoreys({ scene, built, rig, reducedMotion, state, bounds, levels, places, looks, picking, switches, sunShadows }: StoreysHost): Storeys {
  const ground = { levels: built.levels.length, top: bounds.max.y };
  /** The height the camera is over: the same look goes with it to another floor. */
  let lift = built.levels[0].def.y;
  return {
    set(over, list, name) {
      const focused = looks.focused();
      if (focused && !list.includes(focused)) looks.focus(null);
      for (const l of built.levels.splice(ground.levels)) l.group.removeFromParent();
      built.levels.push(...over);
      for (const l of over) {
        scene.add(l.group);
        state[levelKey(l.def.id)] ??= false;
      }
      places.replace(list, built.levels.map((l, i) => ({ id: l.def.id, name: (i === 0 ? name : l.def.name) || t`Этаж ${i + 1}` })));
      const top = over[over.length - 1]?.def.y ?? 0;
      bounds.max.y = ground.top + top;
      sunShadows.raise(top);
      scene.updateMatrixWorld();
      picking.restand(standables(built));
    },
    show(i) {
      built.levels.slice(1).forEach((l, k) => (state[levelKey(l.def.id)] = k + 1 <= i));
      levels.apply();
      switches.tell('level:', true);
      const { y } = built.levels[i].def;
      const by = y - lift;
      lift = y;
      if (by === 0 || rig.isLocked()) return;
      const up = (v: THREE.Vector3): THREE.Vector3 => v.clone().setY(v.y + by);
      rig.flyTo({ position: up(rig.camera.position), target: up(rig.controls.target) }, reducedMotion);
    },
    lead: levels.lead,
  };
}
