// The objects of a scene: carrying, bodies, zones, states, stops and wrecks as a request gives them, the library, the
// state file of the objects and the requests that change them.

import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type {
  Aura, Carrier, Id, LibraryItem, Mech, Motion, ObjectBody, ObjectsFile, Piece, SceneObject, ShapeSpec, StepCounter, TokenPlace, Traits, UndoStep, Vec2, Wreck, ZoneArea, ZoneLook,
} from '../model.ts';
import { samePose } from '../objects/motion.ts';
import { bodyDefaults, fitJournal } from '../objects/rules.ts';
import { MADE_COST, MADE_DC } from '../objects/traits/jjk/construct.ts';
import { selfCrosses, validateShape } from '../objects/shapes.ts';
import { misfit, traitsRequest, traitsStored } from '../objects/traits/index.ts';
import type { LibOp, ObjectInit, ObjectOp, ObjectPatch, RestInit, WreckInit } from '../protocol.ts';
import {
  angle, at, atMost, clampedInt, color, decimal, defaulted, entityId, exactly, FILE_KEYS, finish, flag, int, kept, listOf,
  MULTILINE_NOTES, nullable, oneOf, readObject, refuse, removedCopy, revision, sameAs, spared, sparedList, surfaceUp, tagged, text, vec3, warn,
} from './common.ts';
import type { Mode, Read, RefCtx, Shape } from './common.ts';
import {
  carrierRef, finite, lookReaders, mech, millimetres, MOTION_APEX, MOTION_CURVE, MOTION_MS, MOTION_REQUEST, MOTION_STORED, stateId, stopId,
  vec2, ZONE_HEIGHT,
} from './object-parts.ts';

export { mech, memo, stops } from './object-parts.ts';

// ── Carrying ─────────────────────────────────────────────────────────────────

const CARRIER: Shape<Carrier> = {
  kind: { read: oneOf('token', 'object') }, id: { read: entityId }, offset: { read: vec3 }, ry: { read: angle },
  ride: { read: (v, path, out) => (v === true ? true : refuse(out, path, 'type', 'ожидалось true')), optional: true },
};
/** What carries a record, as the server stores it. */
const carrierStored: Read<Carrier> = (v, path, out) => readObject(v, path, out, CARRIER, 'relay');
/** A carrier that does not read is dropped: the record stands where it stood. */
export const spareCarrier = spared(carrierStored, 'носитель убран: стоит, где стоял');
// ── Objects of the scene ─────────────────────────────────────────────────────
// Strict, as every request reader, and shared with the parsers of the files that store objects, so that whatever a
// file holds has passed what a request has to pass. The state file reads with the same rules in the relay mode.

/** A closed outline of 3..max points within ±limit that does not cross itself. */
function ring(limit: number, max: number): Read<Vec2[]> {
  const points = listOf(vec2(limit), { min: 3, max });
  return (v, path, out, got) => {
    const pts = points(v, path, out, got);
    if (pts === undefined) return undefined;
    return selfCrosses(pts) ? refuse(out, path, 'invariant', 'контур пересекает сам себя') : pts;
  };
}

export const OBJ_NAME = text(LIMITS.objName, { min: 1 });
export const OBJ_NOTE = text(LIMITS.objNote, { multiline: true });
const OBJ_SCALE = decimal(LIMITS.objScale, 3);
const ZONE_SIZE = decimal(LIMITS.zoneSize, 3);
export const ROUNDS_ITEM = nullable(int(LIMITS.zoneRounds));
const OBJECT_IDS = listOf(entityId, { min: 1, max: LIMITS.removeIds, unique: true });

const ZONE_AREAS: { [K in ZoneArea['shape']]: Shape<Extract<ZoneArea, { shape: K }>> } = {
  circle: { shape: { read: exactly('circle') }, r: { read: ZONE_SIZE } },
  rect: { shape: { read: exactly('rect') }, len: { read: ZONE_SIZE }, w: { read: ZONE_SIZE } },
  cone: { shape: { read: exactly('cone') }, len: { read: ZONE_SIZE }, half: { read: decimal([0.08, 1.571], 3) } },
  line: { shape: { read: exactly('line') }, len: { read: ZONE_SIZE }, w: { read: ZONE_SIZE } },
  poly: { shape: { read: exactly('poly') }, pts: { read: ring(LIMITS.zoneSize[1], LIMITS.outlinePoints) } },
};

