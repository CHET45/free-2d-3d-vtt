// The character file and the sheet of version 2: its parts as a file and as a request gives them, and the requests
// that change a character (its patch, counters, vitals and the sheet ops).

import { isPlainObject } from '../checkers.ts';
import { conditionId } from '../conditions.ts';
import type { ConditionSet } from '../conditions.ts';
import type { RestKind } from '../rest.ts';
import { normalizeLook } from '../figure.ts';
import type { SchemaHooks } from '../hooks.ts';
import { cleanName, nameKey } from '../ids.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import { inventoryAuthors, isBonusRef, isOverrideKey, isRollRef, isSkill, overrideRange, settleAuthors, SKILLS } from '../sheet.ts';
import { defaultBar, defaultBio, defaultCharacter, defaultDice, defaultRecords } from '../model.ts';
import type {
  Attitude, Bar, BarCell, Bonus, BonusTarget, Character, Condition, ConditionRounds, Counter, CounterReset, DeathSaves, DiceLook,
  DiceMaterial, FeatureSource, FeatureWhen, Id, ItemAttack, ItemPlace, Look, Prof, QuickLine, Records, SectionRow, Vis, Vitals,
} from '../model.ts';
import type {
  CharPatch, CounterOp, SheetElements, SheetList, SheetOp, SheetSet, TextEdit, TokenCondition, VitalsSet,
} from '../protocol.ts';
import {
  at, atMost, clampedInt, color, entityId, exactly, FILE_KEYS, finish, flag, image, int, judged, listOf, mapOf, MULTILINE_NOTES, nullable,
  oneOf, positive, readObject, refuse, sameAs, tag, tagged, text, warn,
} from './common.ts';
import type { Member, Mode, Read, RefCtx, Shape } from './common.ts';

/** A player's name as the owner of a character: stored cleaned; cleaning may not change whose name it is. */
const ownerName: Read<string> = (v, path, out) => {
  if (typeof v !== 'string') return refuse(out, path, 'type', 'ожидалась строка');
  const name = cleanName(v);
  if (name === '') return refuse(out, path, 'format', 'имя пустое или зарезервировано');
  if (nameKey(name) !== nameKey(v)) return refuse(out, path, 'length', `имя не длиннее ${LIMITS.playerName} символов`);
  return name;
};

const lookOf = (hooks: SchemaHooks): Read<Look> => (v, path, out) => judged(v, LIMITS.lookBytes, path, out, (issues) => hooks.look(v, path, issues));

/** The defaults of a sheet, as the model makes them. */
const BLANK = defaultCharacter('blank', 'npc', '', null, normalizeLook({}));

const STATS = listOf(int(LIMITS.stat), { exact: BLANK.stats.length });
const ABILITY_IDS = listOf(entityId, { max: LIMITS.abilitiesPerChar, unique: true });

const COUNTER_FILE: Shape<Counter> = {
  id: { read: entityId },
  name: { read: text(LIMITS.counterName, { min: 1 }) },
  cur: { read: int(LIMITS.counter), fallback: () => 0 },
  max: { read: nullable(int(LIMITS.counter)), fallback: () => null },
  reset: { read: oneOf<CounterReset>('none', 'short', 'long'), fallback: () => 'none' },
  pinned: { read: flag, fallback: () => true },
  resource: { read: entityId, optional: true },
};
const counterFile: Read<Counter> = (v, path, out) => readObject(v, path, out, COUNTER_FILE, 'file');

const VITALS_FILE: Shape<Vitals> = {
  hp: { read: int(LIMITS.hp), fallback: () => BLANK.vitals.hp },
  hpMax: { read: int(LIMITS.hpMax), fallback: () => BLANK.vitals.hpMax },
  hpTemp: { read: int(LIMITS.hpTemp), fallback: () => BLANK.vitals.hpTemp },
  counters: { read: listOf(counterFile, { max: LIMITS.counters, unique: 'id' }), fallback: () => [] },
};
export const vitalsFile: Read<Vitals> = (v, path, out) => readObject(v, path, out, VITALS_FILE, 'file');
const blankVitals = (): Vitals => ({ hp: BLANK.vitals.hp, hpMax: BLANK.vitals.hpMax, hpTemp: BLANK.vitals.hpTemp, counters: [] });

// ── The sheet of version 2 ───────────────────────────────────────────────────

