// The places of the scene by their ids: which of them are shown, their labels over the picture, and the one under the
// pointer. The places of a raised map change while the page runs.

import * as THREE from 'three';
import type { BuiltScene, Place } from '../scene.ts';
import type { Surfaces } from '../surfaces.ts';
import type { UI, UIConfig } from '../ui.ts';
import type { AppContext } from './context.ts';

export interface PlacesHost {
  built: Pick<BuiltScene, 'places' | 'picking'>;
  ui: UI;
  /** Whether the level of a place shows its places. */
  open(level: string): boolean;
  redraw(): void;
}

export type Places = ReturnType<typeof createPlaces>;

export function createPlaces({ built, ui, open, redraw }: PlacesHost) {
  const byId = new Map(built.places.map((p) => [p.id, p]));
  let veiled: ((p: Place) => boolean) | null = null;
  const shown = (p: Place): boolean => open(p.level) && veiled?.(p) !== true;
  const veil = (fn: ((p: Place) => boolean) | null): void => {
    veiled = fn;
    ui.hidePlaces(fn === null ? null : (id) => {
      const p = byId.get(id);
      return p !== undefined && fn(p);
    });
    redraw();
  };

  let grasp: Parameters<AppContext['labelsYield']>[0] | null = null;
  /** The size of a label by its element: its text never changes, and asking the page every frame would lay it out anew. */
  const sizes = new WeakMap<HTMLElement, readonly [number, number]>();

  const tmp = new THREE.Vector3();
  const toLabel = new THREE.Vector3();
  const camDir = new THREE.Vector3();
  return {
    get: (id: string): Place | undefined => byId.get(id),
    /** `AppContext.veilPlaces`. */
    veil,
    /** `AppContext.labelsYield`. */
    yieldTo(fn: NonNullable<typeof grasp>): void {
      grasp = fn;
    },
    /** Other places in the scene and in its menu, on these levels. */
    replace(places: readonly Place[], levels: UIConfig['levels']): void {
      for (const p of built.places) if (!places.includes(p)) for (const m of p.proxies) m.removeFromParent();
      built.places.splice(0, built.places.length, ...places);
      byId.clear();
      for (const p of places) byId.set(p.id, p);
      ui.setPlaces(places, levels);
      if (veiled) veil(veiled);
    },
    /** The place under a point of the page. */
    pick(surfaces: Pick<Surfaces, 'aim'>, clientX: number, clientY: number): Place | null {
      const ray = surfaces.aim(clientX, clientY);
      const candidates = built.picking.children.filter((c) => {
        const p = byId.get(c.userData.place);
        return p && shown(p);
      });
      const hit = ray.intersectObjects(candidates, false)[0];
      return hit ? byId.get(hit.object.userData.place) ?? null : null;
    },
    /** On a drawn frame: the labels stand over their places. `show`: they are on at all. */
    labels(show: boolean, camera: THREE.Camera, width: number, height: number): void {
      camera.getWorldDirection(camDir);
      const held = show ? grasp?.(width, height) ?? [] : [];
      for (const p of built.places) {
        const l = ui.labels.get(p.id);
        if (!l) continue;
        if (!show || !shown(p)) {
          l.classList.add('hidden');
          continue;
        }
        tmp.copy(p.target);
        tmp.y += 0.35;
        const behind = toLabel.copy(tmp).sub(camera.position).dot(camDir) < 0;
        tmp.project(camera);
        const dist = camera.position.distanceTo(p.target);
        if (behind || Math.abs(tmp.x) > 1.05 || Math.abs(tmp.y) > 1.05 || dist > 110) {
          l.classList.add('hidden');
          continue;
        }
        l.classList.remove('hidden');
        const x = (tmp.x * 0.5 + 0.5) * width;
        const y = (-tmp.y * 0.5 + 0.5) * height;
        l.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
        if (held.length > 0 && !sizes.has(l)) sizes.set(l, [l.offsetWidth, l.offsetHeight]);
        const [w, h] = sizes.get(l) ?? [0, 0];
        l.classList.toggle('yields', held.some((b) => x + w / 2 > b.x0 && x - w / 2 < b.x1 && y > b.y0 && y - h < b.y1));
      }
    },
  };
}
