// The browser and the device this page runs on, and what its address asks for: read once, before anything is made.

import { onTv } from '../net/player-key.ts';
import type { KeyValue } from '../shell/prefs.ts';
import { isSoftware, readGl, softwareOverride } from '../settings/software.ts';

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** localStorage, or nothing where the browser refuses it. */
const kv: KeyValue = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // kept as long as this page then
    }
  },
};

/** The same under names of its own: a television's choices are no player's, though the browser may be one. */
const apart = (of: KeyValue): KeyValue => ({ get: (key) => of.get(`tv.${key}`), set: (key, value) => of.set(`tv.${key}`, value) });

export type PageTraits = ReturnType<typeof readPage>;

export function readPage() {
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Without the video card (settings/software.ts) every pixel is shaded on the processor: no smoothing, the lowest
  // preset first, and the player is told (settings/notice.ts). `?debug&software=on|off` forces it for measurements
  const gl = readGl();
  const software = softwareOverride(location.search) ?? isSoftware(gl);
  // Only the first guess of the graphics preset: the probe on the loaded scene decides (settings/probe.ts)
  const weak = software || (coarse && Math.min(screen.width, screen.height) < 820) || (navigator.hardwareConcurrency ?? 8) <= 4;
  const tv = onTv();
  const asked = new URLSearchParams(location.search);
  const debug = asked.has('debug');
  /** `?debug&<key>=on|off`: forced either way, for measurements; null: as the page decides. */
  const forced = (key: string): boolean | null => {
    const v = debug ? asked.get(key) : null;
    return v === 'on' ? true : v === 'off' ? false : null;
  };
  return {
    /** Device traits decided at start (`AppContext.device`). */
    device: { coarse, reducedMotion, weak, software, renderer: gl.renderer },
    kv: tv ? apart(kv) : kv,
    /** A screen for a television: the browser of one is weak, so its settings start low, and the probe raises them. */
    tv,
    debug,
    /** `?diag` in the address opens the measurement at once, on any page. */
    diag: asked.has('diag'),
    /** `?debug&parts=off`: no map parts at all, as without them (the level static whole, nothing hidden, every loop runs). */
    parts: forced('parts') !== false,
    // The scenery's static in cells (engine/scenery-cells.ts) only on a weak device, where drawing less of it pays: a
    // video card draws the whole wood for nothing, and one batch is fewer draw calls. `?debug&cells=on|off` forces it
    cells: forced('cells') ?? weak,
    /** `?debug&aa=on|off`: smoothing forced either way, for measurements. */
    smoothing: forced('aa'),
  };
}
