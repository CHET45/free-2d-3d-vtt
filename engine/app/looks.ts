// The ways to look at the scene: its views, a place in focus, a scene action, a detail under the pointer. Each flies
// the camera there and opens the levels and the walls in its way.

import * as THREE from 'three';
import type { ActionDef, Place, SceneDef } from '../scene.ts';
import type { UI } from '../ui.ts';
import type { CameraRig } from '../world/camera.ts';
import { toView } from './camera.ts';
import type { AppOptions } from './context.ts';
import type { Cutaway } from './cutaway.ts';
import type { Levels } from './levels.ts';
import type { Places } from './places.ts';
import type { Switches } from './switches.ts';

export interface LooksHost {
  def: SceneDef;
  rig: CameraRig;
  ui: UI;
  state: Record<string, boolean>;
  switches: Switches;
  levels: Levels;
  places: Places;
  cutaway: Cutaway;
  hasCutaway: boolean;
  reducedMotion: boolean;
  describe: AppOptions['describe'];
}

export type Looks = ReturnType<typeof createLooks>;

export function createLooks({ def, rig, ui, state, switches, levels, places, cutaway, hasCutaway, reducedMotion, describe }: LooksHost) {
  const views = new Map(def.views.map((v) => [v.id, v]));
  const startView = def.views[0];
  let closeTimer = 0;
  // a flight the hand broke off may have left the camera inside: the walls it was to close behind itself stay open
  rig.controls.addEventListener('start', () => window.clearTimeout(closeTimer));
  const openWalls = (): void => {
    if (hasCutaway && !state.cutaway) switches.set('cutaway', true);
  };

  let focused: Place | null = null;
  const focus = (p: Place | null, fly = false): void => {
    if (p) window.clearTimeout(closeTimer);
    focused = p;
    ui.setPlace(p, p ? describe?.(p) : null);
    if (!p) return;
    levels.show(p.level);
    openWalls();
    if (fly) {
      rig.flyTo({ position: p.target.clone().add(p.offset), target: p.target.clone() }, reducedMotion);
      ui.setView(null);
    }
  };

  const view = (id: string): void => {
    const v = views.get(id);
    if (!v) return;
    window.clearTimeout(closeTimer);
    levels.only(v.level);
    if (!v.closed) openWalls();
    focus(null);
    const pose = v === startView ? rig.fit(toView(v)) : rig.hold(toView(v));
    const lift = levels.lift();
    pose.position.y += lift;
    pose.target.y += lift;
    const duration = rig.flyTo(pose, reducedMotion);
    // Close the walls only once the camera is outside, so it never flies through them
    if (v.closed && hasCutaway) closeTimer = window.setTimeout(() => switches.set('cutaway', false), duration * 1000);
    ui.setView(id);
  };

  return {
    /** A view of the scene by its id. */
    view,
    /** The first view: «Общий план». */
    home: () => view(startView.id),
    /** `AppContext.focusPlace`. */
    focus,
    focused: () => focused,
    /** `AppContext.refreshCaption`. */
    refreshCaption: () => ui.setPlace(focused, focused ? describe?.(focused) : null),
    /** Where a scene action is to be seen from. */
    action(at: NonNullable<ActionDef['focus']>): void {
      if ('place' in at) {
        const p = places.get(at.place);
        if (p) focus(p, true);
        return;
      }
      focus(null);
      openWalls();
      rig.flyTo({ position: new THREE.Vector3(...at.position), target: new THREE.Vector3(...at.target) }, reducedMotion);
      ui.setView(null);
    },
    /**
     * Flies close to what a ray met, with the walls as they were when it was aimed (`cutaway`); false when it meets
     * nothing. The first click of the two may have focused a place, which switches the cutaway on and hides the wall the
     * detail hangs on. The look is taken with the walls as they were aimed at; only when it finds something to fly to is
     * the place let go and that cutaway kept, otherwise the walls go back as they are now.
     */
    detail(ray: THREE.Ray, open: boolean): boolean {
      const now = state.cutaway;
      state.cutaway = open;
      cutaway.walls();
      const flew = rig.detail(ray, reducedMotion);
      state.cutaway = now;
      if (!flew) {
        cutaway.walls();
        return false;
      }
      focus(null);
      switches.set('cutaway', open);
      ui.setView(null);
      return true;
    },
  };
}
