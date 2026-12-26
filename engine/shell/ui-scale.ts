// engine/shell/ui-scale.ts
// The size of the interface, chosen in the menu «⋯»: one factor (`--ui`, the CSS `zoom` of style.css) for everything that
// lies over the scene. The scene, the map and the labels that stand at places of them (`.labels`) keep their size. The pixel
// rules of the sheets are not touched: inside a panel one CSS pixel is `uiScale()` pixels of the page. So a number that comes
// from the page (a pointer, the window, a box of the scene) goes through here before it is laid on a panel, and back.

import type { KeyValue } from './prefs.ts';

export type UiSize = 'm' | 'l' | 'xl';
export const UI_SIZES: readonly UiSize[] = ['m', 'l', 'xl'];
export const UI_FACTOR: Readonly<Record<UiSize, number>> = { m: 1, l: 1.15, xl: 1.3 };
export const UI_SIZE_KEY = 'dnd3d-ui-size';

/**
 * The panels are laid out for no less than this, CSS pixels: on a small screen a step grows them less, or not at all. The
 * sheets have one layout for a window up to 760 px wide (`PHONE` of phone.ts) and one for a wider window; the window itself
 * chooses it, so in a wider one the panels are never left less room than that layout is made for.
 */
const LEAST_W = 320;
const PHONE_W = 760;
const LEAST_H = 360;
/** Made narrower than this by a larger step, the wide console of the GM reaches the end of the top row (`html.ui-narrow`, gm/touch.css). */
const NARROW_W = 1100;

/** The factor a step gives in a window of w × h pixels. */
export function factorFor(size: UiSize, w: number, h: number): number {
  return Math.min(UI_FACTOR[size], Math.max(1, Math.min(w / (w > PHONE_W ? PHONE_W : LEAST_W), h / LEAST_H)));
}

let scale = 1;
/** Pixels of the page in one pixel of a panel. */
export const uiScale = (): number => scale;

export interface UiSizing {
  size(): UiSize;
  set(size: UiSize): void;
}

/** Puts the kept step into force and follows the window. A screen for a television has no menu: it takes the largest. */
export function createUiSizing(kv: KeyValue): UiSizing {
  const page = document.documentElement as HTMLElement | undefined;
  const win = (globalThis as { window?: Window }).window;
  const kept = kv.get(UI_SIZE_KEY);
  let size: UiSize = page?.classList?.contains('tv') ? 'xl' : UI_SIZES.find((s) => s === kept) ?? 'm';
  const apply = (): void => {
    const [w, h] = [win?.innerWidth ?? 0, win?.innerHeight ?? 0];
    scale = w > 0 && h > 0 ? factorFor(size, w, h) : 1;
    page?.style?.setProperty('--ui', String(scale));
    page?.style?.setProperty('--ui-back', String(1 / scale));
    page?.classList?.toggle('ui-narrow', scale > 1 && w > PHONE_W && w / scale < NARROW_W);
  };
  apply();
  win?.addEventListener?.('resize', apply);
  return {
    size: () => size,
    set(next) {
      size = next;
      kv.set(UI_SIZE_KEY, next === 'm' ? null : next);
      apply();
    },
  };
}

type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>;
const times = (r: Box, k: number): Box =>
  (k === 1 ? r : { left: r.left * k, top: r.top * k, right: r.right * k, bottom: r.bottom * k, width: r.width * k, height: r.height * k });
/** A browser without the property gives the box of a zoomed element in that element's own pixels (Safari until 2025). */
const ownPixels = (el: Element): boolean => scale !== 1 && !('currentCSSZoom' in el);

/** The box of an element of the panels in the pixels of the panels: with `offsetWidth`, `style.left` and the like. */
export const panelBox = (el: Element): Box => times(el.getBoundingClientRect(), ownPixels(el) ? 1 : 1 / scale);
/** The same in the pixels of the page: with a pointer, the window and the scene. */
export const pageBox = (el: Element): Box => times(el.getBoundingClientRect(), ownPixels(el) ? scale : 1);
