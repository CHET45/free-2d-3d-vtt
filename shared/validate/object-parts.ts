// The readers of the parts of a scene object that the behaviours (shared/objects/traits) share with the file and the
// requests: a mechanism and its state, stops and moves, a memory of holders, the look of an aura. Apart from
// validate/objects.ts so that a behaviour may read without importing the reader of the whole file.

import type { Issue } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import { MEMO } from '../objects/traits/jjk/memo.ts';
import { MECH } from '../objects/mech.ts';
import { MOTION } from '../objects/motion.ts';
import type { Aura, Carrier, Id, Mech, MechState, MechStateDef, Motion, ObjectMemo, ObjectStop, Pose, Vec2, Vec3, ZoneLook } from '../model.ts';
import {
  angle, at, color, decimal, entityId, exactly, flag, int, listOf, oneOf, readObject, refuse, revision, tagged, text, vec3,
} from './common.ts';
import type { Mode, Read, Shape } from './common.ts';

export const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
export const millimetres = (n: number) => Math.round(n * 1000) / 1000 + 0;

/** Two finite numbers within ±limit, rounded to millimetres. */
export function vec2(limit: number): Read<Vec2> {
  return (v, path, out) => {
    if (!Array.isArray(v) || v.length !== 2 || !v.every(finite)) return refuse(out, path, 'type', 'ожидались два числа [x, y]');
    if (v.some((n) => Math.abs(n) > limit)) return refuse(out, path, 'range', `координаты в пределах от -${limit} до ${limit}`);
    return [millimetres(v[0]), millimetres(v[1])];
  };
}


export const CARRIER_REF: Shape<Pick<Carrier, 'kind' | 'id'>> = { kind: { read: oneOf('token', 'object') }, id: { read: entityId } };
export const carrierRef: Read<Pick<Carrier, 'kind' | 'id'>> = (v, path, out) => readObject(v, path, out, CARRIER_REF, 'request');

export const ZONE_LOOK: Shape<ZoneLook> = {
  body: { read: oneOf('flat', 'haze', 'wall', 'dome') },
  pattern: { read: oneOf('plain', 'sigil', 'cracks', 'ripples', 'grid', 'runes', 'flames', 'pool', 'hex', 'veil') },
  fill: { read: decimal([0, 1], 3) },
  edge: { read: decimal([0, 1], 3) },
  motion: { read: oneOf('still', 'spin', 'pulse', 'drift') },
};


export const ZONE_HEIGHT = decimal(LIMITS.zoneHeight, 3);
/** The readers of a look and an aura under one mode. */
export function lookReaders(mode: Mode) {
  const look: Read<ZoneLook> = (v, path, out) => readObject(v, path, out, ZONE_LOOK, mode);
  const AURA: Shape<Aura> = { r: { read: decimal([0.1, 30], 3) }, h: { read: ZONE_HEIGHT }, look: { read: look }, color: { read: color } };
  return { look, aura: ((v, path, out) => readObject(v, path, out, AURA, mode)) as Read<Aura> };
}

export const STATE_ID_RE = new RegExp(`^[a-z0-9-]{1,${MECH.ID_MAX}}$`);
export const stateId: Read<string> = (v, path, out) =>
  typeof v === 'string' && STATE_ID_RE.test(v)
    ? v
    : refuse(out, path, 'format', `id состояния: латинские буквы в нижнем регистре, цифры и дефис, до ${MECH.ID_MAX} знаков`);

/** Three finite numbers within ±limit, rounded to millimetres: a point of an object's own frame. */
export function ownPoint(limit: number): Read<Vec3> {
  return (v, path, out) => {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(finite)) return refuse(out, path, 'type', 'ожидались три числа [x, y, z]');
    if (v.some((n) => Math.abs(n) > limit)) return refuse(out, path, 'range', `координаты в пределах от -${limit} до ${limit}`);
    return [millimetres(v[0]), millimetres(v[1]), millimetres(v[2])];
  };
}
export const OWN_POINT = ownPoint(LIMITS.shapeSize);
/** A turn of a mechanism: radians, not zero. */
export const turnOf: Read<number> = (v, path, out, got) => {
  const a = angle(v, path, out, got);
  if (a === undefined) return undefined;
  return a !== 0 ? a : refuse(out, path, 'range', 'угол поворота не может быть нулём');
};

