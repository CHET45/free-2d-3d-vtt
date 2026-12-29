// The table file of a scene: figurines with their states, act and lasting effects, the round counter, and the
// requests of a path and of the rounds.

import { copyJson, isPlainObject } from '../checkers.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type {
  ActTarget, Carrier, EffectBlock, Id, PathSeg, TableFile, Token, TokenAct, TokenAura, TokenEffect, TokenState, TokenSummon, TurnState, Vec3,
} from '../model.ts';
import { PATH, PATH_KINDS } from '../path.ts';
import { leaveQueue, readRound } from '../turn.ts';
import { storedUp } from '../surface.ts';
import type { ActReq, PathReq, StateReq, TurnOp } from '../protocol.ts';
import {
  angle, at, atMost, color, decimal, entityId, exactly, FILE_KEYS, finish, flag, int, jsonBytes, listOf, nullable, oneOf, readObject,
  refuse, rigId, sameAs, spared, surfaceUp, text, vec3, warn,
} from './common.ts';
import type { Mode, Read, RefCtx, Shape } from './common.ts';
import { SHEET_FILE, vitalsFile } from './character.ts';
import { spareCarrier } from './objects.ts';

export const LABEL = text(LIMITS.label, { min: 1 });
/** The same from a page: half of a pair says that the page cut an emoji, and is refused; in a file it is replaced like any other. */
export const ASKED_LABEL: Read<string> = (v, path, out, ctx) =>
  (typeof v === 'string' && /\p{Cs}/u.test(v) ? refuse(out, path, 'format', 'в имени половина знака: он обрезан посередине') : LABEL(v, path, out, ctx));

// ── A rig's states and act ───────────────────────────────────────────────────

const tokenState = (mode: Mode): Read<TokenState> => (v, path, out) =>
  readObject<TokenState>(v, path, out, {
    id: { read: rigId },
    n: { read: decimal(LIMITS.stateN, 3), optional: true },
    name: { read: text(LIMITS.abilityName, { min: 1 }), optional: true },
    round: { read: int(LIMITS.rounds), optional: true },
  }, mode);
export const tokenStates = (mode: Mode): Read<TokenState[]> => listOf(tokenState(mode), { max: LIMITS.tokenStates, unique: 'id' });
const TARGET_KEYS = ['p', 'token', 'object'] as const;
/** One of a world point, a figurine or an object. */
const actTarget = (mode: Mode): Read<ActTarget> => (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { p } или { token } или { object }');
  const keys = TARGET_KEYS.filter((k) => v[k] !== undefined);
  if (keys.length !== 1) return refuse(out, path, 'invariant', 'цель одна: точка p, фигурка token или объект object');
  const key = keys[0];
  if (key === 'p') return readObject<{ p: Vec3 }>(v, path, out, { p: { read: vec3 } }, mode);
  if (key === 'token') return readObject<{ token: Id }>(v, path, out, { token: { read: entityId } }, mode);
  return readObject<{ object: Id }>(v, path, out, { object: { read: entityId } }, mode);
};
const ACT_STORED: Shape<TokenAct> = {
  id: { read: rigId }, t0: { read: int([0, Number.MAX_SAFE_INTEGER]) }, target: { read: actTarget('relay'), optional: true },
};
const ACT_REQ: Shape<ActReq> = { id: { read: rigId }, target: { read: actTarget('request'), optional: true } };
export const actReq: Read<ActReq> = (v, path, out) => readObject(v, path, out, ACT_REQ, 'request');
const STATE_REQ: Shape<StateReq> = { id: { read: rigId }, n: { read: nullable(decimal(LIMITS.stateN, 3)), optional: true } };
export const stateReq: Read<StateReq> = (v, path, out) => readObject(v, path, out, STATE_REQ, 'request');

// ── Lasting effects ─────────────────────────────────────────────────────
// The server writes them from a validated cast; a hand that edits the file gets the shape checked, and a page compiles the
// block as it compiles a cast's, so a block it cannot read draws nothing.

