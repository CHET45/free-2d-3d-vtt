// The 3D placing mode (`setPlacer` of place.ts gives it to the table): the GM puts a group of figurines on the scene with one click: a preview follows the pointer, the click hands
// the feet positions to whoever asked, Shift keeps the mode for another group, Escape leaves nothing behind.

import * as THREE from 'three';
import { baseRadius } from '../../../shared/figure.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Look, Vec3 } from '../../../shared/model.ts';
import type { InputMode } from '../../input-core.ts';
import { clusterOffsets } from '../../table/state/geometry.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { onPlaceHidden, PLACE_TOKEN_MODE, placeTitle, type PlaceRequest } from './place.ts';
import { touchPage } from '../touch-page.ts';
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
/** A preview laid out in longer than this lets a few frames pass before the next. */
const SLOW_MS = 6;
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

/** A figurine of an arrangement does not fall further below its group than this, metres: past a ledge it stays by the others. */
const FALL = 2;
/** Between two that had to give up their own places, metres. */
const APART = 0.6;
/** Tried for a figurine with no floor at its place: as far towards the middle of the group, then round it. */
const BACK = [0.75, 0.5, 0.25];

/**
 * Feet positions of figurines that keep their places among themselves, `offsets` from `centre`: each on the floor near the
 * height it had over the others, a step up or down included. One whose place has no floor (a gap, a ledge, the edge of the
 * scene) comes nearer to the middle, onto a spot nobody took.
 */
