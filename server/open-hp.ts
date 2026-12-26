// The numbers of hit points the GM opened to the players (`hpOpened` in shared/view.ts) outlive the figurine that says so.

import type { Token } from '../shared/model.ts';
import type { World } from './world.ts';

/** `gone`, of a shared sheet, is off the scene: when it said that its numbers are open, another figurine of the sheet says it now. */
export function handOpenHp(w: Pick<World, 'tokensOf' | 'putToken'>, gone: Token): void {
  if (gone.openHp !== true || gone.vitals !== null) return;
  const twins = [...w.tokensOf(gone.char)].filter((x) => x.vitals === null);
  if (twins.length > 0 && !twins.some((x) => x.openHp === true)) w.putToken({ ...twins[0], openHp: true });
}
