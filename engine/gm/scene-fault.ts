// What the game master's page says when a part of the scene stopped by an error after it was built: which part, by the
// name the GM knows it by, and the error's text. The players' pages say one calm line without either (engine/app/notes.ts).

import * as THREE from 'three';
import { t } from '../../shared/i18n.ts';
import type { BuiltScene, DecorLoop } from '../scene.ts';
import { sceneErrorText } from '../scene-error.ts';

/** A loop is called by the place it is no farther from than so many metres. */
const NEAR = 6;

function placeOf(loop: DecorLoop, built: Pick<BuiltScene, 'places'>): string | null {
  if (loop.at === null) return null;
  const at = Array.isArray(loop.at) ? new THREE.Vector3(...loop.at) : (loop.at as THREE.Object3D).getWorldPosition(new THREE.Vector3());
  let best: string | null = null;
  let near = NEAR;
  for (const p of built.places) {
    const d = p.target.distanceTo(at);
    if (d < near) [best, near] = [p.name, d];
  }
  return best;
}

/** The name of a part of the scene. `what`: how the engine calls it (`AppContext.broke`). */
function partName(what: string, built: Pick<BuiltScene, 'loops' | 'places' | 'actions'>): string {
  const number = Number(what.match(/^ambient loop (\d+)$/)?.[1]);
  const loop = built.loops[number - 1];
  if (loop) {
    if (loop.part !== null) return t`анимация части «${loop.part}»`;
    const place = placeOf(loop, built);
    if (place !== null) return t`анимация у места «${place}»`;
    return t`фоновая анимация № ${number} по порядку в файле сцены`;
  }
  const action = built.actions.find((a) => what === `action "${a.id}"`);
  if (action) return t`действие «${action.label}»`;
  return t`движение на столе (${what})`;
}

/** What stopped, and the line about it. */
export function sceneFault(what: string, err: unknown, built: Pick<BuiltScene, 'loops' | 'places' | 'actions'>): { part: string; line: string } {
  const part = partName(what, built);
  return { part, line: t`Остановлено из-за ошибки: ${part}. ${sceneErrorText(err)}` };
}
