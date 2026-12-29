// What each kind of cell of the bottom panel shows and does (spec «Ячейки»), and what the picker behind
// «+» offers: everything of the sheet that is not on the panel yet, in the groups of the approved mockup's picker().
// A technique and an item's ability aim; an attack, a roll and a formula roll through
// `table.rolls` (cellRoll, the one roll path); a feature only says «применено» and changes nothing (the owner's rule).
// Pure: no DOM.

import { cellKey } from '../../../shared/bar.ts';
import type { AbilityIcon } from '../../../shared/icon.ts';
import type { BarCell, FeatureSource, FeatureWhen, Id, Item } from '../../../shared/model.ts';
import { itemActive } from '../../../shared/sheet-calc.ts';
import { SKILLS } from '../../../shared/sheet.ts';
import type { AbilityView, CharGm, CharSheet } from '../../../shared/view.ts';
import type { MagicWords } from './magic.ts';
import { attackRoll, cellRoll, sheetRoll, STAT_OF, type RollChar, type RollSpec } from './rolls.ts';
import { t } from '../../../shared/i18n.ts';

type Sheet = CharSheet | CharGm;

export interface CellDeps {
  /** The ability views this page holds. */
  ability(id: Id): AbilityView | undefined;
  /** The campaign's labels of the six stats («СИЛ», …). */
  statLabels: readonly string[];
  /** How the table calls the numbers of abilities. */
  magic: MagicWords;
}

export interface CellInfo {
  glyph: string;
  /** A glyph of more than one letter, drawn smaller (the mockup's `.sl b.t`). */
  long: boolean;
  /** An ability's icon, drawn over the glyph when it has an emblem; null for the other kinds. */
  icon: AbilityIcon | null;
  name: string;
  /** The ability a press aims: a technique's, an item's. */
  cast: Id | null;
  /** That ability's view, for its card and the GM's mark. */
  view: AbilityView | null;
  /** What a press rolls: an attack's hit, a row of the sheet, a formula. */
  roll: RollSpec | null;
  /** An attack's damage, rolled from the detail card; null when it has no dice. */
  damage: RollSpec | null;
  /** A feature: a press says «применено» and changes nothing. */
  feature: boolean;
  /** The chips of the detail card (the mockup's c, a, r). */
  chips: string[];
  desc: string;
  /** Why the cell names nothing this sheet has; null when it does. */
  missing: string | null;
}

const SOURCE: Readonly<Record<FeatureSource, string>> = {
  class: t('класс'), origin: t('происхождение'), feat: t('черта'), profession: t('профессия'), oath: t('клятва'), other: t('прочее'),
};
const WHEN: Readonly<Record<FeatureWhen, string>> = { passive: t('пассив'), action: t('действие'), bonus: t('бонусное действие'), reaction: t('реакция') };

