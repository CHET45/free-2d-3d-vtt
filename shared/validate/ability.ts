// The ability file (its card, remarks and the rules `leaves`, `roll`, `choice`, `does`) and the edits of the inspector.

import { asInt, asString, isPlainObject } from '../checkers.ts';
import { DEFAULT_COLOR } from '../figure.ts';
import type { TargetSpec } from '../foreign.ts';
import type { SchemaHooks } from '../hooks.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import { emblemIssue, ICON_FRAMES } from '../icon.ts';
import type { Ability, AbilityChoice, AbilityDoes, AbilityRoll, Id, ZoneLeave } from '../model.ts';
import type { BlockOp, JsonLeaf, RemarkOp, SaveOp } from '../protocol.ts';
import {
  at, color, decimal, entityId, exactly, FILE_KEYS, finish, flag, FORBIDDEN_KEYS, int, jsonObject, judged, kept, listOf, MULTILINE_NOTES, nullable,
  oneOf, positive, readObject, refuse, rigId, rollFormula, sameAs, tag, text, warn,
} from './common.ts';
import type { Read, RefCtx, Shape } from './common.ts';
import { OBJ_NAME, OBJ_NOTE, ROUNDS_ITEM, zoneLook } from './objects.ts';

/** Remark.block names a block by its id, at most 24 characters, or by its index, 0..31 (section 2.2 of the contract). */
const BLOCK_ID_MAX = 24;
const BLOCK_INDEX: readonly [number, number] = [0, 31];
/** A moment of an animation, which never runs longer than a cast is kept. */
const MOMENT: readonly [number, number] = [0, LIMITS.castMaxMs / 1000];

const blockRef: Read<string | number> = (v, path, out) => {
  if (typeof v === 'number') return kept(asInt(v, BLOCK_INDEX, path, out));
  if (typeof v === 'string') return kept(asString(v, BLOCK_ID_MAX, path, out, { min: 1 }));
  return refuse(out, path, 'type', 'ожидался id блока или его номер');
};

const DEFAULT_ICON = { glyph: '✦', color: DEFAULT_COLOR };

const REMARK_FILE: Shape<Ability['remarks'][number]> = {
  at: { read: positive },
  text: { read: text(LIMITS.remarkText, { min: 1, multiline: true }) },
  done: { read: flag, fallback: () => false },
  t: { read: decimal(MOMENT, 3), optional: true },
  block: { read: blockRef, optional: true },
  reply: { read: text(LIMITS.remarkText, { multiline: true }), optional: true },
};

/** An icon's emblem: plain SVG shapes by the rule of shared/icon.ts. */
const emblem: Read<string> = (v, path, out) => {
  if (typeof v !== 'string') return refuse(out, path, 'type', 'ожидалась строка с разметкой SVG');
  const issue = emblemIssue(v);
  return issue === null ? v : refuse(out, path, 'format', issue);
};

const ICON_FILE: Shape<Ability['icon']> = {
  glyph: { read: text(LIMITS.glyph, { min: 1 }), fallback: () => DEFAULT_ICON.glyph },
  color: { read: color, fallback: () => DEFAULT_ICON.color },
  frame: { read: oneOf(...ICON_FRAMES), optional: true },
  svg: { read: emblem, optional: true },
};

const REMARKS_FILE = listOf((v, path, out) => readObject(v, path, out, REMARK_FILE, 'file'), { max: LIMITS.remarks, unique: 'at' });

function abilityShape(id: Id, hooks: SchemaHooks): Shape<Ability> {
  return {
    id: { read: sameAs(id, 'id не совпадает с именем файла'), fallback: () => id },
    name: { read: text(LIMITS.abilityName, { min: 1 }) },
    status: { read: oneOf('draft', 'approved'), fallback: () => 'draft' },
    approvedTag: { read: tag('метка проверки'), optional: true },
    remarks: { read: REMARKS_FILE, fallback: () => [] },
    icon: { read: (v, path, out) => readObject(v, path, out, ICON_FILE, 'file'), fallback: () => ({ ...DEFAULT_ICON }) },
    description: { read: text(LIMITS.description, { multiline: true }), fallback: () => '' },
    source: { read: nullable(text(LIMITS.source)), fallback: () => null },
    gmNotes: { read: MULTILINE_NOTES, fallback: () => '' },
    cost: { read: text(LIMITS.cost), fallback: () => '' },
    range: { read: nullable(decimal(LIMITS.range, 2)), fallback: () => null },
    target: {
      // a broken range has its own error; the target hook may assume a valid one
      read: (v, path, out, got) => {
        if (!Object.hasOwn(got, 'range')) return undefined;
        return judged(v, LIMITS.targetBytes, path, out, (issues) => hooks.target(v, got.range as number | null, path, issues));
      },
    },
    leaves: { read: nullable(zoneLeave), optional: true },
    roll: { read: nullable(abilityRoll), optional: true },
    choice: { read: nullable(abilityChoice), optional: true },
    does: { read: nullable(abilityDoes), optional: true },
    castBy: { read: nullable(oneOf('gm')), optional: true },
    fx: {
      read: (v, path, out, got) => {
        if (!Object.hasOwn(got, 'target')) return undefined;
        const ability = { target: got.target as TargetSpec, range: got.range as number | null };
        return judged(v, LIMITS.fxBytes, path, out, (issues) => hooks.fx(v, ability, path, issues));
      },
    },
  };
}