const STAT_INDEX: readonly [number, number] = [0, 5];
const statIndex = int(STAT_INDEX);
const prof: Read<Prof> = (v, path, out) => (v === 0 || v === 1 || v === 2 ? v : refuse(out, path, 'format', 'одно из: 0, 1, 2', '0, 1, 2'));
const VIS = oneOf<Vis>('me', 'gm', 'party');
/** The visibility of each author's items of the inventory, by nameKey ('' the GM). */
const INVENTORY_VIS: Read<Record<string, Vis>> = (v, path, out) =>
  mapOf((k) => k.length <= LIMITS.playerName * 4, VIS, LIMITS.inventoryAuthors, 'автор')(v, path, out, {});
/** nameKey of the player a 'me' element belongs to; the server stamps it, a request never names it. */
/** nameKey of the writer of a private element; '' the GM (GM_AUTHOR in shared/sheet.ts). */
const AUTHOR: Member = { read: text(LIMITS.playerName * 4), optional: true };

/** Lists with elements not everybody reads have none here: a writer's limit counts what he gets (shared/sheet-ops.ts). */
const SHEET_LIST_MAX: Record<SheetList, number | undefined> = {
  customSkills: LIMITS.customSkills, attacks: LIMITS.attacks, features: LIMITS.features, sections: LIMITS.sections,
  bio: undefined, people: undefined, diary: undefined, items: undefined, pages: undefined,
};

function sectionRow(mode: Mode): Read<SectionRow> {
  const label = { read: text(LIMITS.shortText), fallback: () => '' };
  return tagged<SectionRow>('kind', {
    text: { id: { read: entityId }, kind: { read: exactly('text') }, label, text: { read: text(LIMITS.featureText, { multiline: true }), fallback: () => '' } },
    number: { id: { read: entityId }, kind: { read: exactly('number') }, label, n: { read: int(LIMITS.counter), fallback: () => 0 } },
    counter: { id: { read: entityId }, kind: { read: exactly('counter') }, label, counter: { read: entityId } },
    roll: { id: { read: entityId }, kind: { read: exactly('roll') }, label, formula: { read: text(LIMITS.formula), fallback: () => '' } },
    list: {
      id: { read: entityId }, kind: { read: exactly('list') }, label,
      items: { read: listOf(text(LIMITS.shortText, { min: 1 }), { max: LIMITS.listItems }), fallback: () => [] },
    },
  }, mode);
}

const rollRef: Read<string> = (v, path, out) =>
  typeof v === 'string' && isRollRef(v) ? v : refuse(out, path, 'format', 'бросок листа: stat.N, save.N, skill.<навык>, custom.<id>, init или ce');

/** A manual replacement, within the range of its key (`got.key`: the map's key, or the op's). */
const overrideValue: Read<number> = (v, path, out, got) => int(overrideRange(typeof got.key === 'string' ? got.key : ''))(v, path, out, got);
/** A bonus's ref: null, or one of the numbers its target names (isBonusRef); a target without refs takes null only. */
const bonusRef: Read<string | null> = (v, path, out, got) => {
  const ref = nullable(text(LIMITS.label, { min: 1 }))(v, path, out, got);
  if (ref === undefined || typeof got.to !== 'string' || isBonusRef(got.to, ref)) return ref;
  return refuse(out, path, 'invariant', ['save', 'skill', 'hit'].includes(got.to)
    ? 'уточнение цели: номер характеристики 0–5, навык или custom.<id>, id атаки'
    : 'у этой цели нет уточнения: ref должен быть null');
};