const shapeSpec: Read<ShapeSpec> = (v, path, out) => kept(validateShape(v, path, out));

/** A coordinate as asVec3 reads one: finite, inside the world, rounded to millimetres. */
const coordinate: Read<number> = (v, path, out) => {
  if (!finite(v)) return refuse(out, path, 'type', 'ожидалось число');
  return Math.abs(v) <= LIMITS.world ? millimetres(v) : refuse(out, path, 'range', `координата в пределах от -${LIMITS.world} до ${LIMITS.world}`);
};

/** Where a side of a room stood: [x, z] of its start and the angle of its length. */
const sideFrame: Read<[number, number, number]> = (v, path, out) => {
  if (!Array.isArray(v) || v.length !== 3) return refuse(out, path, 'type', 'ожидались три числа [x, z, угол]');
  const x = coordinate(v[0], at(path, 0), out, {});
  const z = coordinate(v[1], at(path, 1), out, {});
  const ry = angle(v[2], at(path, 2), out, {});
  return x === undefined || z === undefined || ry === undefined ? undefined : [x, z, ry];
};

/** Whole millimetres of a piece's vertices: no piece is wider than its object, which is within shapeSize. */
const PIECE_MM: readonly [number, number] = [-40_000, 40_000];
const PIECE_VERTS = listOf(int(PIECE_MM), { min: 12, max: 3 * LIMITS.pieceVerts });

/** A unit quaternion within 1 %, stored normalised to 4 decimals. */
const quaternion: Read<[number, number, number, number]> = (v, path, out) => {
  if (!Array.isArray(v) || v.length !== 4 || !v.every(finite)) return refuse(out, path, 'type', 'ожидались четыре числа [x, y, z, w]');
  const length = Math.hypot(v[0], v[1], v[2], v[3]);
  if (Math.abs(length - 1) > 0.01) return refuse(out, path, 'range', `длина кватерниона должна быть 1, а здесь ${length}`);
  const unit = (n: number) => Math.round((n / length) * 10_000) / 10_000 + 0;
  return [unit(v[0]), unit(v[1]), unit(v[2]), unit(v[3])];
};

const PIECE: Shape<Piece> = {
  c: { read: revision },
  o: { read: vec3 },
  v: {
    read: (v, path, out, got) => {
      const list = PIECE_VERTS(v, path, out, got);
      if (list === undefined) return undefined;
      return list.length % 3 === 0 ? list : refuse(out, path, 'count', 'вершины записываются тройками x, y, z');
    },
  },
  f: {
    // a broken vertex list has its own error; the faces are judged against a valid one
    read: (v, path, out, got) => {
      if (!Object.hasOwn(got, 'v')) return undefined;
      const count = (got.v as number[]).length / 3;
      const loop = listOf(int([0, count - 1]), { min: 3, max: 12 });
      return listOf(loop, { min: 4, max: LIMITS.pieceFaces })(v, path, out, got);
    },
  },
  p: { read: vec3 },
  q: { read: quaternion },
};

/** The readers of the parts of an object under one mode: a request refuses an unknown key, the state file drops it. */
function objectReaders(mode: Mode) {
  const { look, aura: auraOf } = lookReaders(mode);
  const area: Read<ZoneArea> = tagged('shape', ZONE_AREAS, mode);
  const BODIES: { [K in ObjectBody['kind']]: Shape<Extract<ObjectBody, { kind: K }>> } = {
    shape: { kind: { read: exactly('shape') }, shape: { read: shapeSpec } },
    zone: { kind: { read: exactly('zone') }, area: { read: area }, h: { read: ZONE_HEIGHT }, look: { read: look }, color: { read: color } },
    piece: { kind: { read: exactly('piece') }, frame: { read: sideFrame, optional: true } },
  };
  const body: Read<ObjectBody> = tagged('kind', BODIES, mode);
  return {
    look,
    area,
    aura: nullable(auraOf),
    body,
    piece: ((v, path, out) => readObject(v, path, out, PIECE, mode)) as Read<Piece>,
  };
}

const REQUEST = objectReaders('request');
const STORED = objectReaders('relay');

export const zoneLook: Read<ZoneLook> = REQUEST.look;
export const zoneArea: Read<ZoneArea> = REQUEST.area;
/** null, or an aura. */
export const aura: Read<Aura | null> = REQUEST.aura;
/** Every body; a shape goes through validateShape. */
export const objectBody: Read<ObjectBody> = REQUEST.body;
export const piece: Read<Piece> = REQUEST.piece;

