// The GM puts a figurine on any surface it can see: a wall, a ceiling, a beam. A ring laid on the face under the
// pointer shows where; the click moves the figurine there with the face's normal as its up. No path: it is there at
// once on every screen (the glide of a move). Escape leaves it where it was.

import * as THREE from 'three';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { UP, onFloor, unitUp } from '../../../shared/surface.ts';
import type { InputMode } from '../../input-core.ts';
import { layOn } from '../../table/tokens/math.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { touchPage } from '../touch-page.ts';
import { t } from '../../../shared/i18n.ts';

/** The input mode of placing on a surface; the tools menu's row «На стену» shows it (tools.ts). */
export const PLACE_SURFACE_MODE = 'place-surface';
/** The ring lies this far off the face, metres. */
const RING_LIFT = 0.02;
const HINT_EVERY_MS = 4_000;
const NO_FACE = t('Здесь нет поверхности — щёлкните по стене, потолку или полу.');

/**
 * Where a click on a face puts a figurine: the point, and the face's unit normal turned to the camera (a double-sided
 * wall may be hit from the back of its geometry). A floor or a slope a figurine stands on gives +Y: there it stands
 * upright as on any floor. Null for a face without a direction.
 */
export function surfaceSpot(point: readonly number[], normal: readonly number[], camera: readonly number[]): { p: Vec3; up: Vec3 } | null {
  const n = unitUp(normal);
  if (n === null) return null;
  const toFace = [point[0] - camera[0], point[1] - camera[1], point[2] - camera[2]];
  const facing = n[0] * toFace[0] + n[1] * toFace[1] + n[2] * toFace[2];
  const up: Vec3 = facing > 0 ? [-n[0] + 0, -n[1] + 0, -n[2] + 0] : n;
  return { p: [point[0], point[1], point[2]], up: onFloor(up) ? [UP[0], UP[1], UP[2]] : up };
}

/** Enters the mode for one figurine of the table; one click puts it, Escape cancels. */
export function startSurfacePlacing(table: Table, tokenId: Id, title: string, radius: number, color: string): void {
  const { ctx, store } = table;
  const instruction = touchPage() ? t`Коснитесь стены, потолка или пола, куда поставить: ${title}` : t`Щёлкните по стене, потолку или полу, куда поставить: ${title}. Esc — отмена`;
  const geometry = new THREE.RingGeometry(radius * 0.8, radius * 1.1, 40).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(geometry, material);
  ring.name = 'place-surface-preview';
  ring.renderOrder = 2;
  ring.visible = false;

  let pointer: { x: number; y: number } | null = null;
  let hinted = performance.now();
  const flash = () => {
    hinted = performance.now();
    ctx.ui.flashHint(instruction);
  };

  const spotAt = (x: number, y: number) => {
    const face = ctx.pickFace(x, y);
    if (!face) return null;
    const cam = ctx.rig.camera.position;
    return surfaceSpot(face.point.toArray(), face.normal.toArray(), [cam.x, cam.y, cam.z]);
  };

  const removeFrame = ctx.addFrame({
    tick: (_dt, time) => {
      if (time - hinted >= HINT_EVERY_MS) flash();
      if (!pointer) return false;
      const at = pointer;
      pointer = null;
      const spot = spotAt(at.x, at.y);
      ring.visible = spot !== null;
      if (spot) {
        const laid = layOn(spot.p, spot.up, RING_LIFT);
        ring.position.fromArray(laid.p);
        ring.quaternion.fromArray(laid.q);
      }
      return true;
    },
  });

  const mode: InputMode = {
    id: PLACE_SURFACE_MODE,
    bodyClass: 'placing',
    cursor: 'crosshair',
    hover(p) {
      pointer = { x: p.x, y: p.y };
      return { tip: title, cursor: 'crosshair' };
    },
    click(p) {
      const spot = spotAt(p.x, p.y);
      const token = store.token(tokenId);
      if (!token) {
        ctx.input.leave(PLACE_SURFACE_MODE);
        return true;
      }
      if (!spot) {
        ctx.ui.flashHint(NO_FACE);
        return true;
      }
      // the facing stays; the surface is said always, a floor as +Y
      store.drop(tokenId, spot.p, token.ry, spot.up);
      ctx.input.leave(PLACE_SURFACE_MODE);
      return true;
    },
    exit() {
      removeFrame();
      ring.removeFromParent();
      geometry.dispose();
      material.dispose();
      const chip = ctx.ui.hud.querySelector('.hint-chip');
      if (chip && chip.textContent === instruction) chip.classList.remove('show');
      ctx.markDirty();
    },
  };

  ctx.scene.add(ring);
  ctx.input.enter(mode);
  flash();
}