/** `range` is validated before `target`, and `fx` only against a valid target. */
export function parseAbilityFile(raw: unknown, id: Id, hooks: SchemaHooks, _ctx?: RefCtx): Result<Ability> {
  const out: Issue[] = [];
  const a = readObject(raw, '', out, abilityShape(id, hooks), 'file', FILE_KEYS);
  if (a && a.description === '') warn(out, '/description', 'missing', 'нет описания для игроков');
  return finish(a, out);
}

const ZONE_LEAVE: Shape<ZoneLeave> = {
  look: { read: zoneLook },
  note: { read: OBJ_NOTE, optional: true },
  hp: { read: int(LIMITS.hpMax), optional: true },
  minutes: { read: (v, path, out, got) => v === 'ce' ? 'ce' : decimal([0.1, 99], 1)(v, path, out, got), optional: true },
  name: { read: OBJ_NAME, optional: true },
  color: { read: color, optional: true },
  height: { read: decimal([0.5, 65], 2), optional: true },
  radius: { read: decimal([0.5, 196], 2), optional: true },
  solid: { read: flag, optional: true },
  rounds: { read: ROUNDS_ITEM, optional: true },
  after: { read: decimal([0, 30], 3), optional: true },
};
const ABILITY_SAVE: Shape<NonNullable<AbilityRoll['save']>> = {
  stat: { read: int([0, 5]) },
  half: { read: exactly(true), optional: true },
};
const ABILITY_ROLL: Shape<AbilityRoll> = {
  attack: { read: listOf(entityId, { min: 1, max: 8, unique: true }), optional: true },
  hit: { read: (v, path, out, got) => (v === 'ce' ? 'ce' : rollFormula(v, path, out, got)), optional: true },
  damage: { read: (v, path, out, got) => rollFormula(v, path, out, got), optional: true },
  plus: { read: oneOf('ce', 'level'), optional: true },
  grows: { read: listOf(int(LIMITS.level), { min: 1, max: LIMITS.level[1], unique: true }), optional: true },
  heals: { read: exactly(true), optional: true },
  doubles: { read: (v, path, out, got) => rigId(v, path, out, got), optional: true },
  near: { read: decimal(LIMITS.range, 2), optional: true },
  save: { read: (v, path, out) => readObject(v, path, out, ABILITY_SAVE, 'file'), optional: true },
};
/** The most points a choice of an ability spends. */
export const CHOICE_POINTS = [0, 20] as const;
const ABILITY_CHOICE: Shape<AbilityChoice> = {
  kind: { read: exactly('energy') },
  counter: { read: entityId },
  name: { read: text(LIMITS.counterName, { min: 1 }), optional: true },
  min: { read: int(CHOICE_POINTS) },
  max: {
    read: (v, path, out, got) => {
      if (v === 'ce') return 'ce';
      const n = int(CHOICE_POINTS)(v, path, out, got);
      if (n !== undefined && typeof got.min === 'number' && n < got.min) return refuse(out, path, 'range', `не меньше min (${got.min})`);
      return n;
    },
  },
  area: { read: decimal([0, 120], 2), optional: true },
  height: { read: decimal([0, 65], 2), optional: true },
  hp: { read: int([0, 1000]), optional: true },
};
/** The rule `choice` of an ability file: how much cursed energy the caster puts in before aiming. */
export const abilityChoice: Read<AbilityChoice> = (v, path, out) => readObject(v, path, out, ABILITY_CHOICE, 'file');