/** The body a library item or a patch may carry: a shape or a zone, never what the scene file builds. */
const ownBody: Read<Extract<ObjectBody, { kind: 'shape' | 'zone' }>> = (v, path, out, got) => {
  const body = objectBody(v, path, out, got);
  if (body === undefined) return undefined;
  return body.kind === 'shape' || body.kind === 'zone' ? body : refuse(out, at(path, 'kind'), 'invariant', 'здесь бывает только фигура или зона');
};

// ── States of objects ────────────────────────────────────────────────────────

// ── Stops and timed moves ────────────────────────────────────────────────────

const WRECK_INIT: Shape<WreckInit> = {
  colors: { read: listOf(color, { max: 8 }) },
  pieces: {
    read: (v, path, out, got) => {
      if (!Object.hasOwn(got, 'colors')) return undefined;
      const colors = (got.colors as string[]).length;
      const list = listOf(piece, { max: LIMITS.wreckPieces })(v, path, out, got);
      if (list === undefined) return undefined;
      const bad = list.findIndex((p) => p.c >= colors);
      return bad < 0 ? list : refuse(out, at(at(path, bad), 'c'), 'range', `номер цвета меньше ${colors}`);
    },
  },
};
export const wreckInit: Read<WreckInit> = (v, path, out) => readObject(v, path, out, WRECK_INIT, 'request');

const REST_PIECE: Shape<RestInit['pieces'][number]> = { i: { read: revision }, p: { read: vec3 }, q: { read: quaternion } };
const REST_INIT: Shape<RestInit> = {
  id: { read: entityId },
  pieces: { read: listOf((v, path, out) => readObject(v, path, out, REST_PIECE, 'request'), { min: 1, max: LIMITS.wreckPieces, unique: 'i' }) },
};
export const restInit: Read<RestInit> = (v, path, out) => readObject(v, path, out, REST_INIT, 'request');

const OBJECT_INIT: Shape<ObjectInit> = {
  id: { read: entityId, optional: true },
  body: { read: objectBody },
  tpl: { read: nullable(entityId), optional: true },
  name: { read: OBJ_NAME },
  note: { read: OBJ_NOTE, optional: true },
  gmNotes: { read: MULTILINE_NOTES, optional: true },
  p: { read: vec3 },
  ry: { read: angle, optional: true },
  s: { read: OBJ_SCALE, optional: true },
  hidden: { read: flag, optional: true },
  solid: { read: flag, optional: true },
  walk: { read: flag, optional: true },
  traits: { read: traitsRequest(false), optional: true },
};

/** An item of `add`: the id is the key of a scene piece, so it comes with a piece body and with nothing else. */
export const objectInit: Read<ObjectInit> = (v, path, out) => {
  const item = readObject(v, path, out, OBJECT_INIT, 'request');
  if (item === undefined) return undefined;
  const piece = item.body.kind === 'piece';
  if (piece && item.id === undefined) return refuse(out, at(path, 'id'), 'missing', 'у части сцены нужен id: её ключ из файла сцены');
  if (!piece && item.id !== undefined) return refuse(out, at(path, 'id'), 'invariant', 'id задаётся только для части сцены');
  const bad = item.traits === undefined ? null : misfit(item.traits, item.body);
  if (bad !== null) return refuse(out, at(at(path, 'traits'), bad), 'invariant', `поведение «${bad}» не подходит такому объекту`);
  return item;
};

const OBJECT_PATCH: Shape<ObjectPatch> = {
  name: { read: OBJ_NAME, optional: true },
  note: { read: OBJ_NOTE, optional: true },
  gmNotes: { read: MULTILINE_NOTES, optional: true },
  p: { read: vec3, optional: true },
  ry: { read: angle, optional: true },
  s: { read: OBJ_SCALE, optional: true },
  hidden: { read: flag, optional: true },
  gone: { read: flag, optional: true },
  solid: { read: flag, optional: true },
  walk: { read: flag, optional: true },
  body: { read: ownBody, optional: true },
  traits: { read: traitsRequest(true), optional: true },
};

