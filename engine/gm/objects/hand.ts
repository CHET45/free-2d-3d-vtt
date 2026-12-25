// The GM's aim for a thing in hand (shared/objects/throw.ts): «Отдать» — a click on a figurine puts the thing into its
// hand; «Положить» — a click on the ground puts it there; «Бросить» — the arc from where the thing is to the figurine or
// the ground point under the pointer is drawn with its distance, and a click throws it. One request each, journaled by
// the server; Escape leaves the thing as it is.

import * as THREE from 'three';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, ObjectsFile, SceneObject, Token, Vec3 } from '../../../shared/model.ts';
import { flightMetres, flightPoints, ownBox, throwTo } from '../../../shared/objects/throw.ts';
import type { ThrowTarget } from '../../../shared/objects/throw.ts';
import { turnY } from '../../../shared/objects/motion.ts';
import type { ObjectOp } from '../../../shared/protocol.ts';
import { formatDistance } from '../../../shared/units.ts';
import type { InputMode, Pointer } from '../../input-core.ts';
import { pageFrames } from '../../table/objects/carrying.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';
import { tokenLayer } from '../../table/tokens/attach.ts';
import { errorText } from '../../table/ui/errors.ts';
import { landingOf } from './landing.ts';
import { touchPage } from '../touch-page.ts';
import { t } from '../../../shared/i18n.ts';

export type HandHow = 'give' | 'place' | 'throw';
/** The input mode of the aim. */
export const HAND_MODE = 'object-hand';
/** Points along a drawn arc. */
const SEGMENTS = 32;
const RING_LIFT = 0.02;

/** What the pointer aims at: a figurine, or a point on the ground; null over nothing. */
type Aim = { token: Id; name: string } | { at: Vec3 } | null;

/** The name a figurine is called by on the GM's page. */
function tokenName(table: Table, id: Id): string {
  const tok = table.store.token(id);
  return tok?.label ?? table.store.charOf(id)?.name ?? t('фигурка');
}

/**
 * The flight a throw of `id` at `target` would make now, as the server would make it (the same shared rule over what
 * the page holds), with the way of the thing's middle and the straight distance; null when it cannot be computed.
 */
export function previewThrow(table: Table, id: Id, target: ThrowTarget): { points: Vec3[]; metres: number } | null {
  const { store } = table;
  const objects = store.objects().filter((v) => v.view === 'gm') as unknown as SceneObject[];
  const file: ObjectsFile = { scene: '', block: true, seq: 0, objects, undo: [], redo: [] };
  const src = pageFrames(table.ctx);
  const r = throwTo(file, store.tokens() as unknown as Token[], id, target, table.clock.now(), src, {});
  const o = objects.find((x) => x.id === id);
  const box = o === undefined ? null : ownBox(o, src);
  if (r === null || r === 'same' || o === undefined || box === null) return null;
  // the record's way plus the middle of its box, turned as it lands
  const mid = turnY([0, 1, 2].map((i) => (o.s * (box.min[i] + box.max[i])) / 2) as Vec3, r.motion.to.ry);
  const points = flightPoints(r.motion, SEGMENTS).map((p) => [p[0] + box.origin[0] + mid[0], p[1] + box.origin[1] + mid[1], p[2] + box.origin[2] + mid[2]] as Vec3);
  return { points, metres: flightMetres(r.motion) };
}

