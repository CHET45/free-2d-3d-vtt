// The GM's fog of a scene drawn by hand (shared/mask.ts): the file campaign/masks/<scene>.json and the request mask:set.

import { isPlainObject } from '../checkers.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import { maskIssue } from '../mask.ts';
import type { MaskAction, MaskFile, MaskOp } from '../mask.ts';
import type { Vec2 } from '../model.ts';
import { at, atMost, decimal, FILE_KEYS, finish, listOf, oneOf, readObject, refuse, sameAs } from './common.ts';
import type { Mode, Read, Shape } from './common.ts';

/** [x, z]: two finite numbers inside the world, metres, kept to centimetres. */
export const maskPoint: Read<Vec2> = (v, path, out) => {
  const x: unknown = Array.isArray(v) && v.length === 2 ? v[0] : undefined;
  const z: unknown = Array.isArray(v) && v.length === 2 ? v[1] : undefined;
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof z !== 'number' || !Number.isFinite(z)) {
    return refuse(out, path, 'type', 'ожидались два числа [x, z]');
  }
  if (Math.abs(x) > LIMITS.world || Math.abs(z) > LIMITS.world) return refuse(out, path, 'range', `координаты в пределах от -${LIMITS.world} до ${LIMITS.world}`);
  return [Math.round(x * 100) / 100 + 0, Math.round(z * 100) / 100 + 0];
};

const MODE = oneOf('close', 'open');
const POLY: Shape<Extract<MaskAction, { kind: 'poly' }>> = {
  kind: { read: oneOf('poly') },
  mode: { read: MODE },
  points: { read: listOf(maskPoint, { min: 3, max: LIMITS.maskActionPoints }) },
};
const STROKE: Shape<Extract<MaskAction, { kind: 'stroke' }>> = {
  kind: { read: oneOf('stroke') },
  mode: { read: MODE },
  r: { read: decimal(LIMITS.maskRadius, 2) },
  points: { read: listOf(maskPoint, { min: 1, max: LIMITS.maskActionPoints }) },
};

/** A polygon `{ kind: 'poly', mode, points }` or a stroke `{ kind: 'stroke', mode, r, points }`. */
export const maskAction = (mode: Mode): Read<MaskAction> => (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { kind, mode, points }');
  if (v.kind === 'poly') return readObject(v, path, out, POLY, mode);
  if (v.kind === 'stroke') return readObject(v, path, out, STROKE, mode);
  return refuse(out, at(path, 'kind'), 'format', 'одно из: poly, stroke', 'poly, stroke');
};

/** The actions of a scene: at most LIMITS.maskActions, of LIMITS.maskPoints points in all. */
const maskActions = (mode: Mode): Read<MaskAction[]> => (v, path, out, got) => {
  const list = listOf(maskAction(mode), { max: LIMITS.maskActions })(v, path, out, got);
  if (list === undefined) return undefined;
  const points = list.reduce((n, a) => n + a.points.length, 0);
  if (points > LIMITS.maskPoints) return refuse(out, path, 'count', `точек во всех действиях ${atMost(LIMITS.maskPoints)}, а здесь ${points}`);
  return list;
};

export function parseMaskFile(raw: unknown, scene: string): Result<MaskFile> {
  const out: Issue[] = [];
  const shape: Shape<MaskFile> = {
    scene: { read: sameAs(scene, 'сцена не совпадает с именем файла'), fallback: () => scene },
    base: { read: oneOf('closed', 'open'), fallback: () => 'open' },
    actions: { read: maskActions('file'), fallback: () => [] },
  };
  const file = readObject(raw, '', out, shape, 'file', FILE_KEYS);
  // the reader holds every limit already; this is the one rule of shared/mask.ts said once more
  const issue = file === undefined ? null : maskIssue(file);
  if (issue !== null) refuse(out, '/actions', 'count', issue);
  return finish(file, out);
}

const BASE = oneOf('closed', 'open');

/** The op of mask:set: `{ kind: 'add', action }`, `{ kind: 'undo' }` or `{ kind: 'fill', base }`. */
export const maskOp: Read<MaskOp> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { kind }');
  switch (v.kind) {
    case 'add': return readObject<MaskOp>(v, path, out, { kind: { read: oneOf('add') }, action: { read: maskAction('request') } } as Shape<MaskOp>, 'request');
    case 'undo': return readObject<MaskOp>(v, path, out, { kind: { read: oneOf('undo') } } as Shape<MaskOp>, 'request');
    case 'fill': return readObject<MaskOp>(v, path, out, { kind: { read: oneOf('fill') }, base: { read: BASE } } as Shape<MaskOp>, 'request');
    default: return refuse(out, at(path, 'kind'), 'format', 'одно из: add, undo, fill', 'add, undo, fill');
  }
};