export const objectPatch: Read<ObjectPatch> = (v, path, out) => {
  const set = readObject(v, path, out, OBJECT_PATCH, 'request');
  if (set !== undefined && Object.keys(set).length === 0) return refuse(out, path, 'invariant', 'нечего менять: нужно хотя бы одно поле');
  return set;
};

const LIBRARY_ITEM: Shape<LibraryItem> = {
  // '' asks the server to make the id from the name
  id: { read: (v, path, out, got) => (v === '' ? '' : entityId(v, path, out, got)) },
  group: { read: text(LIMITS.label) },
  name: { read: OBJ_NAME },
  note: { read: OBJ_NOTE },
  body: { read: ownBody },
  hp: { read: int(LIMITS.hpMax) },
  tough: { read: int(LIMITS.tough) },
  solid: { read: flag },
  walk: { read: flag },
  shatter: { read: flag },
  hidden: { read: flag },
  aura: { read: aura },
  rounds: { read: ROUNDS_ITEM },
  lists: { read: listOf(entityId, { min: 1, max: 8, unique: true }), optional: true },
  cost: { read: int(MADE_COST), optional: true },
  dc: { read: int(MADE_DC), optional: true },
  defects: { read: text(LIMITS.label), optional: true },
  by: { read: entityId, optional: true },
  submitter: { read: entityId, optional: true },
  mech: { read: (v, path, out, got) => itemMech(v, path, out, got), optional: true },
  traits: { read: traitsRequest(false), optional: true },
};

/** The old states of an item: a shape's only, and a lever never names an object of a scene it does not know. */
const itemMech: Read<Mech> = (v, path, out, got) => {
  const m = mech(v, path, out, got);
  if (m === undefined) return undefined;
  const body = got.body as ObjectBody | undefined;
  if (body !== undefined && body.kind !== 'shape') return refuse(out, path, 'invariant', 'состояния бывают только у фигуры');
  if (m.kind === 'lever' && m.link !== undefined) return refuse(out, at(path, 'link'), 'invariant', 'что переключает рычаг, задаётся на сцене, не в заготовке');
  return m;
};

/** A library item as a request sends it: every member present but `cost`; its behaviours known, each suiting the body. */
export const libraryItem: Read<LibraryItem> = (v, path, out) => {
  const item = readObject(v, path, out, LIBRARY_ITEM, 'request');
  if (item === undefined || item.traits === undefined) return item;
  const bad = misfit(item.traits, item.body);
  if (bad !== null) return refuse(out, at(at(path, 'traits'), bad), 'invariant', `поведение «${bad}» не подходит такому объекту`);
  if (Object.keys(item.traits).length === 0) delete item.traits;
  return item;
};

/** The fields of a library file: the table of docs/objects.md is held to them (tools/reference.test.mjs). */
export const libraryFields = (): string[] => [...FILE_KEYS, ...Object.keys(LIBRARY_ITEM)];

/**
 * A library item as its file holds it: the rules of the request reader, a default for each missing member that has one,
 * an unknown key kept with a warning. `id` must equal the file name.
 */
export function libraryItemFile(raw: unknown, id: Id, out: Issue[]): LibraryItem | undefined {
  const shape: Shape<LibraryItem> = {
    id: { read: sameAs(id, 'id не совпадает с именем файла'), fallback: () => id },
    group: { read: LIBRARY_ITEM.group.read, fallback: () => '' },
    name: LIBRARY_ITEM.name,
    note: { read: LIBRARY_ITEM.note.read, fallback: () => '' },
    body: LIBRARY_ITEM.body,
    hp: { read: LIBRARY_ITEM.hp.read, fallback: () => 0 },
    tough: { read: LIBRARY_ITEM.tough.read, fallback: () => 0 },
    // these three follow the body and the hit points, which are read first
    solid: { read: LIBRARY_ITEM.solid.read, optional: true },
    walk: { read: LIBRARY_ITEM.walk.read, optional: true },
    shatter: { read: LIBRARY_ITEM.shatter.read, optional: true },
    hidden: { read: LIBRARY_ITEM.hidden.read, fallback: () => false },
    aura: { read: LIBRARY_ITEM.aura.read, fallback: () => null },
    rounds: { read: LIBRARY_ITEM.rounds.read, fallback: () => null },
    lists: LIBRARY_ITEM.lists,
    cost: { read: int(MADE_COST), optional: true },
    dc: { read: int(MADE_DC), optional: true },
    defects: { read: text(LIMITS.label), optional: true },
    by: { read: entityId, optional: true },
    submitter: { read: entityId, optional: true },
    mech: LIBRARY_ITEM.mech,
    // as in the objects file: an unknown behaviour stays with a warning, one that does not read or suit the body goes
    traits: { read: (v, path, out, got) => (got.body === undefined ? null : traitsStored(v, path, out, got.body as ObjectBody) ?? null), optional: true },
  };
  const item = readObject(raw, '', out, shape, 'file', FILE_KEYS);
  if (item === undefined) return undefined;
  if ((item as { traits?: Traits | null }).traits === null) delete item.traits;
  const defaults = bodyDefaults(item.body);
  item.solid ??= defaults.solid;
  item.walk ??= defaults.walk;
  item.shatter ??= item.hp > 0;
  return item;
}