/** Enters the aim of `how` for the object `id`; one click sends the request, Escape cancels. */
export function startHand(table: Table, id: Id, how: HandHow): void {
  const { ctx, store } = table;
  const name = (() => {
    const v = store.object(id);
    return v !== undefined && v.view === 'gm' ? v.name : t('предмет');
  })();
  const instruction = (touchPage() ? {
    give: t`Коснитесь фигурки, которой отдать «${name}»`,
    place: t`Коснитесь пола, куда положить «${name}»`,
    throw: t`Коснитесь фигурки или пола, куда бросить «${name}»`,
  } : {
    give: t`Щёлкните по фигурке, которой отдать «${name}». Esc — отмена`,
    place: t`Щёлкните по полу, куда положить «${name}». Esc — отмена`,
    throw: t`Щёлкните по фигурке или по полу, куда бросить «${name}». Esc — отмена`,
  })[how];

  const ringGeometry = new THREE.RingGeometry(0.18, 0.26, 32).rotateX(-Math.PI / 2);
  const ringMaterial = new THREE.MeshBasicMaterial({ color: 0xffcc33, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(ringGeometry, ringMaterial);
  ring.name = 'object-hand-ring';
  ring.renderOrder = 3;
  ring.visible = false;
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEGMENTS + 1) * 3), 3));
  const lineMaterial = new THREE.LineBasicMaterial({ color: 0xffcc33, transparent: true, opacity: 0.95, depthTest: false });
  const line = new THREE.Line(lineGeometry, lineMaterial);
  line.name = 'object-hand-arc';
  line.renderOrder = 3;
  line.frustumCulled = false;
  line.visible = false;

  const aimAt = (p: Pointer): Aim => {
    const token = tokenLayer(ctx)?.manager.pick(p.x, p.y) ?? null;
    if (token !== null && how !== 'place') return { token, name: tokenName(table, token) };
    if (how === 'give') return null;
    const g = ctx.pickGround(p.x, p.y);
    return g === null ? null : { at: landingOf(table, id, [g.x, g.y, g.z]) };
  };

  /** Shows what a click would do; the tip under the pointer. */
  const show = (aim: Aim): string => {
    line.visible = false;
    ring.visible = false;
    if (aim !== null && 'at' in aim) {
      ring.position.set(aim.at[0], aim.at[1] + RING_LIFT, aim.at[2]);
      ring.visible = true;
    }
    if (how === 'give') return aim !== null && 'token' in aim ? t`Отдать: ${aim.name}` : t('Наведите на фигурку');
    if (how === 'place') return aim === null ? t('Наведите на пол') : t('Положить сюда');
    if (aim === null) return t('Наведите на фигурку или на пол');
    const flight = previewThrow(table, id, 'token' in aim ? { token: aim.token } : { at: aim.at });
    if (flight === null) return t('Бросить нельзя');
    const pos = lineGeometry.getAttribute('position') as THREE.BufferAttribute;
    flight.points.forEach((q, i) => pos.setXYZ(i, q[0], q[1], q[2]));
    pos.needsUpdate = true;
    lineGeometry.computeBoundingSphere();
    line.visible = true;
    const to = 'token' in aim ? ` → ${aim.name}` : '';
    const far = flight.metres > LIMITS.throwMetres ? t` — дальше ${LIMITS.throwMetres} м, не бросить` : '';
    return t`Бросок${to}: ${formatDistance(flight.metres)}${far}`;
  };

  const opOf = (aim: Aim): ObjectOp | null => {
    if (aim === null) return null;
    if (how === 'give') return 'token' in aim ? { kind: 'give', id, to: aim.token } : null;
    if (how === 'place') return 'at' in aim ? { kind: 'place', id, at: aim.at } : null;
    return 'token' in aim ? { kind: 'throw', id, to: aim.token } : { kind: 'throw', id, at: aim.at };
  };

  const mode: InputMode = {
    id: HAND_MODE,
    bodyClass: 'placing',
    cursor: 'crosshair',
    hover(p) {
      const tip = show(aimAt(p));
      ctx.markDirty();
      return { tip, cursor: 'crosshair' };
    },
    click(p) {
      const op = opOf(aimAt(p));
      if (op === null) {
        ctx.ui.flashHint(instruction);
        return true;
      }
      ctx.input.leave(HAND_MODE);
      void store.objectSet(op).then((res) => {
        if (!res.ok) table.toast(res.code === 'not-found' ? t('Этого объекта уже нет') : t`Не получилось: ${errorText(res)}`);
      });
      return true;
    },
    exit() {
      ring.removeFromParent();
      line.removeFromParent();
      ringGeometry.dispose();
      ringMaterial.dispose();
      lineGeometry.dispose();
      lineMaterial.dispose();
      const chip = ctx.ui.hud.querySelector('.hint-chip');
      if (chip && chip.textContent === instruction) chip.classList.remove('show');
      ctx.markDirty();
    },
  };

  ctx.scene.add(ring, line);
  ctx.input.enter(mode);
  ctx.ui.flashHint(instruction);
}
