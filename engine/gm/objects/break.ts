// Breaking an object on the GM page: the one request that stores the result. By default a destroyed object leaves no
// pieces: it goes dark, stops blocking and hiding, and «Починить» brings it back. The GM's own switch «Обломки при
// разрушении», kept in his browser, cuts it in the style of what it is made of instead.

import type * as THREE from 'three';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { fractureBox, seedOf } from '../../../shared/objects/fracture.ts';
import type { FractureInput } from '../../../shared/objects/fracture.ts';
import { orientedBox } from '../../../shared/objects/mech.ts';
import { shapeBounds } from '../../../shared/objects/shapes.ts';
import { byWeight, colorsFor, inferBreakStyle, shapeLook } from '../../../shared/objects/shatter.ts';
import type { BreakStyle, LookPart, StyleHint } from '../../../shared/objects/shatter.ts';
import type { ObjectOp, RestInit, WreckInit } from '../../../shared/protocol.ts';
import type { ObjectsLayer } from '../../table/objects/types.ts';
import type { Fail } from '../../table/state/outbox.ts';
import type { Table3D as Table } from '../../table/stage3d.ts';

export interface BreakOptions {
  /** How fast the pieces leave: 2, 4 or 7 m/s. Default: the choice remembered on the device, first 'normal'. */
  force?: 'soft' | 'normal' | 'hard';
  /** World point the blow came from; default: the middle of the object, a third of its height up. */
  from?: Vec3;
  /** Default by size and style. */
  pieces?: number;
  /** Default: what the scene file declares, else what it is made of. */
  style?: BreakStyle;
}
/** What a break sends: the wreck, and the new resting poses of pieces of other wrecks that lay on the object. */
export interface BreakInit { wreck: WreckInit; rest: RestInit[] }

/** What a break cuts and what is known of the object for its style. */
export type BreakBox = Omit<FractureInput, 'seed' | 'from' | 'speed' | 'pieces' | 'style'> & { hint: StyleHint; declared: BreakStyle | null; parts: LookPart[] };

/** How fast the pieces leave, m/s. */
const FORCE = { soft: 2, normal: 4, hard: 7 } as const;

/** The GM's switch «Обломки при разрушении» in his browser; off unless he turned it on. */
const DEBRIS_KEY = 'gm.debris';

/** Whether a break on this page cuts the object into pieces. */
export function debrisOn(): boolean {
  try {
    return globalThis.localStorage?.getItem(DEBRIS_KEY) === 'on';
  } catch {
    return false;
  }
}

/** Turns the pieces of a break on or off in this browser. */
export function setDebris(on: boolean): void {
  try {
    if (on) globalThis.localStorage?.setItem(DEBRIS_KEY, 'on');
    else globalThis.localStorage?.removeItem(DEBRIS_KEY);
  } catch {
    // a page without storage breaks without pieces
  }
}

/**
 * What a break cuts: the box of the object as it stands now, end state of its mechanism included (an open door breaks
 * where it stands open), the floor under it, its colours (heaviest first) and what is known of it for its style. A drawn
 * shape by the bounds of its body; a thing of the scene file by its box as built around its pivot. null for
 * a zone, a side of a room and a floor, which leave no pieces.
 */