// ── The state file of the objects ────────────────────────────────────────────
// The server's own bookkeeping: read with the readers of a request in the relay mode, so that nothing a hand put there
// reaches a view, and fitted to the invariants of an object. A thing that does not read is left out with one warning that
// names its path, and the rest loads.

/** N5: a piece is dropped when its colour is not in the wreck; the wreck keeps the others. */
function pieceFile(colors: number): Read<Piece> {
  return (v, path, out) => {
    const p = STORED.piece(v, path, out, {});
    if (p === undefined) return undefined;
    return p.c < colors ? p : refuse(out, at(path, 'c'), 'range', `номер цвета меньше ${colors}`);
  };
}

const WRECK_FILE: Shape<Wreck> = {
  at: { read: revision, fallback: () => 0 },
  hpBefore: { read: nullable(clampedInt(LIMITS.hp)), fallback: () => null },
  colors: { read: listOf(color, { max: 8 }) },
  pieces: {
    read: (v, path, out, got) => {
      if (!Object.hasOwn(got, 'colors')) return undefined;
      const list = sparedList(pieceFile((got.colors as string[]).length), 'обломок пропущен')(v, path, out, got);
      if (list === undefined || list.length <= LIMITS.wreckPieces) return list;
      warn(out, path, 'count', `${atMost(LIMITS.wreckPieces)}: лишние обломки убраны`);
      return list.slice(0, LIMITS.wreckPieces);
    },
    fallback: () => [],
  },
};
const sparedWreck = spared<Wreck>((v, path, out) => readObject(v, path, out, WRECK_FILE, 'relay'), 'обломки убраны');
/** A wreck that does not read is null: the object loads whole. */
const wreckFile: Read<Wreck | null> = (v, path, out) => (v === null ? null : (sparedWreck(v, path, out) ?? null));

const BASE_FILE: Shape<NonNullable<SceneObject['base']>> = {
  name: { read: OBJ_NAME }, note: { read: OBJ_NOTE, fallback: () => '' }, solid: { read: flag }, walk: { read: flag },
};
const spareMotion = spared(MOTION_STORED.motion, 'движение объекта убрано: он стоит в конце');

const OBJECT_FILE: Shape<SceneObject> = {
  id: { read: entityId },
  body: { read: STORED.body },
  tpl: { read: nullable(entityId), fallback: () => null },
  base: { read: nullable((v, path, out) => readObject(v, path, out, BASE_FILE, 'relay')), fallback: () => null },
  name: { read: OBJ_NAME },
  note: { read: OBJ_NOTE, fallback: () => '' },
  gmNotes: { read: MULTILINE_NOTES, fallback: () => '' },
  p: { read: vec3, fallback: () => [0, 0, 0] },
  ry: { read: angle, fallback: () => 0 },
  s: { read: OBJ_SCALE, fallback: () => 1 },
  hidden: { read: flag, fallback: () => false },
  gone: { read: flag, fallback: () => false },
  // these two follow the body, and are filled once it is read
  solid: { read: flag, optional: true },
  walk: { read: flag, optional: true },
  since: { read: revision, fallback: () => 0 },
  wreck: { read: wreckFile, fallback: () => null },
  // null for a value that does not read: the record loads without it, and the reader below takes the null away
  motion: { read: (v, path, out) => spareMotion(v, path, out) ?? null, optional: true },
  carrier: { read: (v, path, out) => spareCarrier(v, path, out) ?? null, optional: true },
  // read after the body, which decides what suits it
  traits: { read: (v, path, out, got) => (got.body === undefined ? undefined : traitsStored(v, path, out, got.body as ObjectBody) ?? {}), fallback: () => ({}) },
};

