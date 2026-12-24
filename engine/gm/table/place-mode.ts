// The 3D placing mode (`setPlacer` of place.ts gives it to the table): the GM puts a group of figurines on the scene with one click: a preview follows the pointer, the click hands
// the feet positions to whoever asked, Shift keeps the mode for another group, Escape leaves nothing behind.

import * as THREE from 'three';
import { baseRadius } from '../../../shared/figure.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Look, Vec3 } from '../../../shared/model.ts';
import type { InputMode } from '../../input-core.ts';
import { clusterOffsets } from '../../table/state/geometry.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { PLACE_TOKEN_MODE, type PlaceRequest } from './place.ts';
import { t } from '../../../shared/i18n.ts';

// the client-neutral part moved to place.ts; these stay importable from here for the 3D layers and the tests
export { PLACE_TOKEN_MODE, groupTitle, placeHidden, setPlaceHidden } from './place.ts';
export type { PlaceRequest } from './place.ts';

/** Distance between the centres of two figurines of a group, metres. */
const SPACING = 0.9;
/** A flat ring lies this far above the floor, so that the floor does not cover it. */
const RING_LIFT = 0.02;
/** The hint chip fades after 6 s; shown again sooner, it stays up while the mode lasts. */
const HINT_EVERY_MS = 4_000;
const NO_GROUND = t('Сюда фигурку не поставить — выберите ровное место.');

/**
 * Feet positions of a group around `centre`: the cluster of `count` spots `SPACING` apart, each dropped onto the
 * ground below it; a spot with no ground under it (a gap, a ledge) takes the centre instead.
 */
export function pointsAround(centre: THREE.Vector3, count: number, groundBelow: (p: THREE.Vector3) => THREE.Vector3 | null): Vec3[] {
  const probe = new THREE.Vector3();
  return clusterOffsets(count, SPACING).map(([dx, dz]) => {
    const at = groundBelow(probe.set(centre.x + dx, centre.y, centre.z + dz)) ?? centre;
    return [at.x, at.y, at.z];
  });
}

interface Marker {
  object: THREE.Object3D;
  /** Rings lie on the floor; a ghost stands on it. */
  lift: number;
}

/** One preview per figurine: the token layer's ghosts when the slot is filled and the look is known, else flat rings. */
function makeMarkers(table: Table, req: PlaceRequest, count: number): { markers: Marker[]; dispose(): void } {
  const ghost = table.slots.placeGhost;
  if (ghost && req.look) {
    const made = Array.from({ length: count }, () => ghost(req.look as Look));
    return {
      markers: made.map((g) => ({ object: g.object as THREE.Object3D, lift: 0 })),
      dispose: () => made.forEach((g) => g.dispose()),
    };
  }
  const r = req.look ? baseRadius(req.look) : 0.3;
  const geometry = new THREE.RingGeometry(r * 0.8, r * 1.05, 40).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color: req.color, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide,
  });
  const markers = Array.from({ length: count }, () => {
    const ring = new THREE.Mesh(geometry, material);
    ring.renderOrder = 2;
    return { object: ring, lift: RING_LIFT };
  });
  return {
    markers,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** Enters the 'place-token' mode. One click places the whole group; Shift+click places and keeps the mode; Escape cancels. */
export function startPlacing(table: Table, req: PlaceRequest): void {
  const { ctx } = table;
  const count = Math.min(LIMITS.tokensPerAdd, Math.max(1, Math.round(req.count) || 1));
  const instruction = t`Щёлкните по сцене, куда поставить: ${req.title}. Shift — поставить ещё. Esc — отмена`;
  const { markers, dispose } = makeMarkers(table, req, count);
  const group = new THREE.Group();
  group.name = 'place-preview';
  group.visible = false;
  for (const m of markers) group.add(m.object);

  const below = (p: THREE.Vector3) => ctx.groundBelow(p, undefined, { feet: true, shown: true });
  /** One figurine lands in its cell on a map with a grid; a group stands close round the pointer. */
  const aimed = (x: number, y: number): THREE.Vector3 | null => {
    const at = ctx.pickGround(x, y, { feet: true });
    const cell = at && count === 1 ? table.slots.snapSpot?.(req.look ?? null, at.x, at.z) : undefined;
    return at && cell ? at.setX(cell[0]).setZ(cell[1]) : at;
  };
  /** Where the mouse is, until the next frame moves the preview there. */
  let pointer: { x: number; y: number } | null = null;
  let hinted = performance.now();
  // Each click's commit waits for the one before: a second group of a new NPC must find the first one's character
  let queue: Promise<void> = Promise.resolve();

  const flash = () => {
    hinted = performance.now();
    ctx.ui.flashHint(instruction);
  };

  const layout = (centre: THREE.Vector3 | null): void => {
    group.visible = centre !== null;
    if (!centre) return;
    pointsAround(centre, count, below).forEach((p, i) => markers[i].object.position.set(p[0], p[1] + markers[i].lift, p[2]));
  };

  const removeFrame = ctx.addFrame({
    tick: (_dt, time) => {
      if (time - hinted >= HINT_EVERY_MS) flash();
      if (!pointer) return false;
      const at = pointer;
      pointer = null;
      layout(aimed(at.x, at.y));
      // ghosts turn to the camera only on drawn frames
      return true;
    },
  });

  const mode: InputMode = {
    id: PLACE_TOKEN_MODE,
    bodyClass: 'placing',
    cursor: 'crosshair',
    hover(p) {
      pointer = { x: p.x, y: p.y };
      return { tip: req.title, cursor: 'crosshair' };
    },
    click(p) {
      const centre = aimed(p.x, p.y);
      if (!centre) {
        ctx.ui.flashHint(NO_GROUND);
        return true;
      }
      const points = pointsAround(centre, count, below);
      queue = queue
        .then(() => req.commit(points))
        .catch((err: unknown) => {
          // the next group still goes out; the failure is reported like any uncaught one
          queueMicrotask(() => {
            throw err;
          });
        });
      if (!p.shift) ctx.input.leave(PLACE_TOKEN_MODE);
      return true;
    },
    exit() {
      removeFrame();
      group.removeFromParent();
      dispose();
      // the chip would go on asking for a click that nothing hears any more
      const chip = ctx.ui.hud.querySelector('.hint-chip');
      if (chip && chip.textContent === instruction) chip.classList.remove('show');
      ctx.markDirty();
    },
  };

  ctx.scene.add(group);
  ctx.input.enter(mode);
  flash();
}