export function mechReaders(mode: Mode) {
  const DEF: Shape<MechStateDef> = {
    id: { read: stateId },
    label: { read: text(LIMITS.label, { min: 1 }) },
    p: { read: OWN_POINT, optional: true },
    ry: { read: angle, optional: true },
    solid: { read: flag, optional: true },
    sight: { read: flag, optional: true },
    tilt: {
      read: (v: unknown, path: string, out: Issue[]) => readObject(v, path, out, { axis: { read: oneOf('x', 'z') }, hinge: { read: OWN_POINT }, angle: { read: turnOf } } as Shape<NonNullable<MechStateDef['tilt']>>, mode),
      optional: true,
    },
  };
  const states = listOf<MechStateDef>((v, path, out) => readObject(v, path, out, DEF, mode), { min: MECH.STATES[0], max: MECH.STATES[1], unique: 'id' });
  const LINK: Shape<NonNullable<Extract<Mech, { kind: 'lever' }>['link']>> = { target: { read: entityId }, down: { read: stateId }, up: { read: stateId } };
  const door = (kind: 'door' | 'cage') => ({ kind: { read: exactly(kind) }, hinge: { read: vec2(LIMITS.shapeSize) }, angle: { read: turnOf } });
  const SHAPES: Record<Mech['kind'], unknown> = {
    door: door('door'),
    cage: door('cage'),
    lever: {
      kind: { read: exactly('lever') }, hinge: { read: OWN_POINT }, axis: { read: oneOf('x', 'z') }, angle: { read: turnOf },
      link: { read: (v: unknown, path: string, out: Issue[]) => readObject(v, path, out, LINK, mode), optional: true },
    },
    states: {
      kind: { read: exactly('states') },
      states: {
        read: ((v, path, out, got) => {
          const list = states(v, path, out, got);
          if (list === undefined) return undefined;
          if (list.some((s) => s.ry !== undefined && s.tilt !== undefined)) return refuse(out, path, 'invariant', 'у состояния либо ry, либо tilt');
          if (list[0].p !== undefined || list[0].ry !== undefined || list[0].tilt !== undefined) return refuse(out, at(path, 0), 'invariant', 'первое состояние — как построено: без p и ry');
          return list;
        }) as Read<MechStateDef[]>,
      },
      ms: { read: int(MECH.MS) },
    },
  };
  const STATE: Shape<MechState> = { v: { read: stateId }, from: { read: stateId }, since: { read: revision } };
  return {
    mech: tagged<Mech>('kind', SHAPES as Record<string, unknown>, mode),
    state: ((v, path, out) => readObject(v, path, out, STATE, mode)) as Read<MechState>,
  };
}
export const MECH_REQUEST = mechReaders('request');
export const MECH_STORED = mechReaders('relay');
/** The states of an object as a request gives them. */
export const mech: Read<Mech> = MECH_REQUEST.mech;



export const STOP_ID_RE = new RegExp(`^[a-z0-9-]{1,${MOTION.ID_MAX}}$`);
export const stopId: Read<string> = (v, path, out) =>
  typeof v === 'string' && STOP_ID_RE.test(v)
    ? v
    : refuse(out, path, 'format', `id остановки: латинские буквы в нижнем регистре, цифры и дефис, до ${MOTION.ID_MAX} знаков`);
export const MOTION_CURVE = oneOf('linear', 'ease', 'arc');
export const MOTION_MS = int(MOTION.MS);
export const MOTION_APEX = decimal(MOTION.APEX, 3);

export function motionReaders(mode: Mode) {
  const POSE: Shape<Pose> = { p: { read: vec3 }, ry: { read: angle } };
  const pose: Read<Pose> = (v, path, out) => readObject(v, path, out, POSE, mode);
  const STOP: Shape<ObjectStop> = { id: { read: stopId }, label: { read: text(LIMITS.label, { min: 1 }) }, p: { read: vec3 }, ry: { read: angle } };
  const stops = listOf<ObjectStop>((v, path, out) => readObject(v, path, out, STOP, mode), { min: MOTION.STOPS[0], max: MOTION.STOPS[1], unique: 'id' });
  const MOVE: Shape<Motion> = {
    from: { read: pose }, to: { read: pose }, t0: { read: revision }, dur: { read: MOTION_MS }, curve: { read: MOTION_CURVE },
    apex: { read: MOTION_APEX, optional: true },
    left: { read: (v, path, out) => readObject(v, path, out, CARRIER_REF, mode), optional: true },
  };
  return { pose, stops, motion: ((v, path, out) => readObject(v, path, out, MOVE, mode)) as Read<Motion> };
}
export const MOTION_REQUEST = motionReaders('request');
export const MOTION_STORED = motionReaders('relay');
/** The stops of an object as a request gives them. */
export const stops: Read<ObjectStop[]> = MOTION_REQUEST.stops;
export const MEMO_SHAPE = (): Shape<ObjectMemo> => ({
  marks: { read: int([0, MEMO.MARKS]) },
  past: { read: listOf<Id>(entityId, { min: 0, max: MEMO.PAST }) },
});
/** What a thing remembers of its holders. */
export const memo: Read<ObjectMemo> = (v, path, out) => readObject(v, path, out, MEMO_SHAPE(), 'request');
export const memoStored: Read<ObjectMemo> = (v, path, out) => readObject(v, path, out, MEMO_SHAPE(), 'relay');
