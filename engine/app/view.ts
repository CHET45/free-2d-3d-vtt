// What the view draws of the scene: the map parts, the cells of the scenery, and how far the decorative loops run. It
// decides by the camera, each frame, and by the detail of the graphics settings.

import * as THREE from 'three';
import type { DecorMode, DecorPlace, Parts } from '../parts.ts';
import { createParts, decorMode, decorPlace } from '../parts.ts';
import type { BuiltScene } from '../scene.ts';
import { createSceneryCells } from '../scenery-cells.ts';
import { detailOf, sceneryReach, type QualitySettings } from '../settings/quality.ts';

export interface ViewHost {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  root: HTMLElement;
  built: BuiltScene;
  /** The far end of the scene's own fog, metres; null: it has none. */
  fogFar: number | null;
  /** False: no map parts at all. */
  partsOn: boolean;
  maxAnisotropy: number;
}

export type View = ReturnType<typeof createView>;

/** `chosen`: the player's choice; distances and textures follow it, not the governor's lowering (settings/governor.ts). */
export function createView({ scene, camera, root, built, fogFar, partsOn, maxAnisotropy }: ViewHost, chosen: QualitySettings) {
  let detail = detailOf(chosen, maxAnisotropy);
  // ── Map parts: what the view draws, and where the decorative loops are (engine/parts.ts) ──
  // a hidden part keeps its sun shadow: the scene's shadow map holds every part (world/sun-shadows.ts)
  const parts: Parts = createParts(scene, built.levels.map((l) => l.group), {
    far: built.partFar,
    // nothing shows past the far end of the fog (it is the sky's colour), so parts in the view may hide there
    fogFar,
    // their visibility is decided elsewhere: the ceilings by the camera under them, wall uppers by the cutaway
    exclude: [...built.ceilings.map((c) => c.group), ...built.walls.map((w) => w.upper)],
  });
  const partIds = new Set(parts.list().map((p) => p.id));
  // only a loop that names its part rests with it; one placed by its point alone follows its distance
  const decorPlaces: DecorPlace[] = built.loops.map((l) => {
    if (l.part !== null && !partIds.has(l.part)) console.warn(`animate: no map part "${l.part}"; the loop is placed by its point only`);
    return decorPlace(l, parts);
  });
  const camWorld = new THREE.Vector3();
  const modeOf = (p: DecorPlace): DecorMode => decorMode(p, camera.getWorldPosition(camWorld), parts, detail.scale);
  const updateParts = (): boolean => {
    if (!partsOn) return false;
    camera.updateMatrixWorld();
    return parts.update(camera, root.clientHeight);
  };
  // The scenery's cells: three's culling leaves out those behind the camera; at the lowest detail the far ones go
  // (settings/quality.ts `sceneryReach`) and the fog closes in over their edge. A scene without fog keeps them all
  const sceneryCells = createSceneryCells(built.sceneryCells);
  const foggy = scene.fog instanceof THREE.Fog;
  let reach: number | null = null;

  return {
    parts,
    /** Right after the camera moved; true when what is drawn changed. */
    update(): boolean {
      const partsChanged = updateParts();
      return sceneryCells.update(camera.getWorldPosition(camWorld), reach) || partsChanged;
    },
    updateParts,
    /** How the i-th decorative loop runs on this frame. */
    tickerMode: (i: number): DecorMode => (partsOn ? modeOf(decorPlaces[i]) : 'run'),
    decorModes: (): DecorMode[] => decorPlaces.map(modeOf),
    /** The distances and textures the choice asks for; the parts and loops take them on the next frame. */
    follow(quality: QualitySettings): void {
      reach = foggy ? sceneryReach(quality) : null;
      detail = detailOf(quality, maxAnisotropy);
    },
    /** How far the scenery is drawn, metres; null: all of it. */
    reach: () => reach,
    detail: () => detail,
  };
}
