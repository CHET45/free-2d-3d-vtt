// The map's picture on the slab and the lines of its grid.

import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import { trackLoad } from '../loading/track.ts';
import { smallOf, type FloorPicture, type ScenePage } from '../../shared/map2d.ts';
import { overFloor, type Drawn } from './outline.ts';
import { FLOOR } from './scene.ts';
import { t } from '../../shared/i18n.ts';

/** The lines lie over the picture, under the fog (fog.ts), metres. */
const GRID_Y = 0.006;
/** How finely a line of an upper floor's grid looks for where the floor ends, metres. */
const LOOK = 0.08;

/** The texture of a floor's picture: of its smaller copy, or of the picture itself when the copy is gone from the folder meanwhile. */
export const textureOf = (p: Pick<FloorPicture, 'image' | 'small'>): Promise<THREE.Texture> =>
  new THREE.TextureLoader().loadAsync(smallOf(p)).catch((e: unknown) => (p.small === undefined ? Promise.reject(e) : new THREE.TextureLoader().loadAsync(p.image)));

/** Lays the picture on the slab; without it the slab stays plain and the page says so. */
export async function layPicture(ctx: AppContext, page: ScenePage): Promise<void> {
  const floor = ctx.scene.getObjectByName(FLOOR) as THREE.Mesh | undefined;
  const material = (floor?.material as THREE.MeshStandardMaterial[] | undefined)?.[2];
  if (!material) return;
  try {
    const map = await trackLoad(textureOf(page));
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = Math.min(8, ctx.renderer.capabilities.getMaxAnisotropy());
    material.map = map;
    material.color.set(0xffffff);
    material.needsUpdate = true;
    ctx.markDirty();
  } catch (e) {
    console.error('map picture', e);
    ctx.ui.flashHint(t('Картинка карты не загрузилась. Обновите страницу.'));
  }
}

/** The ends of the grid's lines, `x, y, z` each. */
export function gridLines(grid: ScenePage['map']['grid'], w: number, h: number): number[] {
  const out: number[] = [];
  const step = grid.step;
  const first = (off: number): number => off + Math.ceil(-off / step - 1e-9) * step;
  for (let x = first(grid.offset[0]); x <= w + 1e-6; x += step) out.push(x, GRID_Y, 0, x, GRID_Y, h);
  for (let z = first(grid.offset[1]); z <= h + 1e-6; z += step) out.push(0, GRID_Y, z, w, GRID_Y, z);
  return out;
}

/** `floor`: of an upper floor, over what is drawn of it alone. */
export function makeGrid(ctx: AppContext, page: ScenePage, floor?: { parent: THREE.Object3D; drawn: Drawn }): THREE.LineSegments {
  const g = new THREE.BufferGeometry();
  let ends = gridLines(page.map.grid, page.size.w, page.size.h);
  if (floor) {
    const whole = ends;
    ends = [];
    for (let i = 0; i < whole.length; i += 6) {
      for (const [a, b] of overFloor(floor.drawn, [whole[i], whole[i + 2]], [whole[i + 3], whole[i + 5]], LOOK)) ends.push(a[0], GRID_Y, a[1], b[0], GRID_Y, b[1]);
    }
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(ends, 3));
  const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false, toneMapped: false }));
  lines.name = 'map-grid';
  lines.visible = page.map.grid.show;
  (floor?.parent ?? ctx.scene).add(lines);
  return lines;
}