type DoesOf<K extends AbilityDoes['kind']> = Extract<AbilityDoes, { kind: K }>;
const DOES_KINDS = ['swap', 'charge', 'extend', 'end', 'state', 'summon', 'dismiss', 'take', 'make'] as const;
const DOES: { [K in AbilityDoes['kind']]: Shape<DoesOf<K>> } = {
  swap: { kind: { read: exactly('swap') }, at: { read: decimal([0, 30], 3), optional: true } },
  charge: { kind: { read: exactly('charge') } },
  extend: { kind: { read: exactly('extend') }, of: { read: entityId }, turns: { read: int([1, 10]), optional: true } },
  end: { kind: { read: exactly('end') }, of: { read: entityId } },
  state: {
    kind: { read: exactly('state') },
    state: { read: (v, path, out, got) => rigId(v, path, out, got) },
    n: { read: (v, path, out, got) => (v === 'up' ? 'up' : decimal(LIMITS.stateN, 3)(v, path, out, got)), optional: true },
    max: { read: decimal(LIMITS.stateN, 3), optional: true },
    clear: { read: flag, optional: true },
  },
  summon: { kind: { read: exactly('summon') }, char: { read: entityId }, at: { read: decimal([0, 30], 3), optional: true } },
  dismiss: { kind: { read: exactly('dismiss') }, char: { read: entityId } },
  take: { kind: { read: exactly('take') } },
  make: {
    kind: { read: exactly('make') },
    from: { read: (v, path, out) => makeFrom(v, path, out, {}) },
    pay: { read: (v, path, out) => readObject(v, path, out, MAKE_PAY, 'file'), optional: true },
    check: { read: flag, optional: true },
    owner: { read: flag, optional: true },
  },
};

/** What a paid `make` takes: the counter, and the price over the item's own (0..10). */
const MAKE_PAY: Shape<NonNullable<DoesOf<'make'>['pay']>> = { counter: { read: entityId }, extra: { read: int([0, 10]), optional: true } };
const FROM_HINT = '{ "list": "<имя списка>" } или { "stash": true }';
/** Where a `make` takes its thing from: one list of the library, or the stash of the caster's sheet. */
const makeFrom: Read<DoesOf<'make'>['from']> = (v, path, out, got) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект', FROM_HINT);
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === 'stash' && v.stash === true) return { stash: true };
  if (keys.length !== 1 || keys[0] !== 'list') return refuse(out, path, 'format', 'ровно одно из двух', FROM_HINT);
  const list = entityId(v.list, at(path, 'list'), out, got);
  return list === undefined ? undefined : { list };
};
/** The rule `does` of an ability file: what a cast changes on the table besides its animation. */
export const abilityDoes: Read<AbilityDoes> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { "kind": … }');
  const kind = v.kind as AbilityDoes['kind'];
  if (!(DOES_KINDS as readonly string[]).includes(kind)) return refuse(out, at(path, 'kind'), 'format', `одно из: ${DOES_KINDS.join(', ')}`);
  return readObject(v, path, out, DOES[kind] as Shape<AbilityDoes>, 'file');
};

/** The rule `roll` of an ability file: what a cast rolls by itself. */
export const abilityRoll: Read<AbilityRoll> = (v, path, out) => readObject(v, path, out, ABILITY_ROLL, 'file');

/** The rule `leaves` of an ability file; a file keeps a key it does not know, with a warning. */
export const zoneLeave: Read<ZoneLeave> = (v, path, out) => readObject(v, path, out, ZONE_LEAVE, 'file');

const inside = (root: string, ...shapes: object[]): string[] => shapes.flatMap((s) => Object.keys(s)).map((key) => `${root}.${key}`);
/** Every field of an ability file but those of `target` and `fx`, by dotted paths; a rule of `does` has its kind in the path. The table of docs/abilities.md is held to it (tools/reference.test.mjs). */
export const abilityPaths = (): string[] => [
  ...FILE_KEYS, ...Object.keys(abilityShape('', {} as SchemaHooks)),
  ...inside('remarks', REMARK_FILE), ...inside('icon', ICON_FILE), ...inside('leaves', ZONE_LEAVE),
  ...inside('roll', ABILITY_ROLL), ...inside('roll.save', ABILITY_SAVE), ...inside('choice', ABILITY_CHOICE),
  ...DOES_KINDS.flatMap((kind) => inside(`does.${kind}`, DOES[kind])), ...inside('does.make.pay', MAKE_PAY),
];

/** The parts of an ability the inspector may edit: a leaf on its own, or something inside one of its objects. */
const SAVE_ROOTS: Record<string, 'leaf' | 'inside'> = {
  name: 'leaf', description: 'leaf', source: 'leaf', gmNotes: 'leaf', cost: 'leaf', range: 'leaf', icon: 'inside', target: 'inside', fx: 'inside', roll: 'inside', choice: 'inside',
};
const SAVE_HINT = '/name, /icon/…, /description, /source, /gmNotes, /cost, /range, /target/…, /roll/…, /choice/…, /fx/…';