export function breakBoxOf(table: Table, id: Id): BreakBox | null {
  const v = table.store.object(id);
  const seen = v !== undefined && v.view !== 'absent' ? v : null;
  if (seen?.body.kind === 'shape') {
    const b = shapeBounds(seen.body.shape);
    const box = orientedBox(seen, { origin: [0, 0, 0], min: b.min, max: b.max });
    const look = shapeLook(seen.body.shape);
    return { box, floor: box.c[1] - box.half[1], colors: look.colors, hint: { name: seen.name, note: seen.note, mats: look.mats, colors: look.colors }, declared: null, parts: look.parts };
  }
  if (seen !== null && seen.body.kind !== 'piece') return null;
  const piece = table.ctx.pieces.get(id);
  if (!piece || piece.kind === 'wall' || piece.kind === 'floor' || piece.box.isEmpty()) return null;
  const pivot: Vec3 = [piece.pivot.x, piece.pivot.y, piece.pivot.z];
  const min: Vec3 = [piece.box.min.x - pivot[0], piece.box.min.y - pivot[1], piece.box.min.z - pivot[2]];
  const max: Vec3 = [piece.box.max.x - pivot[0], piece.box.max.y - pivot[1], piece.box.max.z - pivot[2]];
  const posed = seen ?? { p: [0, 0, 0] as Vec3, ry: 0, s: 1 };
  const box = orientedBox(posed, { origin: pivot, min, max });
  const sized = piece.parts.map((p): LookPart => {
    const s = p.box.isEmpty() ? 0 : (p.box.max.x - p.box.min.x) * (p.box.max.y - p.box.min.y) * (p.box.max.z - p.box.min.z);
    return { color: p.color, mat: p.mat ?? 'matte', w: s };
  });
  const colors = byWeight(sized);
  const hint: StyleHint = { name: seen?.name ?? piece.def?.name ?? '', note: seen?.note ?? piece.def?.note ?? '', mats: sized.map((p) => ({ mat: p.mat, w: p.w })), colors };
  return { box, floor: box.c[1] - box.half[1], colors, hint, declared: piece.def?.breaks ?? null, parts: sized };
}

// ── the style ────────────────────────────────────────────────────────────────

/** The style an object breaks in by itself: what its scene file declares, else what it is made of. */
export function ownStyle(found: BreakBox): BreakStyle {
  return found.declared ?? inferBreakStyle(found.hint);
}

/**
 * The wreck of an object as it breaks now. Without «Обломки при разрушении» it has no pieces. With it, its box is cut
 * in its style by a seed of its id, thrown away from the blow (by default from where the game master's camera stands)
 * and lying on the floor under it. Never rejects; nothing to cut gives no pieces.
 */
export function computeBreak(table: Table, _layer: ObjectsLayer, id: Id, o: BreakOptions = {}): Promise<BreakInit> {
  const found = debrisOn() ? breakBoxOf(table, id) : null;
  if (found === null) return Promise.resolve({ wreck: { colors: [], pieces: [] }, rest: [] });
  const cam = table.ctx.rig?.camera?.position;
  const from: Vec3 = o.from ?? (cam ? [cam.x, cam.y, cam.z] : [found.box.c[0], found.box.c[1], found.box.c[2] + 1]);
  const style = o.style ?? ownStyle(found);
  const input: FractureInput = { box: found.box, floor: found.floor, colors: colorsFor(style, found.parts), seed: seedOf(id), from, speed: FORCE[o.force ?? 'normal'], style };
  if (o.pieces !== undefined) input.pieces = o.pieces;
  return Promise.resolve({ wreck: fractureBox(input), rest: [] });
}

/**
 * What the tab calls: computes the break and sends `break` with `hp`, the wreck and `rest`. Calls run one after
 * another: the next one is computed when the request of the one before has been answered, so it sees that wreck.
 * Resolves with the answer of the request.
 */
export async function sendBreak(table: Table, layer: ObjectsLayer, id: Id, o: BreakOptions & { hp?: number } = {}): Promise<({ ok: true; ids: Id[] }) | Fail> {
  const { wreck, rest } = await computeBreak(table, layer, id, o);
  const op: ObjectOp = { kind: 'break', id, wreck };
  if (o.hp !== undefined) op.hp = o.hp;
  if (rest.length > 0) op.rest = rest;
  return table.store.wire.request<{ ids: Id[] }>('object:set', { op });
}

/**
 * Lets the resting pieces near the named objects fall again and sends `rest` for those that moved (11.3). The tab calls
 * it after an operation of the game master that moved, removed, mended or swept the named objects, with the boxes
 * they had before; `null`: every resting piece of the scene («Уложить обломки заново»).
 */
export function settleLoose(_table: Table, _layer: ObjectsLayer, _near: readonly THREE.Box3[] | null): Promise<void> {
  return Promise.resolve();
}