const CODE_EFFECT_ID = /^[a-z][a-z0-9-]{0,23}$/;
const effectBlock: Read<EffectBlock> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался блок { "type": "code", "effect": … }');
  const bytes = jsonBytes(v);
  if (bytes === null || bytes > LIMITS.effectBlockBytes) return refuse(out, path, 'limit', `блок эффекта не больше ${LIMITS.effectBlockBytes} байт`);
  const block = readObject<EffectBlock>(v, path, out, {
    type: { read: exactly('code') },
    effect: { read: (x, p, o) => (typeof x === 'string' && CODE_EFFECT_ID.test(x) ? x : refuse(o, p, 'format', 'имя эффекта кода')) },
    dur: { read: decimal([0, 3_600], 3), optional: true },
    params: { read: (x, p, o) => (isPlainObject(x) ? (copyJson(x) as Record<string, unknown>) : refuse(o, p, 'type', 'ожидался объект параметров')), optional: true },
  }, 'relay');
  return block;
};
const effectPalette: Read<Record<string, string>> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект цветов');
  const keys = Object.keys(v);
  if (keys.length > 8) return refuse(out, path, 'count', 'не больше 8 цветов');
  const palette: Record<string, string> = {};
  for (const k of keys) {
    if (!/^[a-z][a-z0-9]{0,11}$/.test(k)) return refuse(out, `${path}/${k}`, 'format', 'имя цвета');
    const c = color(v[k], `${path}/${k}`, out, {});
    if (c === undefined) return undefined;
    palette[k] = c;
  }
  return palette;
};
const EFFECT_ENDS: Shape<{ left: number; of: number }> = { left: { read: int([-99, 99]) }, of: { read: int([1, 99]) } };
/** What is left of an effect; one of the old fight by turns (`{ from, left }`, starts of the caster's turn) reads as that many rounds. */
const effectEnds: Read<{ left: number; of: number }> = (v, path, out) => {
  if (isPlainObject(v) && Object.hasOwn(v, 'from') && !Object.hasOwn(v, 'of') && typeof v.left === 'number') {
    const left = Math.max(1, Math.min(99, Math.round(v.left)));
    return { left, of: left };
  }
  const r = readObject(v, path, out, EFFECT_ENDS, 'relay');
  return r === undefined ? undefined : { left: Math.min(r.left, r.of), of: r.of };
};
const EFFECT_STORED: Shape<TokenEffect> = {
  id: { read: entityId },
  block: { read: effectBlock },
  palette: { read: effectPalette, optional: true },
  color: { read: color },
  t0: { read: int([0, Number.MAX_SAFE_INTEGER]) },
  seed: { read: int([0, 0xffff_ffff]) },
  ability: { read: entityId },
  name: { read: text(LIMITS.abilityName, { min: 1 }) },
  by: { read: entityId },
  ends: { read: nullable(effectEnds) },
  round: { read: int(LIMITS.rounds), optional: true },
  defense: { read: (v, path, out) => (v === 'ce' ? 'ce' : int([-10, 10])(v, path, out, {})), optional: true },
  // the limits of LASTS_COUNT_CHARS, LASTS_STAGE_CHARS and LASTS_STAGES of shared/fx/compile.ts
  count: { read: text(24, { min: 1 }), optional: true },
  stages: { read: listOf(text(160, { min: 1 }), { max: 8 }), optional: true },
  hidden: { read: exactly(true), optional: true },
  to: { read: listOf(text(LIMITS.playerName, { min: 1 }), { max: LIMITS.players }), optional: true },
};
/** The lasting effects of a figurine as the table file keeps them; one that does not read is dropped with a warning. */
const tokenEffects: Read<TokenEffect[]> = (v, path, out) => {
  const one = spared((x, p, o) => readObject(x, p, o, EFFECT_STORED, 'relay'), 'эффект убран');
  if (!Array.isArray(v)) return refuse(out, path, 'type', 'ожидался список [ … ]');
  const list: TokenEffect[] = [];
  v.forEach((x, i) => {
    const e = one(x, `${path}/${i}`, out);
    if (e !== undefined && !list.some((y) => y.id === e.id)) list.push(e);
  });
  return list.slice(-LIMITS.tokenEffects);
};