const savePath: Read<string> = (v, path, out) => {
  const no = (msg: string) => refuse(out, path, 'format', msg, SAVE_HINT);
  if (typeof v !== 'string' || !v.startsWith('/')) return no('путь вида /fx/blocks/0/dur');
  const raw = v.slice(1).split('/');
  if (raw.some((s) => /~(?![01])/.test(s))) return no('в пути ~ пишется только как ~0 или ~1');
  const segments = raw.map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (segments.some((s) => FORBIDDEN_KEYS.has(s))) return no('в пути запрещённое имя ключа');
  const root = Object.hasOwn(SAVE_ROOTS, segments[0]) ? SAVE_ROOTS[segments[0]] : undefined;
  if (root === undefined) return no(`поле ${JSON.stringify(segments[0])} так не меняется`);
  if (root === 'leaf' && segments.length !== 1) return no('у этого поля нет частей');
  if (root === 'inside' && segments.length < 2) return no('путь ведёт внутрь объекта, например /fx/blocks/0/dur');
  // a file keeps a key it does not know, the inspector does not bring one in
  const [, part, rule] = segments;
  if (segments[0] === 'choice' && !(segments.length === 2 && Object.hasOwn(ABILITY_CHOICE, part))) return no(`поле ${JSON.stringify(segments.slice(0, 3).join('/'))} так не меняется`);
  if (segments[0] === 'roll' && !(Object.hasOwn(ABILITY_ROLL, part) && (segments.length === 2 || (segments.length === 3 && part === 'save' && Object.hasOwn(ABILITY_SAVE, rule))))) return no(`поле ${JSON.stringify(segments.slice(0, 3).join('/'))} так не меняется`);
  return v;
};

const isScalar = (x: unknown) => x === null || typeof x === 'string' || typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x));
const plainNumber = <T>(x: T): T => (typeof x === 'number' ? ((x + 0) as T) : x);

const leaf: Read<JsonLeaf> = (v, path, out) => {
  const no = () => refuse(out, path, 'type', 'ожидалось простое значение: строка, число, true, false, null или список из них');
  if (isScalar(v)) return plainNumber(v as JsonLeaf);
  if (!Array.isArray(v)) return no();
  const items: Array<string | number | boolean | null> = [];
  for (let i = 0; i < v.length; i++) {
    const x: unknown = v[i];
    if (!isScalar(x)) return no();
    items.push(plainNumber(x as string | number | boolean | null));
  }
  return items;
};

const SET_OP: Shape<{ path: string; value: JsonLeaf }> = { path: { read: savePath }, value: { read: leaf } };
const REMOVE_OP: Shape<{ path: string; remove: true }> = { path: { read: savePath }, remove: { read: exactly(true) } };

export const saveOp: Read<SaveOp> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { path, value } или { path, remove: true }');
  return Object.hasOwn(v, 'remove') ? readObject(v, path, out, REMOVE_OP, 'request') : readObject(v, path, out, SET_OP, 'request');
};

/** A block's place in the list; whether there is such a block is asked of the ability. */
const PLACE = int([0, 255]);
const BLOCK_OPS: { [K in BlockOp['kind']]: Shape<Extract<BlockOp, { kind: K }>> } = {
  add: { kind: { read: exactly('add') }, block: { read: jsonObject(LIMITS.fxBytes) }, to: { read: PLACE, optional: true } },
  remove: { kind: { read: exactly('remove') }, at: { read: PLACE } },
  move: { kind: { read: exactly('move') }, at: { read: PLACE }, to: { read: PLACE } },
};
export const blockOp: Read<BlockOp> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { kind, … }');
  const kind = v.kind;
  if (kind !== 'add' && kind !== 'remove' && kind !== 'move') return refuse(out, at(path, 'kind'), 'format', 'одно из: add, remove, move');
  return readObject<BlockOp>(v, path, out, BLOCK_OPS[kind] as Shape<BlockOp>, 'request');
};

const REMARK_OPS: { [K in RemarkOp['kind']]: Shape<Extract<RemarkOp, { kind: K }>> } = {
  add: {
    kind: { read: exactly('add') },
    text: { read: text(LIMITS.remarkText, { min: 1, multiline: true }) },
    t: { read: decimal(MOMENT, 3), optional: true },
    block: { read: blockRef, optional: true },
  },
  done: { kind: { read: exactly('done') }, at: { read: positive }, done: { read: flag } },
  remove: { kind: { read: exactly('remove') }, at: { read: positive } },
};
const REMARK_OP_NAMES = Object.keys(REMARK_OPS).join(', ');

export const remarkOp: Read<RemarkOp> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { kind, … }');
  const kind = v.kind;
  if (kind !== 'add' && kind !== 'done' && kind !== 'remove') {
    return refuse(out, at(path, 'kind'), 'format', `одно из: ${REMARK_OP_NAMES}`, REMARK_OP_NAMES);
  }
  return readObject<RemarkOp>(v, path, out, REMARK_OPS[kind] as Shape<RemarkOp>, 'request');
};