/** The readers of the sheet's parts in one mode: lenient in a file, strict in a request. */
function sheetReaders(mode: Mode) {
  const obj = <T>(shape: Shape<T>): Read<T> => (v, path, out) => readObject(v, path, out, shape, mode);
  const list = <T>(item: Read<T>, max: number | undefined, unique?: true | string): Read<T[]> => listOf(item, unique === undefined ? { max } : { max, unique });

  const bonus = obj<Bonus>({
    to: { read: oneOf<BonusTarget>('defense', 'hpMax', 'speed', 'initiative', 'save', 'skill', 'passive', 'ceDc', 'ceAttack', 'hit') },
    ref: { read: bonusRef, fallback: () => null },
    n: { read: int(LIMITS.bonus), fallback: () => 0 },
    stat: { read: nullable(statIndex), fallback: () => null },
  });
  const bonuses = list(bonus, LIMITS.bonuses);
  const attackParts: Shape<ItemAttack> = {
    name: { read: text(LIMITS.shortText, { min: 1 }) },
    stat: { read: nullable(statIndex), fallback: () => null },
    prof: { read: flag, fallback: () => false },
    hit: { read: int(LIMITS.bonus), fallback: () => 0 },
    damage: { read: text(LIMITS.formula), fallback: () => '' },
    range: { read: text(LIMITS.rangeText), fallback: () => '' },
    note: { read: text(LIMITS.attackNote, { multiline: true }), fallback: () => '' },
  };
  const itemAttack = obj<ItemAttack>(attackParts);
  const counterRef: Member = { read: nullable(entityId), fallback: () => null };

  const shapes: { [L in SheetList]: Shape<SheetElements[L]> } = {
    customSkills: {
      id: { read: entityId },
      name: { read: text(LIMITS.shortText, { min: 1 }) },
      stat: { read: statIndex, fallback: () => 0 },
      prof: { read: prof, fallback: () => 0 },
    },
    attacks: { id: { read: entityId }, ...attackParts, bonuses: { read: bonuses, fallback: () => [] } },
    features: {
      id: { read: entityId },
      name: { read: text(LIMITS.shortText, { min: 1 }) },
      source: { read: oneOf<FeatureSource>('class', 'origin', 'feat', 'profession', 'oath', 'other'), fallback: () => 'other' },
      when: { read: oneOf<FeatureWhen>('passive', 'action', 'bonus', 'reaction'), fallback: () => 'passive' },
      text: { read: text(LIMITS.featureText, { multiline: true }), fallback: () => '' },
      counter: counterRef,
      bonuses: { read: bonuses, fallback: () => [] },
    },
    sections: {
      id: { read: entityId },
      title: { read: text(LIMITS.shortText, { min: 1 }) },
      rows: { read: list(sectionRow(mode), LIMITS.sectionRows, 'id'), fallback: () => [] },
    },
    bio: {
      id: { read: entityId },
      title: { read: text(LIMITS.label, { min: 1 }) },
      text: { read: text(LIMITS.bioText, { multiline: true }), fallback: () => '' },
      vis: { read: VIS, fallback: () => 'me' },
      by: AUTHOR,
    },
    people: {
      id: { read: entityId },
      name: { read: text(LIMITS.shortText, { min: 1 }) },
      portrait: { read: nullable(image), fallback: () => null },
      char: { read: nullable(entityId), fallback: () => null },
      who: { read: text(LIMITS.who), fallback: () => '' },
      attitude: { read: oneOf<Attitude>('ally', 'neutral', 'enemy', 'unknown'), fallback: () => 'unknown' },
      met: { read: text(LIMITS.met), fallback: () => '' },
      session: { read: nullable(int(LIMITS.session)), fallback: () => null },
      notes: { read: text(LIMITS.personNotes, { multiline: true }), fallback: () => '' },
      tags: { read: list(text(LIMITS.tag, { min: 1 }), LIMITS.tags, true), fallback: () => [] },
      vis: { read: VIS, fallback: () => 'me' },
      by: AUTHOR,
    },
    diary: {
      id: { read: entityId },
      session: { read: nullable(int(LIMITS.session)), fallback: () => null },
      date: { read: text(LIMITS.date), fallback: () => '' },
      title: { read: text(LIMITS.title), fallback: () => '' },
      text: { read: text(LIMITS.pageText, { multiline: true }), fallback: () => '' },
      quick: {
        read: list(obj<QuickLine>({ at: { read: positive }, text: { read: text(LIMITS.quickLine, { min: 1 }) } }), LIMITS.quickLines),
        fallback: () => [],
      },
      vis: { read: VIS, fallback: () => 'me' },
      by: AUTHOR,
    },
    items: {
      id: { read: entityId },
      name: { read: text(LIMITS.shortText, { min: 1 }) },
      qty: { read: int(LIMITS.qty), fallback: () => 1 },
      where: { read: oneOf<ItemPlace>('body', 'hands', 'bag', 'home', 'own', 'stash'), fallback: () => 'bag' },
      worn: { read: flag, fallback: () => false },
      note: { read: text(LIMITS.itemNote, { multiline: true }), fallback: () => '' },
      bonuses: { read: bonuses, fallback: () => [] },
      attack: { read: nullable(itemAttack), fallback: () => null },
      ability: { read: nullable(entityId), fallback: () => null },
      counter: counterRef,
      thing: { read: nullable(entityId), optional: true },
      by: { read: text(LIMITS.playerName * 4), fallback: () => '' },
      gmReads: { read: exactly(true), optional: true },
    },
    pages: {
      id: { read: entityId },
      title: { read: text(LIMITS.title, { min: 1 }) },
      text: { read: text(LIMITS.pageText, { multiline: true }), fallback: () => '' },
      vis: { read: VIS, fallback: () => 'me' },
      by: AUTHOR,
    },
  };
  const elements = <L extends SheetList>(l: L): Read<Array<SheetElements[L]>> =>
    list(obj(shapes[l] as Shape<SheetElements[L]>), SHEET_LIST_MAX[l], 'id');

  const barCell: Read<BarCell> = tagged<BarCell>('kind', {
    technique: { kind: { read: exactly('technique') }, id: { read: entityId } },
    item: { kind: { read: exactly('item') }, id: { read: entityId } },
    attack: { kind: { read: exactly('attack') }, id: { read: entityId } },
    feature: { kind: { read: exactly('feature') }, id: { read: entityId } },
    roll: { kind: { read: exactly('roll') }, roll: { read: rollRef } },
    formula: { kind: { read: exactly('formula') }, formula: { read: text(LIMITS.formula, { min: 1 }) }, label: { read: text(LIMITS.shortText), fallback: () => '' } },
  }, mode);
  const maxCells = LIMITS.barRows[1] * LIMITS.barCols[1];
  const cells: Read<Array<BarCell | null>> = (v, path, out, got) => {
    const read = listOf(nullable(barCell), { max: maxCells })(v, path, out, got);
    if (read === undefined) return undefined;
    const room = (typeof got.rows === 'number' ? got.rows : 1) * (typeof got.cols === 'number' ? got.cols : 6);
    return read.length > room ? refuse(out, path, 'count', `${atMost(room)} (ряды × ячейки в ряду), а здесь ${read.length}`) : read;
  };
  const bar = obj<Bar>({
    rows: { read: int(LIMITS.barRows), fallback: () => 1 },
    cols: { read: int(LIMITS.barCols), fallback: () => 6 },
    cells: { read: cells, fallback: () => [] },
  });
  const blankDice = defaultDice();
  const dice = obj<DiceLook>({
    body: { read: color, fallback: () => blankDice.body },
    digits: { read: color, fallback: () => blankDice.digits },
    material: { read: oneOf<DiceMaterial>('plastic', 'metal', 'glass', 'stone', 'wood'), fallback: () => blankDice.material },
  });
  const deathSaves = obj<DeathSaves>({
    ok: { read: int(LIMITS.deathSaves), fallback: () => 0 },
    fail: { read: int(LIMITS.deathSaves), fallback: () => 0 },
  });
  const inventoryShape = obj<Records['inventory']>({ vis: { read: INVENTORY_VIS, fallback: () => ({}) }, items: { read: elements('items'), fallback: () => [] } });
  // the authors with a choice and the authors of items together: what every write of the server holds to (fitAuthors)
  const inventory: Read<Records['inventory']> = (v, path, out, got) => {
    const inv = inventoryShape(v, path, out, got);
    if (inv === undefined) return undefined;
    const n = inventoryAuthors(inv).size;
    return n > LIMITS.inventoryAuthors ? refuse(out, path, 'count', `авторов: ${atMost(LIMITS.inventoryAuthors)}, а здесь ${n}`) : inv;
  };
  const records = obj<Records>({
    people: { read: elements('people'), fallback: () => [] },
    diary: { read: elements('diary'), fallback: () => [] },
    inventory: { read: inventory, fallback: () => ({ vis: {}, items: [] }) },
    pages: { read: elements('pages'), fallback: () => [] },
  });
  return {
    shapes, elements, bar, barCell, dice, deathSaves, records,
    saves: listOf(prof, { exact: 6 }),
    skills: mapOf(isSkill, prof, SKILLS.length, 'навык'),
    overrides: mapOf(isOverrideKey, overrideValue, LIMITS.overrides, 'ручная замена'),
    conditions: listOf(conditionOf(mode), { max: LIMITS.conditions, unique: 'id' }),
  };
}