/** Who called a summoned figurine and the server moment it shows from. */
const TOKEN_SUMMON: Shape<TokenSummon> = { by: { read: entityId }, since: { read: int([0, Number.MAX_SAFE_INTEGER]) } };
const tokenSummon: Read<TokenSummon> = (v, path, out) => readObject(v, path, out, TOKEN_SUMMON, 'file');

const TOKEN_AURA: Shape<TokenAura> = { r: { read: decimal(LIMITS.auraFeet, 1) }, color: { read: color }, gm: { read: exactly(true), optional: true } };
export const tokenAura = (mode: Mode): Read<TokenAura> => (v, path, out) => readObject(v, path, out, TOKEN_AURA, mode);

/** The way of a last move is the server's memory, never the file's: a `path` in a file is left out without a word. */
const TOKEN_FILE: Shape<Omit<Token, 'path'>> = {
  id: { read: entityId },
  char: { read: entityId },
  p: { read: vec3 },
  ry: { read: angle, fallback: () => 0 },
  up: { read: surfaceUp, optional: true },
  hidden: { read: flag, fallback: () => false },
  label: { read: nullable(LABEL), fallback: () => null },
  vitals: { read: nullable(vitalsFile), fallback: () => null },
  carrier: { read: (v, path, out) => spareCarrier(v, path, out) ?? null, optional: true },
  conditions: { read: SHEET_FILE.conditions, optional: true },
  deathSaves: { read: SHEET_FILE.deathSaves, optional: true },
  states: { read: (v, path, out) => spared(tokenStates('relay'), 'состояния убраны')(v, path, out) ?? null, optional: true },
  act: { read: (v, path, out) => spared((x, p, o) => readObject(x, p, o, ACT_STORED, 'relay'), 'действие убрано')(v, path, out) ?? null, optional: true },
  effects: { read: (v, path, out) => spared(tokenEffects, 'эффекты убраны')(v, path, out) ?? null, optional: true },
  summon: { read: (v, path, out) => spared(tokenSummon, 'отметка призыва убрана')(v, path, out) ?? null, optional: true },
  encounter: { read: (v, path, out) => spared(entityId, 'отметка заготовки убрана')(v, path, out) ?? null, optional: true },
  aura: { read: (v, path, out) => spared(tokenAura('file'), 'аура убрана')(v, path, out) ?? null, optional: true },
  height: { read: (v, path, out) => spared(int(LIMITS.heightFeet), 'высота убрана')(v, path, out) ?? null, optional: true },
  openHp: { read: (v, path, out) => spared(exactly(true), 'показ хитов убран')(v, path, out) ?? null, optional: true },
  toldDown: { read: (v, path, out) => spared(exactly(true), 'отметка о павшем убрана')(v, path, out) ?? null, optional: true },
};
/** A token as the file holds it; an up of +Y is a floor, which a token keeps as no up at all and never writes back. */
const tokenFile: Read<Token> = (v, path, out) => {
  const t: Token | undefined = readObject(v, path, out, TOKEN_FILE, 'file', ['path']);
  if (t?.up && storedUp(t.up) === undefined) delete t.up;
  if (t && (t as { carrier?: Carrier | null }).carrier === null) delete t.carrier;
  // only a template's figurine keeps them, and only what holds something
  if (t && (t.vitals === null || t.conditions?.length === 0)) delete t.conditions;
  if (t && (t.vitals === null || (t.deathSaves?.ok === 0 && t.deathSaves.fail === 0))) delete t.deathSaves;
  // a member that did not read, or no states at all, is left out: the token has none
  if (t && ((t as { states?: TokenState[] | null }).states === null || t.states?.length === 0)) delete t.states;
  if (t && (t as { act?: TokenAct | null }).act === null) delete t.act;
  if (t && ((t as { effects?: TokenEffect[] | null }).effects === null || t.effects?.length === 0)) delete t.effects;
  if (t && (t as { summon?: TokenSummon | null }).summon === null) delete t.summon;
  if (t && (t as { encounter?: string | null }).encounter === null) delete t.encounter;
  if (t && (t as { aura?: TokenAura | null }).aura === null) delete t.aura;
  // on the floor: kept as no height at all
  if (t && ((t as { height?: number | null }).height === null || t.height === 0)) delete t.height;
  if (t && (t as { openHp?: true | null }).openHp === null) delete t.openHp;
  if (t && (t as { toldDown?: true | null }).toldDown === null) delete t.toldDown;
  return t;
};

