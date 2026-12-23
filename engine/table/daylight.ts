// The time of day and the weather the GM chose, on a 3D page: the lights, the sky and what falls are the app's
// (ctx.setTime, ctx.setWeather), the figurines take their share of the time here.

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
    ctx.setWeather(store.settings().weather ?? 'clear', known);
    known = true;
  });
}