/** A modifier as the mockup writes it: «+2», «−1», «+0». */
const sg = (n: number): string => (n >= 0 ? `+${n}` : `−${-n}`);
const isLong = (g: string): boolean => Array.from(g).length > 1;
/** Letters of a line of a cell's name; a cell takes two lines of them. */
const LINE = 5;
const cut = (word: string): string => Array.from(word).slice(0, LINE).join('');
const wordsOf = (name: string): string[] => name.split(/[\s()«»"„“”.,:;/—–]+/u).filter(Boolean);
/** The words after the first that say something: «в», «и», «of» do not, «+1» does. */
const telling = (words: readonly string[]): string[] => words.slice(1).filter((w) => w.length > 2 || /\d/.test(w));
const face = (first: string, second: string | undefined): string => (second === undefined ? cut(first) : `${cut(first)}\n${cut(second)}`);

/**
 * A name in a cell: the beginning of its first word and, on the line under it, of the next («Длинн / меч»). Where another
 * name of the sheet would read the same, the second line is the first word that other one has not.
 */
export function short(name: string, others: readonly string[] = []): string {
  const words = wordsOf(name);
  if (words.length === 0) return cut(name.trim());
  const rest = telling(words);
  const plain = face(words[0], rest[0]);
  const rival = others.filter((x) => x !== name).map(wordsOf).find((x) => x.length > 0 && face(x[0], telling(x)[0]) === plain);
  return rival === undefined ? plain : face(words[0], rest.find((w) => !rival.some((x) => cut(x) === cut(w))) ?? rest[0]);
}

/** The sheet as a roll reads it: its items too, so an attack cell may name one. */
export const rollChar = (c: Sheet): RollChar => c as unknown as RollChar;

/** The positions of the bar; a view from before the bar (no `bar` member) lays its abilities in order. */
export function barCells(c: Sheet): Array<BarCell | null> {
  const bar = (c as Partial<Sheet>).bar;
  if (bar && Array.isArray(bar.cells)) return bar.cells;
  return c.abilities.map((id): BarCell => ({ kind: 'technique', id }));
}

const items = (c: Sheet): readonly Item[] => c.records?.inventory?.items ?? [];
/** The lists of the sheet of version 2; a view from before it has none. */
const v2 = (c: Sheet) => ({
  attacks: c.attacks ?? [], features: c.features ?? [], customSkills: c.customSkills ?? [], sections: c.sections ?? [],
  /** No numbers, no rolls. */
  calc: c.calc !== undefined,
});

/** What a cell with letters may stand beside: the names of the attacks, features and written dice of the sheet. */
const namesOf = (c: Sheet): string[] => [
  ...v2(c).attacks.map((a) => a.name), ...items(c).filter((i) => i.attack).map((i) => i.name), ...v2(c).features.map((f) => f.name),
  ...barCells(c).flatMap((x) => (x?.kind === 'formula' ? [x.label || x.formula] : [])),
];

function base(name: string, glyph: string): CellInfo {
  return { glyph, long: isLong(glyph), icon: null, name, cast: null, view: null, roll: null, damage: null, feature: false, chips: [], desc: '', missing: null };
}
const missing = (name: string, why: string): CellInfo => ({ ...base(name, '?'), missing: why });

/** The glyph and the kind word of a roll of the sheet by its ref. */
function rollFace(ref: string, d: CellDeps, label: string): { glyph: string; word: string } {
  if (ref === 'init') return { glyph: t('Иниц'), word: t('инициатива') };
  if (ref === 'ce') return { glyph: d.magic.glyph, word: t('атака') };
  const stat = /^(stat|save)\.([0-5])$/.exec(ref);
  if (stat) {
    const l = d.statLabels[Number(stat[2])] ?? '';
    return stat[1] === 'stat' ? { glyph: l, word: t('проверка') } : { glyph: t`Сп${l}`, word: t('спасбросок') };
  }
  return { glyph: short(label), word: t('навык') };
}

export function cellInfo(c: Sheet, cell: BarCell, d: CellDeps): CellInfo {
  switch (cell.kind) {
    case 'technique': {
      const a = c.abilities.includes(cell.id) ? d.ability(cell.id) : undefined;
      if (!a) return missing(t('Способность не найдена'), t('Способность недоступна'));
      return { ...base(a.name, a.icon.glyph), icon: a.icon, cast: a.id, view: a, desc: a.description };
    }
    case 'item': {
      const item = items(c).find((i) => i.id === cell.id);
      if (!item) return missing(t('Предмет не найден'), t('Предмета нет в инвентаре'));
      const a = item.ability ? d.ability(item.ability) : undefined;
      if (!item.ability) return missing(item.name, t('У предмета нет способности'));
      if (!a) return missing(item.name, t('Способность предмета не найдена'));
      if (!itemActive(item)) return { ...missing(item.name, t`Возьмите «${item.name}» в руки или наденьте: «Записи», «Инвентарь»`), glyph: a.icon.glyph, icon: a.icon };
      return { ...base(a.name, a.icon.glyph), icon: a.icon, cast: a.id, view: a, desc: a.description, chips: [t`предмет: ${item.name}`] };
    }
    case 'attack': {
      const roll = v2(c).calc ? cellRoll(rollChar(c), cell, d.magic) : null;
      const own = v2(c).attacks.find((a) => a.id === cell.id);
      const item = own ? undefined : items(c).find((i) => i.id === cell.id && i.attack);
      const at = own ?? item?.attack;
      if (!at || !roll || roll.kind !== 'd20') return missing(t('Атака не найдена'), t('Атаки нет в листе'));
      const name = item ? item.name : at.name;
      const chips = [t`попадание ${sg(roll.mod)}`, t('атака'), ...(at.range ? [at.range] : []), ...(item ? [t('из инвентаря')] : [])];
      const desc = [at.damage ? t`Урон ${at.damage}${at.damage.endsWith('.') ? '' : '.'}` : '', at.note].filter(Boolean).join(' ');
      return { ...base(name, short(name, namesOf(c))), roll, damage: attackRoll(rollChar(c), cell.id, 'damage'), chips, desc };
    }
    case 'feature': {
      const f = v2(c).features.find((x) => x.id === cell.id);
      if (!f) return missing(t('Особенность не найдена'), t('Особенности нет в листе'));
      return { ...base(f.name, short(f.name, namesOf(c))), feature: true, chips: [SOURCE[f.source], WHEN[f.when]], desc: f.text };
    }
    case 'roll': {
      const roll = v2(c).calc ? cellRoll(rollChar(c), cell, d.magic) : null;
      if (!roll || roll.kind !== 'd20') return missing(t('Бросок не найден'), t('Этого броска нет в листе'));
      const face = rollFace(cell.roll, d, roll.label);
      return { ...base(roll.label, face.glyph), roll, chips: [`d20 ${sg(roll.mod)}`, face.word], desc: t('Быстрый бросок с панели.') };
    }
    case 'formula': {
      const roll = cellRoll(rollChar(c), cell, d.magic);
      const name = cell.label || cell.formula;
      return { ...base(name, short(name, namesOf(c))), roll, chips: [cell.formula, t('формула')], desc: t('Бросает записанные кубики.') };
    }
  }
}

/** A technique only the GM casts (castBy 'gm') never goes on a panel. */
const gmCast = (a: AbilityView | undefined): boolean => a !== undefined && 'castBy' in a && a.castBy === 'gm';

export interface PickRow { cell: BarCell; glyph: string; long: boolean; icon: AbilityIcon | null; name: string }
export interface PickGroup { title: string; rows: PickRow[] }

/** Everything of the sheet the panel does not hold yet (spec «Ячейки»: «список всего, чего на панели ещё нет»), grouped. */
export function pickerGroups(c: Sheet, d: CellDeps): PickGroup[] {
  const on = new Set(barCells(c).filter((x): x is BarCell => x !== null).map(cellKey));
  const row = (cell: BarCell): PickRow | null => {
    if (on.has(cellKey(cell))) return null;
    const info = cellInfo(c, cell, d);
    return info.missing ? null : { cell, glyph: info.glyph, long: info.long, icon: info.icon, name: info.name };
  };
  const rows = (cells: BarCell[]): PickRow[] => cells.map(row).filter((r): r is PickRow => r !== null);
  const rc = rollChar(c);
  const lists = v2(c);
  const refs = !lists.calc ? [] : [
    'init',
    ...(c.ceAbility !== null && c.ceAbility !== undefined ? ['ce'] : []),
    ...SKILLS.map((s) => `skill.${s.id}`),
    ...lists.customSkills.map((s) => `custom.${s.id}`),
    ...STAT_OF.map((_s, i) => `save.${i}`),
    ...STAT_OF.map((_s, i) => `stat.${i}`),
  ].filter((ref) => sheetRoll(rc, ref, d.magic) !== null);
  const formulas = lists.sections.flatMap((s) => s.rows).flatMap((r): BarCell[] => (r.kind === 'roll' ? [{ kind: 'formula', formula: r.formula, label: r.label }] : []));
  const groups: PickGroup[] = [
    {
      title: t('ТЕХНИКИ И СПОСОБНОСТИ ПРЕДМЕТОВ'),
      rows: rows([
        ...c.abilities.filter((id) => !gmCast(d.ability(id))).map((id): BarCell => ({ kind: 'technique', id })),
        ...items(c).filter((i) => i.ability).map((i): BarCell => ({ kind: 'item', id: i.id })),
      ]),
    },
    {
      title: t('АТАКИ'),
      rows: rows([
        ...lists.attacks.map((a): BarCell => ({ kind: 'attack', id: a.id })),
        ...items(c).filter((i) => i.attack).map((i): BarCell => ({ kind: 'attack', id: i.id })),
      ]),
    },
    { title: t('ОСОБЕННОСТИ'), rows: rows(lists.features.map((f): BarCell => ({ kind: 'feature', id: f.id }))) },
    { title: t('БРОСКИ'), rows: rows([...refs.map((roll): BarCell => ({ kind: 'roll', roll })), ...formulas]) },
  ];
  return groups.filter((g) => g.rows.length > 0);
}