/**
 * The id of a condition: a request names it as conditionId makes it (a catalog id, or a name as typed, trimmed); a file is
 * brought to that form.
 */
function conditionIdOf(mode: Mode): Read<string> {
  return (v, path, out, got) => {
    const t = text(LIMITS.label, { min: 1 })(v, path, out, got);
    if (t === undefined) return undefined;
    const id = conditionId(t);
    if (id === null) return refuse(out, path, 'length', 'не может быть пустым');
    if (mode !== 'file' && id !== t) return refuse(out, path, 'format', `состояние из списка называется по id: ${id}`);
    return id;
  };
}

/** What is left of a condition's rounds, never more than its total: a file's out of range numbers are brought inside. */
function conditionRounds(mode: Mode): Read<ConditionRounds> {
  const range = LIMITS.conditionRounds;
  const shape: Shape<ConditionRounds> = mode === 'file'
    ? { left: { read: clampedInt(range) }, of: { read: clampedInt(range) } }
    : { left: { read: int(range) }, of: { read: int(range) } };
  return (v, path, out) => {
    // `from`, the turn of the old fight by turns a duration counted from, means nothing in rounds: a file drops it
    const plain = mode === 'file' && isPlainObject(v) && Object.hasOwn(v, 'from') ? (({ from: _f, ...rest }) => rest)(v) : v;
    const r = readObject(plain, path, out, shape, mode);
    if (r === undefined) return undefined;
    if (r.left <= r.of) return r;
    return mode === 'file' ? { ...r, left: r.of } : refuse(out, at(path, 'left'), 'range', `осталось не больше, чем всего: ${r.of}`);
  };
}

