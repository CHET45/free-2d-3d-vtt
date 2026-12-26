// The 3D scene made of a flat map: a slab with the map's picture on it, the map's places and the camera's views. The
// rest is the server's to say and comes with the table (attach.ts): the walls, the doors, the fog and the floors above.

import * as THREE from 'three';
import type { SceneDef } from '../scene.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { t } from '../../shared/i18n.ts';

/** The name of the slab's mesh; its second material is the picture. */
export const FLOOR = 'map-floor';
/** Where the camera looks at a place, metres over its floor, and from where. */
export const PLACE_RISE = 0.3;
export const PLACE_VIEW: [number, number, number] = [0, 6, 5];
/** The slab's thickness, metres. */
const SLAB = 0.3;
/** Around the map there is nothing: the dark the flat page has there. */
const AROUND = 0x14181b;
/** The camera of the first view looks down this steeply, degrees. */
const TILT = 54;
/** Half the camera's angle, up and across, on a wide screen (world/camera.ts: 40° up). */
const HALF_UP = Math.tan(THREE.MathUtils.degToRad(20));
const HALF_ACROSS = HALF_UP * 1.55;

/** So far off its middle, `TILT` steeply, the camera sees every corner of a box `tall` high. */
function boxInSight(w: number, h: number, tall: number, tilt: number): number {
  let far = 0;
  for (const y of [-tall / 2, tall / 2]) {
    for (const z of [-h / 2, h / 2]) {
      const near = y * Math.sin(tilt) + z * Math.cos(tilt);
      far = Math.max(far, near + Math.abs(y * Math.cos(tilt) - z * Math.sin(tilt)) / HALF_UP, near + w / 2 / HALF_ACROSS);
    }
  }
  return far;
}

/** The first views of a scene `w` metres across, `h` deep and `tall` high (a map is flat) that starts at the world's zero: the whole of it from the front and from above. */
export function viewsOver(w: number, h: number, tall = 0): SceneDef['views'] {
  const middle: [number, number, number] = [w / 2, tall / 2, h / 2];
  const tilt = THREE.MathUtils.degToRad(TILT);
  const flat = Math.max((h * Math.sin(tilt)) / 2 / HALF_UP + (h * Math.cos(tilt)) / 2, w / 2 / HALF_ACROSS + (h * Math.cos(tilt)) / 4);
  const far = Math.max(flat, tall > 0 ? boxInSight(w, h, tall, tilt) : 0) * 1.06;
  const holds = { min: [0, 0, 0], max: [w, tall, h] } satisfies SceneDef['bounds'];
  const above = Math.max(h / 2 / HALF_UP, w / 2 / HALF_ACROSS) * 1.08;
  return [
    { id: 'overview', label: t('Общий план'), position: [w / 2, tall / 2 + far * Math.sin(tilt), h / 2 + far * Math.cos(tilt)], target: middle, holds },
    { id: 'above', label: t('Сверху'), tip: t('Прямо сверху, как на плоской карте'), position: [w / 2, tall + above, h / 2 + above * 0.01], target: middle, holds },
  ];
}

export function sceneOfMap(page: ScenePage): SceneDef {
  const { w, h } = page.size;
  return {
    title: page.meta.title,
    ...(page.meta.subtitle ? { subtitle: page.meta.subtitle } : {}),
    flat: true,
    lighting: 'day',
    sky: AROUND,
    fog: null,
    views: viewsOver(w, h),
    bounds: { min: [0, -0.5, 0], max: [w, 8, h] },
    shadow: { radius: Math.hypot(w, h) / 2 + 2, center: [w / 2, 0, h / 2] },
    build(b) {
      const edge = new THREE.MeshStandardMaterial({ color: 0x23282c, roughness: 1 });
      const picture = new THREE.MeshStandardMaterial({ color: 0x2b3135, roughness: 1 });
      const floor = new THREE.Mesh(new THREE.BoxGeometry(w, SLAB, h), [edge, edge, picture, edge, edge, edge]);
      floor.name = FLOOR;
      floor.position.set(w / 2, -SLAB / 2, h / 2);
      floor.receiveShadow = true;
      b.level().add(floor);
      const [x, z] = page.map.entry ?? [w / 2, h / 2];
      b.spawn(x, 0, z);
      for (const p of page.map.places) {
        b.place({ id: p.id, name: p.name, note: p.note, at: [p.at[0], PLACE_RISE, p.at[1]], view: PLACE_VIEW }, p.gm);
      }
    },
  };
}