/**
 * The round counter of the table never fails the table: a counter, or a file of the old fight by turns, reads as its round
 * (at least the first); anything else gives round 1 and one warning, so the figurines always load.
 */
const turnFile: Read<TurnState | null> = (v, path, out) => {
  if (v === null) return null;
  const t = readRound(v);
  if (t !== null) return t;
  warn(out, path, 'invariant', 'счётчик раундов не читается и сброшен на первый раунд');
  return null;
};

/**
 * The figurines of a table file. Over the cap the file is refused; a figurine that does not read, or repeats an id, is left
 * out with one warning that names it: one hand-broken token never costs the whole table (the server keeps the bytes).
 */
const tokenList: Read<Token[]> = (v, path, out) => {
  if (!Array.isArray(v)) return refuse(out, path, 'type', 'ожидался список [ … ]');
  if (v.length > LIMITS.tokens) return refuse(out, path, 'count', `${atMost(LIMITS.tokens)}, а здесь ${v.length}`);
  const one = spared(tokenFile, 'фигурка пропущена');
  const seen = new Set<string>();
  const items: Token[] = [];
  for (let i = 0; i < v.length; i++) {
    const t = one(v[i], at(path, i), out);
    if (t === undefined) continue;
    if (seen.has(t.id)) {
      warn(out, at(at(path, i), 'id'), 'invariant', `фигурка пропущена: id повторяется: ${t.id}`);
      continue;
    }
    seen.add(t.id);
    items.push(t);
  }
  return items;
};

export function parseTableFile(raw: unknown, scene: string, ctx: RefCtx = {}): Result<TableFile> {
  const out: Issue[] = [];
  const shape: Shape<TableFile> = {
    scene: { read: sameAs(scene, 'сцена не совпадает с именем файла'), fallback: () => scene },
    tokens: { read: tokenList, fallback: () => [] },
    turn: { read: turnFile, optional: true },
  };
  const table = readObject(raw, '', out, shape, 'file', FILE_KEYS);
  const character = ctx.character;
  if (table?.turn?.queue) {
    // a figurine that is not on the table has no turn
    const here = new Set(table.tokens.map((t) => t.id));
    for (const s of table.turn.queue.list) if (!here.has(s.token)) table.turn = leaveQueue(table.turn ?? null, s.token);
  }
  if (table && character) {
    table.tokens.forEach((t, i) => {
      if (!character(t.char)) warn(out, `/tokens/${i}/char`, 'ref', 'персонажа с таким id нет');
    });
  }
  return finish(table, out);
}

const TURN_OPS: { [K in TurnOp['kind']]: Shape<Extract<TurnOp, { kind: K }>> } = {
  next: { kind: { read: exactly('next') }, round: { read: int(LIMITS.rounds), optional: true } },
  back: { kind: { read: exactly('back') }, round: { read: int(LIMITS.rounds), optional: true }, at: { read: nullable(entityId), optional: true } },
  queue: { kind: { read: exactly('queue') }, on: { read: flag } },
  pass: { kind: { read: exactly('pass') }, round: { read: int(LIMITS.rounds), optional: true }, at: { read: nullable(entityId), optional: true }, unseen: { read: exactly(true), optional: true } },
  done: { kind: { read: exactly('done') }, round: { read: int(LIMITS.rounds) }, at: { read: entityId } },
  end: { kind: { read: exactly('end') }, conditions: { read: flag, optional: true }, zones: { read: flag, optional: true } },
  at: { kind: { read: exactly('at') }, token: { read: entityId } },
  join: { kind: { read: exactly('join') }, tokens: { read: listOf(entityId, { min: 1, max: LIMITS.tokens }) }, roll: { read: exactly(true), optional: true } },
  leave: { kind: { read: exactly('leave') }, token: { read: entityId } },
  init: { kind: { read: exactly('init') }, token: { read: entityId }, init: { read: nullable(decimal(LIMITS.initiative, 2)) } },
  roll: { kind: { read: exactly('roll') } },
};
const TURN_OP_NAMES = Object.keys(TURN_OPS).join(', ');
const isTurnKind = (k: unknown): k is TurnOp['kind'] => typeof k === 'string' && Object.hasOwn(TURN_OPS, k);