/** A condition; in a file, a bare name (the conditions of an early version 2) is one without count and duration. */
function conditionOf(mode: Mode): Read<Condition> {
  const shape: Shape<Condition> = {
    id: { read: conditionIdOf(mode) },
    n: { read: nullable(int(LIMITS.conditionN)), fallback: () => null },
    rounds: { read: nullable(conditionRounds(mode)), fallback: () => null },
  };
  return (v, path, out, got) => {
    if (mode === 'file' && typeof v === 'string') {
      const id = conditionIdOf(mode)(v, path, out, got);
      return id === undefined ? undefined : { id, n: null, rounds: null };
    }
    return readObject(v, path, out, shape, mode);
  };
}

export const SHEET_FILE = sheetReaders('file');
export const SHEET_REQUEST = sheetReaders('request');

function characterShape(id: Id, hooks: SchemaHooks): Shape<Character> {
  const look = lookOf(hooks);
  return {
    id: { read: sameAs(id, 'id не совпадает с именем файла'), fallback: () => id }, // lang: gm
    kind: { read: oneOf('pc', 'npc') },
    unique: { read: flag, fallback: (raw) => raw.kind === 'pc' },
    owner: { read: nullable(ownerName), fallback: () => null },
    name: { read: text(LIMITS.charName, { min: 1 }) },
    subtitle: { read: text(LIMITS.subtitle), fallback: () => '' },
    portrait: { read: nullable(image), fallback: () => null },
    look: { read: look, fallback: (_raw, path, out) => look({}, path, out, {}) },
    stats: { read: STATS, fallback: () => [...BLANK.stats] },
    defense: { read: int(LIMITS.defense), fallback: () => BLANK.defense },
    speed: { read: int(LIMITS.speed), fallback: () => BLANK.speed },
    nightSight: { read: int(LIMITS.nightSight), optional: true },
    vitals: { read: vitalsFile, fallback: blankVitals },
    notes: { read: MULTILINE_NOTES, fallback: () => '' },
    gmNotes: { read: MULTILINE_NOTES, fallback: () => '' },
    privateRolls: { read: flag, optional: true },
    abilities: { read: ABILITY_IDS, fallback: () => [] },
    level: { read: int(LIMITS.level), fallback: () => BLANK.level },
    class: { read: text(LIMITS.shortText), fallback: () => '' },
    origin: { read: text(LIMITS.shortText), fallback: () => '' },
    profession: { read: text(LIMITS.shortText), fallback: () => '' },
    ceAbility: { read: nullable(statIndex), fallback: () => null },
    saves: { read: SHEET_FILE.saves, fallback: () => [...BLANK.saves] },
    skills: { read: SHEET_FILE.skills, fallback: () => ({}) },
    customSkills: { read: SHEET_FILE.elements('customSkills'), fallback: () => [] },
    overrides: { read: SHEET_FILE.overrides, fallback: () => ({}) },
    conditions: { read: SHEET_FILE.conditions, fallback: () => [] },
    deathSaves: { read: SHEET_FILE.deathSaves, fallback: () => ({ ok: 0, fail: 0 }) },
    attacks: { read: SHEET_FILE.elements('attacks'), fallback: () => [] },
    features: { read: SHEET_FILE.elements('features'), fallback: () => [] },
    sections: { read: SHEET_FILE.elements('sections'), fallback: () => [] },
    wealth: { read: nullable(int(LIMITS.wealth)), fallback: () => null },
    bio: { read: SHEET_FILE.elements('bio'), fallback: (raw) => defaultBio(typeof raw.owner === 'string' ? raw.owner : null) },
    dice: { read: SHEET_FILE.dice, fallback: () => defaultDice() },
    bar: { read: SHEET_FILE.bar, fallback: () => defaultBar() },
    records: { read: SHEET_FILE.records, fallback: () => defaultRecords() },
  };
}