/** One record of version 2, with the defaults that follow its body and the invariants a record keeps by itself (N2, N3, N6, N12). */
const objectFile: Read<SceneObject> = (v, path, out) => {
  const o = readObject(v, path, out, OBJECT_FILE, 'relay');
  if (o === undefined) return undefined;
  // holes were never drawn and are no longer kept: an empty list goes silently, the relay drops it
  const holes = (v as { holes?: unknown }).holes;
  if (Array.isArray(holes) && holes.length > 0) warn(out, at(path, 'holes'), 'invariant', 'проломов больше нет: убраны');
  const scene = o.body.kind === 'piece';
  const defaults = bodyDefaults(o.body);
  o.solid ??= defaults.solid;
  o.walk ??= defaults.walk;
  if (!scene) o.gone = false;
  if (o.gone) o.hidden = false;
  if (scene && o.base === null) o.base = { name: o.name, note: o.note, solid: o.solid, walk: o.walk };
  if (!scene) o.base = null;
  // a zone alone keeps the cast that left it
  const origin = o.traits.origin;
  if (origin !== undefined && o.body.kind !== 'zone' && origin.cast !== null) {
    const kept = { ...origin, cast: null };
    if (kept.by === '' && kept.ability === null) delete o.traits.origin;
    else o.traits.origin = kept;
  }
  const mechs = (['door', 'lever', 'states'] as const).filter((k) => o.traits[k] !== undefined);
  for (const extra of mechs.slice(1)) {
    warn(out, at(at(path, 'traits'), extra), 'invariant', `у объекта уже есть «${mechs[0]}»: «${extra}» убрано`);
    delete o.traits[extra];
  }
  const moving = o as { motion?: Motion | null; carrier?: Carrier | null };
  if (moving.motion === null) delete moving.motion;
  if (moving.carrier === null) delete moving.carrier;
  if (o.carrier !== undefined && o.carrier.kind === 'object' && o.carrier.id === o.id) {
    warn(out, at(path, 'carrier'), 'invariant', 'объект не несёт сам себя: носитель убран');
    delete o.carrier;
  }
  if (o.motion !== undefined) {
    // the record holds the end of its move; a move that ends elsewhere, or an arc without its rise, is no story of it
    if (!samePose(o.motion.to, { p: o.p, ry: o.ry }) || (o.motion.curve === 'arc') !== (o.motion.apex !== undefined)) {
      warn(out, at(path, 'motion'), 'invariant', 'движение не кончается там, где стоит объект: убрано');
      delete o.motion;
    }
  }
  return o;
};

const TOKEN_PLACE: Shape<TokenPlace> = {
  p: { read: vec3 }, ry: { read: angle }, up: { read: surfaceUp, optional: true }, carrier: { read: carrierStored, optional: true },
};
const STEP_TOKEN: Shape<NonNullable<UndoStep['tokens']>[number]> = {
  id: { read: entityId }, was: { read: nullable((v, path, out) => readObject(v, path, out, TOKEN_PLACE, 'relay')) },
};
const STEP_OBJECT: Shape<UndoStep['objects'][number]> = { id: { read: entityId }, was: { read: nullable(objectFile) } };
const STEP_COUNTER: Shape<StepCounter> = {
  char: { read: entityId }, token: { read: nullable(entityId) }, id: { read: entityId }, was: { read: int(LIMITS.counter) },
};
const UNDO_FILE: Shape<UndoStep> = {
  label: { read: text(2 * LIMITS.objName, { min: 1 }) },
  at: { read: revision, fallback: () => 0 },
  objects: {
    read: listOf((v, path, out) => {
      const item = readObject(v, path, out, STEP_OBJECT, 'relay');
      if (item === undefined || item.was === null || item.was.id === item.id) return item;
      return refuse(out, at(at(path, 'was'), 'id'), 'id-mismatch', 'запись не того объекта');
    }, { max: LIMITS.objects, unique: 'id' }),
  },
  block: { read: flag, optional: true },
  tokens: { read: listOf((v, path, out) => readObject(v, path, out, STEP_TOKEN, 'relay'), { max: LIMITS.tokens, unique: 'id' }), optional: true },
  counters: { read: listOf((v, path, out) => readObject(v, path, out, STEP_COUNTER, 'relay'), { max: LIMITS.counters }), optional: true },
};
const undoFile: Read<UndoStep> = (v, path, out) => readObject(v, path, out, UNDO_FILE, 'relay');

