// A popover at a point of the screen where no button stands: the menu of a figurine and of a spot of the map.

import { pageBox, uiScale } from '../../shell/ui-scale.ts';

/** The element of `hud` such popovers open at; `put` moves it to a point of the screen first. */
export function pointAnchor(hud: HTMLElement): { el: HTMLElement; put(x: number, y: number): HTMLElement } {
  const el = document.createElement('div');
  el.className = 'rec-anchor';
  hud.appendChild(el);
  return {
    el,
    put(x, y) {
      const box = pageBox(hud);
      el.style.left = `${(x - box.left) / uiScale()}px`;
      el.style.top = `${(y - box.top) / uiScale()}px`;
      return el;
    },
  };
}