export function parseCharacterFile(raw: unknown, id: Id, hooks: SchemaHooks, ctx: RefCtx = {}): Result<Character> {
  const out: Issue[] = [];
  const c = readObject(raw, '', out, characterShape(id, hooks), 'file', FILE_KEYS);
  if (c) settleAuthors(c, c.owner === null ? null : nameKey(c.owner));
  if (isPlainObject(raw) && raw.kind === 'pc' && raw.unique === false) {
    refuse(out, '/unique', 'invariant', 'персонаж игрока всегда уникален: unique должно быть true');
  }
  if (c) {
    const asset = ctx.asset;
    if (asset) {
      if (c.portrait !== null && asset(c.portrait) !== 'image') warn(out, '/portrait', 'ref', 'такой картинки нет среди файлов кампании');
      if (c.look.image !== null && asset(c.look.image) !== 'image') warn(out, '/look/image', 'ref', 'такой картинки нет среди файлов кампании');
      if (c.look.model !== null && asset(c.look.model) !== 'model') warn(out, '/look/model', 'ref', 'такой модели нет среди файлов кампании');
    }
    const ability = ctx.ability;
    if (ability) {
      c.abilities.forEach((a, i) => {
        if (!ability(a)) warn(out, `/abilities/${i}`, 'ref', 'способности с таким id нет');
      });
    }
  }
  return finish(c, out);
}

const VITALS_WAS: Shape<NonNullable<VitalsSet['was']>> = {
  hp: { read: int(LIMITS.hp), optional: true },
  hpTemp: { read: int(LIMITS.hpTemp), optional: true },
};
const VITALS_OVER: Shape<NonNullable<VitalsSet['over']>> = {
  hp: { read: int(LIMITS.over), optional: true },
  hpTemp: { read: int(LIMITS.over), optional: true },
};
const VITALS_SET: Shape<VitalsSet> = {
  hp: { read: int(LIMITS.hp), optional: true },
  hpMax: { read: int(LIMITS.hpMax), optional: true },
  hpTemp: { read: int(LIMITS.hpTemp), optional: true },
  was: { read: (v, path, out) => readObject(v, path, out, VITALS_WAS, 'request'), optional: true },
  over: { read: (v, path, out) => readObject(v, path, out, VITALS_OVER, 'request'), optional: true },
};
export const vitalsSet: Read<VitalsSet> = (v, path, out) => readObject(v, path, out, VITALS_SET, 'request');

const TEXT_EDIT: Shape<TextEdit> = {
  base: { read: tag('метка исходного текста') },
  text: { read: MULTILINE_NOTES },
};
const textEdit: Read<TextEdit> = (v, path, out) => readObject(v, path, out, TEXT_EDIT, 'request');

const COUNTER_NAME = text(LIMITS.counterName, { min: 1 });
const COUNTER_VALUE = int(LIMITS.counter);

const COUNTER_OPS: { [K in CounterOp['op']]: Shape<Extract<CounterOp, { op: K }>> } = {
  add: {
    op: { read: exactly('add') }, name: { read: COUNTER_NAME }, cur: { read: COUNTER_VALUE }, max: { read: nullable(COUNTER_VALUE) },
    id: { read: entityId, optional: true }, reset: { read: oneOf<CounterReset>('none', 'short', 'long'), optional: true },
  },
  set: {
    op: { read: exactly('set') },
    id: { read: entityId },
    cur: { read: COUNTER_VALUE, optional: true },
    was: { read: COUNTER_VALUE, optional: true },
    over: { read: int(LIMITS.over), optional: true },
    max: { read: nullable(COUNTER_VALUE), optional: true },
    name: { read: COUNTER_NAME, optional: true },
  },
  remove: { op: { read: exactly('remove') }, id: { read: entityId } },
  order: { op: { read: exactly('order') }, ids: { read: listOf(entityId, { max: LIMITS.counters, unique: true }) } },
};
const COUNTER_OP_NAMES = Object.keys(COUNTER_OPS).join(', ');

