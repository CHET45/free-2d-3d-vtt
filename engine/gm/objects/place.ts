// Placing a new object: a ghost of its body follows the pointer, a click puts it there. Built like the place mode of
// stage A (engine/gm/table/place-mode.ts) and not on it: Q and E turn the ghost, Shift keeps the mode, a zone is
// sized by a press and a pull, Escape leaves nothing behind.

import type { Id, ObjectBody, Vec3, ZoneArea } from '../../../shared/model.ts';
import type { ObjectInit } from '../../../shared/protocol.ts';
import type { InputMode } from '../../input-core.ts';
import type { ObjectsLayer } from '../../table/objects/types.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { HINT_EVERY_MS, mountPlaceBar, placeHint, refusalText, storedAngle, TURN, TURN_FINE } from './place-core.ts';
import { sizable, sizeGesture } from './zone-place.ts';
import { PLACE_OBJECT_MODE } from '../table/place.ts';
import './library.css';
import './place.css';
import { t } from '../../../shared/i18n.ts';

export { objectsHidden, placeHint, refusalText, setObjectsHidden } from './place-core.ts';

export const PLACE_MODE = PLACE_OBJECT_MODE;
const NO_GROUND = t('Сюда объект не поставить — выберите ровное место');

type Placeable = Extract<ObjectBody, { kind: 'shape' | 'zone' }>;

const mm = (n: number): number => Math.round(n * 1000) / 1000 + 0;

/**
 * Enters the mode 'place-object'. One click places the object, Shift+click places it and keeps the mode, Escape
 * cancels. `init.hidden` true (a hidden item, a copy of a hidden object) ticks «Скрытно» for this placing whatever the
 * device remembers; unticking it then changes this placing only. Resolves when the mode is over and every request
 * has been answered: the id of the last object placed, null when nothing was.
 */
export function placeObject(table: Table, layer: ObjectsLayer, init: Omit<ObjectInit, 'p'>): Promise<Id | null> {
  if (init.body.kind !== 'shape' && init.body.kind !== 'zone') return Promise.resolve(null);
  const body: Placeable = init.body;
  const { ctx, store } = table;
  let ry = init.ry ?? 0;
  const scale = init.s ?? 1;
  const zoneArea = body.kind === 'zone' && sizable(body.area) ? body.area : null;
  const instruction = placeHint(init.name, zoneArea !== null);

  let ghost = layer.ghost(body);
  const pose = (at: Vec3 | null): void => {
    ghost.object.visible = at !== null;
    if (at) ghost.object.position.set(at[0], at[1], at[2]);
    ghost.object.rotation.y = ry;
    ghost.object.scale.setScalar(scale);
  };
  /** Where the ghost stands; null while the pointer is over no ground. */
  let at: Vec3 | null = null;
  pose(null);
  ctx.scene.add(ghost.object);

  const resize = (area: ZoneArea): void => {
    if (body.kind !== 'zone') return;
    ghost.object.removeFromParent();
    ghost.dispose();
    ghost = layer.ghost({ ...body, area });
    pose(at);
    ctx.scene.add(ghost.object);
    ctx.markDirty();
  };

  const bar = mountPlaceBar(ctx.ui.hud, init.name, init.hidden === true);

  const ground = (x: number, y: number): Vec3 | null => {
    const g = ctx.pickGround(x, y);
    return g ? [mm(g.x), mm(g.y), mm(g.z)] : null;
  };

  let pointer: { x: number; y: number } | null = null;
  let hinted = performance.now();
  let over = false;
  let last: Id | null = null;
  // Each placing waits for the one before: a second copy must count the first against the caps
  let queue: Promise<void> = Promise.resolve();
  let resolveDone: (id: Id | null) => void = () => {};
  const done = new Promise<Id | null>((resolve) => {
    resolveDone = resolve;
  });

  const flash = (): void => {
    hinted = performance.now();
    ctx.ui.flashHint(instruction);
  };

  const send = (p: Vec3, area: ZoneArea | null): void => {
    const item: ObjectInit = { ...init, p, ry: storedAngle(ry), hidden: bar.hidden() };
    if (area && body.kind === 'zone') item.body = { ...body, area };
    queue = queue.then(async () => {
      const res = await store.objectSet({ kind: 'add', items: [item] });
      if (res.ok) {
        last = res.ids[0] ?? last;
        table.toast(t`Поставлено: ${item.name}`);
      } else table.toast(refusalText(res, store, [item]));
    });
  };

  const removeFrame = ctx.addFrame({
    tick: (_dt, time) => {
      if (time - hinted >= HINT_EVERY_MS) flash();
      if (!pointer) return false;
      const p = pointer;
      pointer = null;
      at = ground(p.x, p.y);
      pose(at);
      return true;
    },
  });

  const mode: InputMode = {
    id: PLACE_MODE,
    bodyClass: 'placing',
    cursor: 'crosshair',
    hover(p) {
      pointer = { x: p.x, y: p.y };
      return { tip: init.name, cursor: 'crosshair' };
    },
    down(p) {
      if (!zoneArea) return null;
      const centre = ground(p.x, p.y);
      if (!centre) return null;
      at = centre;
      pose(at);
      return sizeGesture({
        centre,
        area: zoneArea,
        ry: () => ry,
        ground,
        show: resize,
        done: (area, shift) => {
          if (over) return;
          if (area) send(centre, area);
          if (area && !shift) ctx.input.leave(PLACE_MODE);
          else resize(zoneArea);
        },
      });
    },
    click(p) {
      const spot = ground(p.x, p.y);
      if (!spot) {
        ctx.ui.flashHint(NO_GROUND);
        return true;
      }
      send(spot, null);
      if (!p.shift) ctx.input.leave(PLACE_MODE);
      return true;
    },
    key(k) {
      if (k.code !== 'KeyQ' && k.code !== 'KeyE') return false;
      // rounded only when sent, so that eight presses of 45° come back to where they started
      ry = (ry + (k.shift ? TURN_FINE : TURN) * (k.code === 'KeyQ' ? 1 : -1)) % (2 * Math.PI);
      pose(at);
      ctx.markDirty();
      return true;
    },
    exit() {
      over = true;
      removeFrame();
      ghost.object.removeFromParent();
      ghost.dispose();
      bar.dispose();
      // the chip would go on asking for a click that nothing hears any more
      const chip = ctx.ui.hud.querySelector('.hint-chip');
      if (chip && chip.textContent === instruction) chip.classList.remove('show');
      ctx.markDirty();
      void queue.then(() => resolveDone(last));
    },
  };

  ctx.input.enter(mode);
  flash();
  return done;
}