export function arrangedOnFloor(
  centre: THREE.Vector3, offsets: readonly Vec3[], groundBelow: (p: THREE.Vector3) => THREE.Vector3 | null,
  snap: (i: number, x: number, z: number) => readonly [number, number] = (_, x, z) => [x, z],
): Vec3[] {
  const probe = new THREE.Vector3();
  const floor = (i: number, dx: number, dy: number, dz: number): Vec3 | null => {
    const [x, z] = snap(i, centre.x + dx, centre.z + dz);
    const at = groundBelow(probe.set(x, centre.y + dy, z));
    return at && at.y >= centre.y + Math.min(0, dy) - FALL ? [at.x, at.y, at.z] : null;
  };
  // those who stand where they should come first: nobody takes a place that is another's
  const taken: Vec3[] = [];
  const spots = offsets.map(([dx, dy, dz], i) => {
    const p = floor(i, dx, dy, dz);
    // cells of another size than they were kept on may bring two into one
    if (!p || taken.some((q) => q.every((v, k) => Math.abs(v - p[k]) < 0.01))) return null;
    taken.push(p);
    return p;
  });
  return spots.map((spot, i) => {
    if (spot) return spot;
    const [dx, , dz] = offsets[i];
    const near = [...BACK.map((k): [number, number] => [dx * k, dz * k]), ...clusterOffsets(3 * offsets.length + 7, SPACING)];
    for (const [x, z] of near) {
      const p = floor(i, x, 0, z);
      if (!p || taken.some((q) => Math.hypot(q[0] - p[0], q[2] - p[2]) < APART)) continue;
      taken.push(p);
      return p;
    }
    return [centre.x, centre.y, centre.z];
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
  const looks = req.figures?.map((f) => f.look) ?? Array.from({ length: count }, () => req.look);
  if (ghost && looks.every((l) => l !== undefined)) {
    const made = looks.map((l) => ghost(l as Look));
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

/** The spot chosen before the figurine (place-here.ts), ringed until it is taken. */
export function ringSpot({ ctx }: Pick<Table, 'ctx'>, p: Vec3): () => void {
  const geometry = new THREE.RingGeometry(0.34, 0.42, 40).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(geometry, material);
  ring.name = 'place-here';
  ring.renderOrder = 2;
  ring.position.set(p[0], p[1] + RING_LIFT, p[2]);
  ctx.scene.add(ring);
  ctx.markDirty();
  return () => {
    ring.removeFromParent();
    geometry.dispose();
    material.dispose();
    ctx.markDirty();
  };
}

/**
 * Enters the 'place-token' mode. One click places the whole group; Shift+click places and keeps the mode; Escape cancels.
 * `at`: they stand there now, without the mode.
 */
export function startPlacing(table: Table, req: PlaceRequest, at?: Vec3): void {
  const { ctx } = table;
  const { figures } = req;
  const count = figures?.length ?? Math.min(LIMITS.tokensPerAdd, Math.max(1, Math.round(req.count) || 1));
  const below = (p: THREE.Vector3) => ctx.groundBelow(p, undefined, { feet: true, shown: true });
  /** One figurine lands in its cell on a map with a grid; a group stands close round the pointer. */
  const inCell = (at: THREE.Vector3 | null): THREE.Vector3 | null => {
    const cell = at && count === 1 ? table.slots.snapSpot?.(req.look ?? null, at.x, at.z) : undefined;
    return at && cell ? at.setX(cell[0]).setZ(cell[1]) : at;
  };
  const spots = (centre: THREE.Vector3): Vec3[] => (figures
    ? arrangedOnFloor(centre, figures.map((g) => g.at), below, (i, x, z) => table.slots.snapSpot?.(figures[i].look ?? null, x, z) ?? [x, z])
    : pointsAround(centre, count, below));
  if (at) {
    void req.commit(spots(inCell(new THREE.Vector3(...at))!));
    return;
  }
  const instruction = (): string => touchPage() ? t`Коснитесь места, куда поставить: ${placeTitle(req)}` : t`Щёлкните по сцене, куда поставить: ${placeTitle(req)}. Shift — поставить ещё. Esc — отмена`;
  const { markers, dispose } = makeMarkers(table, req, count);
  const group = new THREE.Group();
  group.name = 'place-preview';
  group.visible = false;
  for (const m of markers) group.add(m.object);

  const aimed = (x: number, y: number): THREE.Vector3 | null => inCell(ctx.pickGround(x, y, { feet: true }));
  /** A large group in a heavy scene costs many rays: the preview takes no more than a part of the time. */
  let rest = 0;
  /** Where the mouse is, until the next frame moves the preview there. */
  let pointer: { x: number; y: number } | null = null;
  let hinted = performance.now();
  /** The words of the hint as they were said last. */
  let said = '';
  // Each click's commit waits for the one before: a second group of a new NPC must find the first one's character
  let queue: Promise<void> = Promise.resolve();

  const flash = () => {
    hinted = performance.now();
    ctx.ui.flashHint((said = instruction()));
  };

  const layout = (centre: THREE.Vector3 | null): void => {
    group.visible = centre !== null;
    if (!centre) return;
    spots(centre).forEach((p, i) => markers[i].object.position.set(p[0], p[1] + markers[i].lift, p[2]));
  };

  const removeFrame = ctx.addFrame({
    tick: (_dt, time) => {
      if (time - hinted >= HINT_EVERY_MS) flash();
      if (!pointer) return false;
      const began = performance.now();
      if (began < rest) return false;
      const at = pointer;
      pointer = null;
      layout(aimed(at.x, at.y));
      const took = performance.now() - began;
      if (took > SLOW_MS) rest = began + took * 4;
      // ghosts turn to the camera only on drawn frames
      return true;
    },
  });

  const offHidden = onPlaceHidden(flash);
  const mode: InputMode = {
    id: PLACE_TOKEN_MODE,
    bodyClass: 'placing',
    cursor: 'crosshair',
    hover(p) {
      pointer = { x: p.x, y: p.y };
      return { tip: placeTitle(req), cursor: 'crosshair' };
    },
    click(p) {
      const centre = aimed(p.x, p.y);
      if (!centre) {
        ctx.ui.flashHint(NO_GROUND);
        return true;
      }
      const points = spots(centre);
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
      offHidden();
      removeFrame();
      group.removeFromParent();
      dispose();
      // the chip would go on asking for a click that nothing hears any more
      const chip = ctx.ui.hud.querySelector('.hint-chip');
      if (chip && chip.textContent === said) chip.classList.remove('show');
      ctx.markDirty();
    },
  };

  ctx.scene.add(group);
  ctx.input.enter(mode);
  flash();
}