const counterOp: Read<CounterOp> = (v, path, out) => {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { op, … }');
  const op = v.op;
  if (op !== 'add' && op !== 'set' && op !== 'remove' && op !== 'order') {
    return refuse(out, at(path, 'op'), 'format', `одно из: ${COUNTER_OP_NAMES}`, COUNTER_OP_NAMES);
  }
  const read = readObject<CounterOp>(v, path, out, COUNTER_OPS[op] as Shape<CounterOp>, 'request');
  if (read?.op === 'set' && read.cur === undefined && read.max === undefined && read.name === undefined) {
    return refuse(out, path, 'missing', 'нечего менять: нужно cur, max или name');
  }
  return read;
};
export const COUNTER_OPS_LIST = listOf(counterOp, { max: LIMITS.saveOps });

// ── The ops of the sheet of version 2 ───────────────────────────────────────

const SHEET_LISTS = Object.keys(SHEET_LIST_MAX) as SheetList[];
const sheetList = oneOf<SheetList>(...SHEET_LISTS);
const skillId: Read<string> = (v, path, out) => (typeof v === 'string' && isSkill(v) ? v : refuse(out, path, 'format', 'один из 18 навыков D&D'));
const overrideKey: Read<string> = (v, path, out) =>
  typeof v === 'string' && isOverrideKey(v) ? v : refuse(out, path, 'format', 'defense, initiative, passive, prof, ceDc, ceAttack, save.N, skill.<навык>, custom.<id> или hit.<id>');

const CONDITION_SET: Shape<ConditionSet> = {
  n: { read: nullable(int(LIMITS.conditionN)), optional: true },
  rounds: { read: nullable(int(LIMITS.conditionRounds)), optional: true },
};

const TOKEN_CONDITION: Shape<TokenCondition> = {
  id: { read: conditionIdOf('request') },
  set: { read: nullable((v, path, out) => readObject(v, path, out, CONDITION_SET, 'request')) },
};
export const TOKEN_CONDITIONS = listOf<TokenCondition>((v, path, out) => readObject(v, path, out, TOKEN_CONDITION, 'request'), { min: 1, max: LIMITS.conditionSteps });

const SHEET_SET: Shape<SheetSet> = {
  level: { read: int(LIMITS.level), optional: true },
  class: { read: text(LIMITS.shortText), optional: true },
  origin: { read: text(LIMITS.shortText), optional: true },
  profession: { read: text(LIMITS.shortText), optional: true },
  ceAbility: { read: nullable(statIndex), optional: true },
  wealth: { read: nullable(int(LIMITS.wealth)), optional: true },
  saves: { read: SHEET_REQUEST.saves, optional: true },
  conditions: { read: SHEET_REQUEST.conditions, optional: true },
  deathSaves: { read: SHEET_REQUEST.deathSaves, optional: true },
  dice: { read: SHEET_REQUEST.dice, optional: true },
  bar: { read: SHEET_REQUEST.bar, optional: true },
  inventoryVis: { read: VIS, optional: true },
};

/** What of an element the server alone writes. */
const SERVERS: readonly string[] = ['by', 'gmReads'];
/** A new element: the members of a file's element, `id` and `vis` optional (the server fills them). */
function addShape(l: SheetList): Shape<Record<string, unknown>> {
  const shape = { ...(SHEET_REQUEST.shapes[l] as Record<string, Member>) };
  shape.id = { read: entityId, optional: true };
  if (Object.hasOwn(shape, 'vis')) shape.vis = { read: shape.vis.read, optional: true };
  for (const key of SERVERS) delete shape[key];
  return shape;
}
/** A change of an element: any of its members but the id. */
function patchShape(l: SheetList): Shape<Record<string, unknown>> {
  const shape: Record<string, Member> = {};
  for (const [key, m] of Object.entries(SHEET_REQUEST.shapes[l] as Record<string, Member>)) if (key !== 'id' && !SERVERS.includes(key)) shape[key] = { read: m.read, optional: true };
  return shape;
}
const ADD_SHAPES = Object.fromEntries(SHEET_LISTS.map((l) => [l, addShape(l)])) as Record<SheetList, Shape<Record<string, unknown>>>;
const PATCH_SHAPES = Object.fromEntries(SHEET_LISTS.map((l) => [l, patchShape(l)])) as Record<SheetList, Shape<Record<string, unknown>>>;
const byList = (shapes: Record<SheetList, Shape<Record<string, unknown>>>, nonEmpty: boolean): Read<Record<string, unknown>> => (v, path, out, got) => {
  const l = got.list as SheetList | undefined;
  if (l === undefined) return undefined;
  const read = readObject(v, path, out, shapes[l], 'request');
  return read && nonEmpty && Object.keys(read).length === 0 ? refuse(out, path, 'missing', 'нечего менять') : read;
};