export const turnOp: Read<TurnOp> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { kind }');
  const kind = v.kind;
  if (!isTurnKind(kind)) return refuse(out, at(path, 'kind'), 'format', `одно из: ${TURN_OP_NAMES}`, TURN_OP_NAMES);
  return readObject<TurnOp>(v, path, out, TURN_OPS[kind] as Shape<TurnOp>, 'request');
};

// A move with a path: the segments of one kind of movement each, every one starting where the one before it ended.

/** The kinds of segment that may carry grip points. */
const GRIPPED: ReadonlySet<string> = new Set(['swing', 'climb', 'ceiling']);
const PATH_SEG: Shape<PathSeg> = {
  kind: { read: oneOf(...PATH_KINDS) },
  points: { read: listOf(vec3, { min: 2, max: LIMITS.pathPoints }) },
  up: { read: surfaceUp },
  holds: {
    read: (v, path, out, got) => (typeof got.kind === 'string' && GRIPPED.has(got.kind)
      ? listOf(vec3, { min: 1, max: LIMITS.pathPoints })(v, path, out, got)
      : refuse(out, path, 'invariant', 'точки хвата бывают только у участков swing, climb и ceiling')),
    optional: true,
  },
};
/**
 * A swing hangs on its grips: it has at least one. A climb and a crawl under a ceiling may name the edges a hand takes
 * (the grips a figurine keeps when it rests at the end); every other kind has none.
 */
const pathSeg: Read<PathSeg> = (v, path, out) => {
  const s = readObject(v, path, out, PATH_SEG, 'request');
  if (s?.kind === 'swing' && s.holds === undefined) return refuse(out, at(path, 'holds'), 'missing', 'у участка swing есть точки хвата');
  return s;
};
/** Any finite pace a page may ask; the server keeps it within LIMITS.pathSpeed. */
const PATH_PACE: readonly [number, number] = [0, 1_000];
const PATH_REQ: Shape<PathReq> = {
  segs: { read: listOf(pathSeg, { min: 1, max: LIMITS.pathSegments }) },
  speed: { read: decimal(PATH_PACE, 3), optional: true },
};
/** Read after `final`, which a path needs to be. */
export const pathReq: Read<PathReq> = (v, path, out, got) => {
  const r = readObject(v, path, out, PATH_REQ, 'request');
  if (r === undefined) return undefined;
  if (got.final !== true) return refuse(out, path, 'invariant', 'ход с путём всегда окончательный: final: true');
  const points = r.segs.reduce((n, s) => n + s.points.length + (s.holds?.length ?? 0), 0);
  if (points > LIMITS.pathPoints) return refuse(out, at(path, 'segs'), 'count', `точек во всём пути (с точками хвата) ${atMost(LIMITS.pathPoints)}, а здесь ${points}`);
  for (let i = 1; i < r.segs.length; i++) {
    const end = r.segs[i - 1].points[r.segs[i - 1].points.length - 1];
    const start = r.segs[i].points[0];
    if (Math.hypot(start[0] - end[0], start[1] - end[1], start[2] - end[2]) > PATH.JOIN) {
      return refuse(out, at(at(at(at(path, 'segs'), i), 'points'), 0), 'invariant', 'участок пути начинается там, где кончился предыдущий');
    }
  }
  return r;
};
