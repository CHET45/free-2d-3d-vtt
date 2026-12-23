// The map's picture on the slab and the lines of its grid.

import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import { trackLoad } from '../loading/track.ts';
import type { ScenePage } from '../../shared/map2d.ts';
import { FLOOR } from './scene.ts';
import { t } from '../../shared/i18n.ts';

/** The lines lie over the picture, under the fog (fog.ts), metres. */
const GRID_Y = 0.006;

/** Lays the picture on the slab; without it the slab stays plain and the page says so. */
export async function layPicture(ctx: AppContext, page: ScenePage): Promise<void> {
  const floor = ctx.scene.getObjectByName(FLOOR) as THREE.Mesh | undefined;
  const material = (floor?.material as THREE.MeshStandardMaterial[] | undefined)?.[2];
  if (!material) return;
  try {
    const map = await trackLoad(new THREE.TextureLoader().loadAsync(page.image));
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

export function makeGrid(ctx: AppContext, page: ScenePage): THREE.LineSegments {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(gridLines(page.map.grid, page.size.w, page.size.h), 3));
  const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false, toneMapped: false }));
  lines.name = 'map-grid';
  lines.visible = page.map.grid.show;
  ctx.scene.add(lines);
  return lines;
}