const SHEET_OPS: { [K in SheetOp['op']]: Shape<Extract<SheetOp, { op: K }>> } = {
  set: { op: { read: exactly('set') }, set: { read: (v, path, out) => readObject(v, path, out, SHEET_SET, 'request') } },
  skill: { op: { read: exactly('skill') }, id: { read: skillId }, prof: { read: prof } },
  override: { op: { read: exactly('override') }, key: { read: overrideKey }, value: { read: nullable(overrideValue) } },
  counter: {
    op: { read: exactly('counter') }, id: { read: entityId },
    reset: { read: oneOf<CounterReset>('none', 'short', 'long'), optional: true }, pinned: { read: flag, optional: true },
  },
  add: { op: { read: exactly('add') }, list: { read: sheetList }, item: { read: byList(ADD_SHAPES, false) } } as unknown as Shape<Extract<SheetOp, { op: 'add' }>>,
  patch: {
    op: { read: exactly('patch') }, list: { read: sheetList }, id: { read: entityId }, set: { read: byList(PATCH_SHAPES, true) },
  } as unknown as Shape<Extract<SheetOp, { op: 'patch' }>>,
  remove: { op: { read: exactly('remove') }, list: { read: sheetList }, id: { read: entityId } },
  order: { op: { read: exactly('order') }, list: { read: sheetList }, // a reader may get another writer's elements over a full list of his own
    ids: { read: listOf(entityId, { max: 2 * LIMITS.items, unique: true }) } },
  rest: { op: { read: exactly('rest') }, kind: { read: oneOf<RestKind>('short', 'long') } },
  condition: {
    op: { read: exactly('condition') }, id: { read: conditionIdOf('request') },
    set: { read: nullable((v, path, out) => readObject(v, path, out, CONDITION_SET, 'request')) },
  },
  quick: { op: { read: exactly('quick') }, id: { read: entityId }, text: { read: text(LIMITS.quickLine, { min: 1 }) } },
  cell: {
    op: { read: exactly('cell') }, at: { read: int([0, LIMITS.barRows[1] * LIMITS.barCols[1] - 1]) },
    cell: { read: nullable(SHEET_REQUEST.barCell) }, was: { read: nullable(SHEET_REQUEST.barCell) },
  },
};
const sheetOpRead: Read<SheetOp> = tagged<SheetOp>('op', SHEET_OPS);
const sheetOp: Read<SheetOp> = (v, path, out, got) => {
  const read = sheetOpRead(v, path, out, got);
  if (read?.op === 'counter' && read.reset === undefined && read.pinned === undefined) return refuse(out, path, 'missing', 'нечего менять: нужно reset или pinned');
  return read;
};
export const SHEET_OPS_LIST = listOf(sheetOp, { min: 1, max: LIMITS.sheetOps });

export function charPatchShape(hooks: SchemaHooks): Shape<CharPatch> {
  return {
    name: { read: text(LIMITS.charName, { min: 1 }), optional: true },
    subtitle: { read: text(LIMITS.subtitle), optional: true },
    portrait: { read: nullable(image), optional: true },
    look: { read: lookOf(hooks), optional: true },
    stats: { read: STATS, optional: true },
    defense: { read: int(LIMITS.defense), optional: true },
    speed: { read: int(LIMITS.speed), optional: true },
    nightSight: { read: int(LIMITS.nightSight), optional: true },
    vitals: { read: vitalsSet, optional: true },
    counters: { read: COUNTER_OPS_LIST, optional: true },
    notes: { read: textEdit, optional: true },
    abilities: { read: ABILITY_IDS, optional: true },
    gmNotes: { read: textEdit, optional: true },
    owner: { read: nullable(ownerName), optional: true },
    kind: { read: oneOf('pc', 'npc'), optional: true },
    unique: { read: flag, optional: true },
  };
}