/** N1, N3 and N4 across the scene: what is past a cap goes, with a warning each; a model the index lacks is only reported. */
function fitScene(objects: SceneObject[], out: Issue[], refs: RefCtx): SceneObject[] {
  const kept: SceneObject[] = [];
  const ids = new Set<Id>();
  let zones = 0;
  let models = 0;
  objects.forEach((o, i) => {
    const path = `/objects/${i}`;
    const zone = o.body.kind === 'zone';
    const model = o.body.kind === 'shape' && o.body.shape.kind === 'model';
    if (ids.has(o.id)) return warn(out, path, 'invariant', `объект повторяется и пропущен: ${o.id}`);
    if (kept.length >= LIMITS.objects) return warn(out, path, 'count', `объектов ${atMost(LIMITS.objects)}: пропущен`);
    if (zone && zones >= LIMITS.zones) return warn(out, path, 'count', `зон ${atMost(LIMITS.zones)}: пропущена`);
    if (model && models >= LIMITS.objectModels) return warn(out, path, 'count', `моделей ${atMost(LIMITS.objectModels)}: пропущена`);
    ids.add(o.id);
    if (zone) zones++;
    if (model) models++;
    if (o.body.kind === 'shape' && o.body.shape.kind === 'model' && refs.asset && refs.asset(o.body.shape.asset) !== 'model') {
      warn(out, `${path}/body/shape/asset`, 'ref', 'такой модели нет среди файлов кампании');
    }
    kept.push(o);
  });
  const wrecks = kept.map((o) => o.wreck).filter((w): w is Wreck => w !== null);
  let pieces = wrecks.reduce((n, w) => n + w.pieces.length, 0);
  for (const w of [...wrecks].sort((a, b) => b.at - a.at)) {
    if (pieces <= LIMITS.pieces) break;
    if (w.pieces.length === 0) continue;
    pieces -= w.pieces.length;
    w.pieces = [];
    warn(out, '/objects', 'count', `обломков на сцене ${atMost(LIMITS.pieces)}: обломки одного разрушения убраны`);
  }
  return kept;
}

/**
 * The state file of a scene's objects. Lenient as `parseTableFile`: a member that is missing takes its default; a broken
 * object, wreck or journal step is left out with one warning that names its path; unknown keys are dropped at every
 * level. `refs.asset` reports a model shape whose asset is not a model of the index.
 */
export function parseObjectsFile(raw: unknown, scene: string, refs: RefCtx = {}): Result<ObjectsFile> {
  const out: Issue[] = [];
  const shape: Shape<ObjectsFile> = {
    scene: { read: sameAs(scene, 'сцена не совпадает с именем файла'), fallback: () => scene },
    block: { read: defaulted(flag, () => true), fallback: () => true },
    handsOff: { read: (v, path, out) => (defaulted(flag, () => false)(v, path, out, {}) === true ? true : null), optional: true },
    seq: { read: defaulted(revision, () => 0), fallback: () => 0 },
    objects: { read: sparedList(objectFile, 'объект пропущен'), fallback: () => [] },
    undo: { read: sparedList(undoFile, 'шаг журнала пропущен'), fallback: () => [] },
    redo: { read: sparedList(undoFile, 'шаг журнала пропущен'), fallback: () => [] },
  };
  const file = readObject(raw, '', out, shape, 'relay', FILE_KEYS);
  if (file === undefined) return finish<ObjectsFile>(file, out);
  if ((file as { handsOff?: true | null }).handsOff === null) delete file.handsOff;
  file.objects = fitScene(file.objects, out, refs);
  const lists = fitJournal(file.undo, file.redo, 'redo');
  if (lists.undo.length + lists.redo.length < file.undo.length + file.redo.length) {
    warn(out, '/undo', 'size', `журнал длиннее ${LIMITS.objectUndo} шагов или ${LIMITS.objectUndoBytes} байт: старые шаги убраны`);
  }
  return finish({ ...file, ...lists }, out);
}

