// The time of day the GM chose, on a 3D page: the lights and the sky are the app's (ctx.setTime), the figurines take
// their share of it here.

import type { Settings } from '../../shared/model.ts';
import { mixFigureLighting } from './figure/material.ts';
import { mixCardLighting } from './figure/standee.ts';
import type { Table3D } from './stage3d.ts';

const chosen = (s: Settings) => (s.light === undefined || s.light === 'scene' ? null : s.light);

/** Once per page. The first snapshot sets the light at once: nobody watches a sunset behind the loading screen. */
export function attachDaylight(table: Table3D): void {
  const { ctx, store } = table;
  ctx.lights.day.onMix((mix) => {
    mixFigureLighting(mix);
    mixCardLighting(mix);
  });
  let known = false;
  store.on('settings', () => {
    ctx.setTime(chosen(store.settings()), known);
    known = true;
  });
}
