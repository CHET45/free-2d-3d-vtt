// «Смотрите сюда» on a page with floors: the view the players' screens are called to.

import type { AppContext } from '../app.ts';
import type { Floors } from '../floors/core.ts';
import type { Vec3 } from '../../shared/model.ts';

/** The GM's view, its target on the floor he looks at: the players' pages tell the floor by the height of that spot. */
export function calledLook({ rig: { camera, controls } }: Pick<AppContext, 'rig'>, floors: Floors | null): { position: Vec3; target: Vec3 } {
  const target = controls.target.clone();
  if (floors !== null && floors.of(target.y) !== floors.at()) {
    const { y } = floors.now();
    const way = target.clone().sub(camera.position);
    if (way.y < -0.01) target.copy(camera.position).addScaledVector(way, (y - camera.position.y) / way.y);
    target.y = y;
  }
  return { position: camera.position.toArray(), target: target.toArray() };
}
