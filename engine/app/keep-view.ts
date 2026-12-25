// Dev mode loads the page anew at every saved file: the camera, the floors, the cutaway and the view chosen in the menu
// stay where they were, for this tab alone. A page opened afresh, and every built page, starts with the first view.

import * as THREE from 'three';
import type { AppContext } from './context.ts';
import { levelKey } from './levels.ts';

type Triple = [number, number, number];

export interface KeptView {
  position: Triple;
  target: Triple;
  /** The view marked in the menu. */
  view: string | null;
  /** The cutaway and the levels, by their switches. */
  switches: Record<string, boolean>;
  /** The highest level shown. The floors of a raised map come with the table's first answer, after the page. */
  floor: string;
}

/** A floor that came is chosen so much later, seconds: a player's page goes to the floor of his figurine first. */
const SETTLE_S = 1;
/** A floor that did not come in this time was taken off the map, seconds. */
const GIVE_UP_S = 20;

const isTriple = (v: unknown): v is Triple => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));

/** What the page before left, or null when it is of no use. */
export function readKept(raw: string | null): KeptView | null {
  try {
    const v = JSON.parse(raw ?? 'null') as KeptView | null;
    if (!v || !isTriple(v.position) || !isTriple(v.target) || typeof v.floor !== 'string' || typeof v.switches !== 'object' || v.switches === null) return null;
    return v;
  } catch {
    return null;
  }
}

export type KeepContext = Pick<AppContext, 'rig' | 'built' | 'state' | 'ui' | 'def' | 'setToggle' | 'showLevel' | 'addFrame'>;

export interface KeepHost {
  /** Of the scene and the page. */
  key: string;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  /** This page came by a reload of the one before. */
  reloaded: boolean;
  window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

export const reloaded = (): boolean => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';

export function keepView(ctx: KeepContext, { key, storage, reloaded: again, window: win }: KeepHost): void {
  const { rig, built, state, ui, def } = ctx;
  let view: string | null = def.views[0].id;
  const mark = ui.setView;
  ui.setView = (id) => {
    view = id;
    mark(id);
  };
  const top = (): string => {
    const hidden = built.levels.findIndex((l, i) => i > 0 && !state[levelKey(l.def.id)]);
    return built.levels[hidden < 0 ? built.levels.length - 1 : hidden - 1].def.id;
  };
  const switchIds = (): string[] => ['cutaway', ...built.levels.slice(1).map((l) => levelKey(l.def.id))];

  win.addEventListener('pagehide', () => {
    const kept: KeptView = {
      position: rig.camera.position.toArray(),
      target: rig.controls.target.toArray(),
      view,
      switches: Object.fromEntries(switchIds().map((id) => [id, state[id]])),
      floor: top(),
    };
    try {
      storage.setItem(key, JSON.stringify(kept));
    } catch {
      // a full or closed storage: the next page starts with the first view
    }
  });

  const kept = again ? readKept(storage.getItem(key)) : null;
  if (kept === null) return;
  const look = (): void => void rig.flyTo({ position: new THREE.Vector3(...kept.position), target: new THREE.Vector3(...kept.target) }, true);
  for (const id of switchIds()) if (typeof kept.switches[id] === 'boolean') ctx.setToggle(id, kept.switches[id]);
  look();
  ui.setView(def.views.some((v) => v.id === kept.view) ? kept.view : null);

  // the floors of a raised map; whoever takes the page in hand before they come looks where he likes
  let left = GIVE_UP_S;
  let settle = SETTLE_S;
  const touches = ['pointerdown', 'wheel', 'keydown'] as const;
  const done = (): void => {
    off();
    for (const type of touches) win.removeEventListener(type, done, true);
  };
  const off = ctx.addFrame({
    tick(dt) {
      left -= dt;
      if (left <= 0) done();
      if (!built.levels.some((l) => l.def.id === kept.floor) || (settle -= dt) > 0) return false;
      done();
      if (top() === kept.floor) return false;
      ctx.showLevel(kept.floor);
      look();
      return true;
    },
    shadows: false,
  });
  for (const type of touches) win.addEventListener(type, done, true);
}
