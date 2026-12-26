// The scene relay: reveals, props, marks, the camera and the switches, with the limits the relay has always had.

import { isPlainObject } from '../checkers.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import { SCENE_TIMES, WEATHERS, type Settings, type Vec3 } from '../model.ts';
import type { BothWords, CameraLook, Keys, PropPayload, RevealPayload } from '../protocol.ts';
import { at, finish, jsonObject, listOf, nullable, readObject, refuse, text } from './common.ts';
import type { Read, Shape } from './common.ts';

// ── The scene relay ──────────────────────────────────────────────────────────

/** Limits the relay has always had: titles, the height of a prop, the camera's reach, timeline keys, an audience. */
const RELAY = { id: /^[a-z0-9-]{1,40}$/, title: 200, height: 200, camera: 5_000, keyTime: 1e15, keys: 12, audience: 12 };

const relayId: Read<string> = (v, path, out) =>
  typeof v === 'string' && RELAY.id.test(v) ? v : refuse(out, path, 'format', 'id из латинских букв в нижнем регистре, цифр и дефиса, до 40 знаков');

function relayNumber(limit: number): Read<number> {
  return (v, path, out) =>
    typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit ? v + 0 : refuse(out, path, 'range', `число от -${limit} до ${limit}`);
}

function relayVec(limit: number): Read<Vec3> {
  const coordinate = relayNumber(limit);
  return (v, path, out) => {
    if (!Array.isArray(v) || v.length !== 3) return refuse(out, path, 'type', 'ожидались три числа [x, y, z]');
    const p: Vec3 = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const x = coordinate(v[i], at(path, i), out, {});
      if (x === undefined) return undefined;
      p[i] = x;
    }
    return p;
  };
}

/** A scene object as the GM page packs it; the relay stores it, so it takes only what a stored file may hold. */
// bounded by the objects file it may end up in (it was the GM frame, 8 MB, before the frame grew for the sight geometry)
const packed = jsonObject(LIMITS.fileBytes.objects);

const keyTime = relayNumber(RELAY.keyTime);
const keyShare = relayNumber(1);
const relayKey: Read<[number, number]> = (v, path, out) => {
  if (!Array.isArray(v) || v.length !== 2) return refuse(out, path, 'type', 'ожидалась пара [время, доля]');
  const t = keyTime(v[0], at(path, 0), out, {});
  const share = keyShare(v[1], at(path, 1), out, {});
  return t === undefined || share === undefined ? undefined : [t, share];
};
const KEYS = listOf(relayKey, { min: 1, max: RELAY.keys });
const AUDIENCE = nullable(listOf(text(LIMITS.playerName), { min: 1, max: RELAY.audience }));
/** Absent: everyone. One that does not read is refused, never taken for everyone. */
const audienceOf = (to: unknown, out: Issue[]) => (to === undefined ? null : AUDIENCE(to, '/to', out, {}));
const RELAY_TITLE = text(RELAY.title);
const BOTH: Shape<BothWords> = { ru: { read: RELAY_TITLE }, en: { read: RELAY_TITLE } };
const titles = { read: ((v, path, out) => readObject(v, path, out, BOTH, 'request')) as Read<BothWords>, optional: true } as const;

const REVEAL: Shape<Omit<RevealPayload, 'to'>> = {
  id: { read: relayId },
  title: { read: RELAY_TITLE },
  titles,
  level: { read: relayId },
  object: { read: packed },
  view: { read: packed },
};

const PROP: Shape<Omit<PropPayload, 'to'>> = {
  id: { read: relayId },
  title: { read: RELAY_TITLE },
  titles,
  level: { read: relayId },
  height: { read: relayNumber(RELAY.height) },
  object: { read: packed },
  keys: { read: KEYS },
};

const MARK: Shape<{ p: Vec3 }> = { p: { read: relayVec(LIMITS.world) } };
const LOOK: Shape<CameraLook> = { position: { read: relayVec(RELAY.camera) }, target: { read: relayVec(LIMITS.world) } };
/** The GM's switch «метки игроков» is gone (spec «Инструменты»): a player marks always; a stale `marks` is ignored. */
const SWITCHES: ReadonlyArray<'camLock' | 'lockSheets' | 'grid' | 'paused'> = ['camLock', 'lockSheets', 'grid', 'paused'];

/** Readers for the scene relay, with the limits the relay always had. */
export const READ_LEGACY: {
  reveal(r: unknown, fly: unknown, to: unknown): Result<{ r: RevealPayload; fly: boolean; to: string[] | null }>;
  /** `to`: names, or null or absent for everyone. */
  prop(p: unknown, to?: unknown): Result<PropPayload>;
  anim(name: unknown, to?: unknown): Result<{ name: string; to: string[] | null }>;
  propKeys(id: unknown, keys: unknown): Result<{ id: string; keys: Keys }>;
  mark(m: unknown): Result<{ p: Vec3; look: boolean }>;
  look(v: unknown): Result<CameraLook>;
  settings(p: unknown): Result<Partial<Settings>>;
  /** `^[a-z0-9-]{1,40}$`, wider than isId: the ids scenes already use. */
  id(v: unknown): Result<string>;
} = {
  reveal(r, fly, to) {
    const out: Issue[] = [];
    const reveal = readObject(r, '', out, REVEAL, 'relay');
    const audience = audienceOf(to, out);
    return finish(reveal && audience !== undefined ? { r: reveal as RevealPayload, fly: fly === true, to: audience } : undefined, out);
  },
  prop(p, to) {
    const out: Issue[] = [];
    const prop = readObject(p, '', out, PROP, 'relay');
    const audience = audienceOf(to, out);
    return finish(prop && audience !== undefined ? { ...prop, ...(to === undefined ? {} : { to: audience }) } : undefined, out);
  },
  anim(name, to) {
    const out: Issue[] = [];
    const id = relayId(name, '/name', out, {});
    const audience = audienceOf(to, out);
    return finish(id !== undefined && audience !== undefined ? { name: id, to: audience } : undefined, out);
  },
  propKeys(id, keys) {
    const out: Issue[] = [];
    const name = relayId(id, '/id', out, {});
    const list = KEYS(keys, '/keys', out, {});
    return finish(name !== undefined && list !== undefined ? { id: name, keys: list } : undefined, out);
  },
  mark(m) {
    const out: Issue[] = [];
    const mark = readObject(m, '', out, MARK, 'relay');
    return finish(mark && { p: mark.p, look: isPlainObject(m) && m.look === true }, out);
  },
  look(v) {
    const out: Issue[] = [];
    return finish(readObject(v, '', out, LOOK, 'relay'), out);
  },
  settings(p) {
    const out: Issue[] = [];
    if (!isPlainObject(p)) return finish<Partial<Settings>>(refuse(out, '', 'type', 'ожидался объект { … }'), out);
    const patch: Partial<Settings> = {};
    for (const key of SWITCHES) {
      const v = Object.hasOwn(p, key) ? p[key] : undefined;
      if (typeof v === 'boolean') patch[key] = v;
    }
    const light = SCENE_TIMES.find((time) => Object.hasOwn(p, 'light') && time === p.light);
    if (light !== undefined) patch.light = light;
    const weather = WEATHERS.find((w) => Object.hasOwn(p, 'weather') && w === p.weather);
    if (weather !== undefined) patch.weather = weather;
    return finish(patch, out);
  },
  id(v) {
    const out: Issue[] = [];
    return finish(relayId(v, '', out, {}), out);
  },
};
