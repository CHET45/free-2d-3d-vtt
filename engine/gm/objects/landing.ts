// Where a thing the GM puts or throws at a ground point lands: the scene may move the point, per table (the Core of the
// Core chase hangs over the pit at the ledges' level instead of falling to its floor). The aim of engine/gm/objects/hand.ts
// draws its arc and sends its request to the moved point, so a throw is one flight and one step of the undo.

import type { Id, Vec3 } from '../../../shared/model.ts';

const landings = new WeakMap<object, (id: Id, at: Vec3) => Vec3>();

/** Sets (or with null takes away) the scene's rule of where a thing put or thrown at a ground point lands. */
export function setLanding(table: object, fn: ((id: Id, at: Vec3) => Vec3) | null): void {
  if (fn === null) landings.delete(table);
  else landings.set(table, fn);
}

/** The point `id` lands on when aimed at the ground point `at`: the scene's rule, else `at` itself. */
export function landingOf(table: object, id: Id, at: Vec3): Vec3 {
  const scene = (table as { ctx?: { def?: { objectLanding?(id: Id, at: Vec3): Vec3 } } }).ctx?.def?.objectLanding;
  return scene?.(id, at) ?? landings.get(table)?.(id, at) ?? at;
}