const OBJECT_OPS: { [K in ObjectOp['kind']]: Shape<Extract<ObjectOp, { kind: K }>> } = {
  add: { kind: { read: exactly('add') }, items: { read: listOf(objectInit, { min: 1, max: LIMITS.objectsPerAdd }) } },
  patch: { kind: { read: exactly('patch') }, id: { read: entityId }, set: { read: objectPatch } },
  remove: { kind: { read: exactly('remove') }, ids: { read: OBJECT_IDS } },
  break: {
    kind: { read: exactly('break') },
    id: { read: entityId },
    hp: { read: int([LIMITS.hp[0], 0]), optional: true },
    wreck: { read: wreckInit },
    rest: { read: listOf(restInit, { max: LIMITS.restWrecks }), optional: true },
  },
  mend: { kind: { read: exactly('mend') }, id: { read: entityId } },
  sweep: { kind: { read: exactly('sweep') }, ids: { read: nullable(OBJECT_IDS) } },
  restore: { kind: { read: exactly('restore') }, ids: { read: OBJECT_IDS } },
  reset: { kind: { read: exactly('reset') }, scope: { read: oneOf('scene', 'all') } },
  undo: { kind: { read: exactly('undo') }, seq: { read: revision } },
  redo: { kind: { read: exactly('redo') }, seq: { read: revision } },
  rest: { kind: { read: exactly('rest') }, items: { read: listOf(restInit, { min: 1, max: LIMITS.restWrecks }) } },
  block: { kind: { read: exactly('block') }, on: { read: flag } },
  handsOff: { kind: { read: exactly('handsOff') }, on: { read: flag } },
  state: { kind: { read: exactly('state') }, id: { read: entityId }, to: { read: stateId } },
  move: {
    kind: { read: exactly('move') }, id: { read: entityId }, stop: { read: stopId, optional: true }, to: { read: MOTION_REQUEST.pose, optional: true },
    ms: { read: MOTION_MS, optional: true }, curve: { read: MOTION_CURVE, optional: true }, apex: { read: MOTION_APEX, optional: true },
  },
  carry: {
    kind: { read: exactly('carry') }, id: { read: entityId }, by: { read: nullable(carrierRef) }, offset: { read: vec3, optional: true },
    ry: { read: angle, optional: true },
  },
  give: { kind: { read: exactly('give') }, id: { read: entityId }, to: { read: entityId } },
  recall: { kind: { read: exactly('recall') }, id: { read: entityId }, at: { read: vec3 }, item: { read: objectInit, optional: true } },
  place: {
    kind: { read: exactly('place') }, id: { read: entityId }, at: { read: vec3 }, ry: { read: angle, optional: true }, ms: { read: MOTION_MS, optional: true },
    feet: { read: exactly(true), optional: true },
  },
  throw: {
    kind: { read: exactly('throw') }, id: { read: entityId }, at: { read: vec3, optional: true }, to: { read: entityId, optional: true },
    ms: { read: MOTION_MS, optional: true }, apex: { read: MOTION_APEX, optional: true },
  },
};
const taggedOp: Read<ObjectOp> = tagged('kind', OBJECT_OPS);
export const objectOp: Read<ObjectOp> = (v, path, out, got) => {
  const op = taggedOp(v, path, out, got);
  if (op?.kind === 'recall' && op.item !== undefined && (op.item.id !== op.id || op.item.body.kind !== 'piece')) {
    return refuse(out, at(path, 'item'), 'invariant', 'нужна часть сцены с тем же id');
  }
  if (op?.kind === 'throw' && (op.at === undefined) === (op.to === undefined)) return refuse(out, path, 'invariant', 'нужно одно из двух: at или to');
  if (op?.kind !== 'move') return op;
  if ((op.stop === undefined) === (op.to === undefined)) return refuse(out, path, 'invariant', 'нужно одно из двух: stop или to');
  if (op.apex !== undefined && op.curve !== 'arc') return refuse(out, at(path, 'apex'), 'invariant', 'высота бывает только у дуги (curve: arc)');
  return op;
};

const LIB_OPS: { [K in LibOp['kind']]: Shape<Extract<LibOp, { kind: K }>> } = {
  list: { kind: { read: exactly('list') } },
  save: { kind: { read: exactly('save') }, item: { read: libraryItem } },
  remove: { kind: { read: exactly('remove') }, id: { read: entityId } },
  restore: { kind: { read: exactly('restore') }, id: { read: entityId }, copy: { read: removedCopy } },
};
export const libOp: Read<LibOp> = tagged('kind', LIB_OPS);
