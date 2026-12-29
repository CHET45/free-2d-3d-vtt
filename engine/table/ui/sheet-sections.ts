// What the three tabs of the sheet share (the approved mockup's #p-sheet): the context a section
// is drawn in, the folding heading of a section, the words of the file v2 (sources and timing of features, bonus targets,
// the buying rule of «Достаток»), the defaults of a view without the members of version 2, the override popover of a
// computed number and the file «Экспорт» downloads. The sections themselves: sheet-main.ts, sheet-bio.ts.

import { html, nothing, type TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { LIMITS } from '../../../shared/limits.ts';
import { SCHEMA } from '../../../shared/migrate.ts';
import {
  defaultBar, defaultDice, defaultRecords, type Bonus, type BonusTarget, type FeatureSource, type FeatureWhen, type Id,
} from '../../../shared/model.ts';
import { overrideRange, SKILLS } from '../../../shared/sheet.ts';
import { partLabel, sheetCalc, STAT_NAMES, type CalcNum, type SheetCalc } from '../../../shared/sheet-calc.ts';
import type { CharGm, CharSheet } from '../../../shared/view.ts';
import { orderList, setOverride } from '../state/edits.ts';
import type { MagicWords } from '../state/magic.ts';
import { reorderHandle, type ReorderOptions } from './reorder.ts';
import type { Target } from '../state/store.ts';
import type { Table } from '../table.ts';
import { calcBreakdown, DEF_POP_PADDING, DEF_POP_WIDTH } from './def-pop.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

export type SheetChar = CharSheet | CharGm;
export type Access = 'full' | 'vitals' | 'none';

/** What a section asks of the sheet that draws it: folds, open rows, the switch «только мои», its popovers. */
export interface SheetUi {
  folded(id: string): boolean;
  fold(id: string): void;
  onlyMine(): boolean;
  setOnlyMine(on: boolean): void;
  /** A row of `.item.x` shown open. */
  isOpen(key: string): boolean;
  toggleOpen(key: string): void;
  /** A popover of the sheet at `anchor`; a second press on the same anchor closes it. */
  toggle(anchor: Element, open: () => void): void;
  refresh(): void;
  /**
   * «Правка», and after its draw the first `find` of the sheet comes into view with the focus on it, or on its first field
   * when it is a block: the way from an empty list in «Игра» straight to where it is filled.
   */
  editAt(find: string): void;
}

export interface SectionCtx {
  table: Table;
  t: Target;
  char: SheetChar;
  access: Access;
  /** «Правка» in force. */
  edit: boolean;
  ui: SheetUi;
}

/** The sources of a feature and when it is used, as the sheet writes them (spec «Особенности»). */
export const FEATURE_SOURCE: ReadonlyArray<readonly [FeatureSource, string]> = [
  ['class', t('класс')], ['origin', t('происхождение')], ['feat', t('черта')], ['profession', t('профессия')], ['oath', t('клятва')], ['other', t('прочее')],
];
export const FEATURE_WHEN: ReadonlyArray<readonly [FeatureWhen, string]> = [
  ['passive', t('пассив')], ['action', t('действие')], ['bonus', t('бонусное действие')], ['reaction', t('реакция')],
];
/** What a bonus raises (spec «Бонус»), in the order of the editor. */
export const bonusTargets = (magic: MagicWords): ReadonlyArray<readonly [BonusTarget, string]> => [
  ['defense', t('Защита')], ['hpMax', t('Макс. хиты')], ['speed', t('Скорость')], ['initiative', t('Инициатива')], ['save', t('Спасброски')],
  ['skill', t('Навыки')], ['passive', t('Пасс. Восприятие')], ['ceDc', magic.dc], ['ceAttack', magic.attack], ['hit', t('Попадание')],
];
const wordOf = <K extends string>(list: ReadonlyArray<readonly [K, string]>, k: K): string => list.find(([x]) => x === k)?.[1] ?? k;
export const sourceWord = (s: FeatureSource): string => wordOf(FEATURE_SOURCE, s);
export const whenWord = (w: FeatureWhen): string => wordOf(FEATURE_WHEN, w);

/** The stats in the genitive, for «мод. Мудрости». */
const STAT_GEN = [t('Силы'), t('Ловкости'), t('Телосложения'), t('Интеллекта'), t('Мудрости'), t('Харизмы')];

/** A modifier as the mockup writes it: «+2», «−1», «+0». */
export const sg = (n: number): string => (n >= 0 ? `+${n}` : `−${-n}`);

/** What a bonus aims at, with its ref: «Восприятие», «Спасбросок Силы», «Попадание: Удар кулаком», «Защита». */
export function bonusAim(b: Pick<Bonus, 'to' | 'ref'>, c: Pick<SheetChar, 'customSkills' | 'attacks'>, magic: MagicWords): string {
  if (b.ref !== null) {
    if (b.to === 'save') return t`Спасбросок ${STAT_GEN[Number(b.ref)] ?? ''}`.trim();
    if (b.to === 'skill') {
      if (b.ref.startsWith('custom.')) return c.customSkills.find((s) => s.id === b.ref?.slice(7))?.name ?? t('свой навык');
      return SKILLS.find((s) => s.id === b.ref)?.label ?? b.ref;
    }
    if (b.to === 'hit') return t`Попадание: ${c.attacks.find((a) => a.id === b.ref)?.name ?? t('атака')}`;
  }
  return wordOf(bonusTargets(magic), b.to);
}

/** A bonus as a chip of the mockup: «Восприятие +1», «Защита + мод. Ловкости», «Инициатива +1 + мод. Мудрости». */
export function bonusText(b: Bonus, c: Pick<SheetChar, 'customSkills' | 'attacks'>, magic: MagicWords): string {
  const stat = b.stat === null ? '' : t`мод. ${STAT_GEN[b.stat] ?? ''}`;
  const value = b.stat === null ? sg(b.n) : b.n === 0 ? `+ ${stat}` : `${sg(b.n)} + ${stat}`;
  return `${bonusAim(b, c, magic)} ${value}`;
}

/** The buying rule of the table, said for this level. */
export const wealthRule = (n: number): string =>
  t`Предмет с уровнем цены ${n} и ниже считается купленным, дороже — решает ведущий.`;

/**
 * The view with every member of version 2 present: a view of an older server (or a test's short one) lacks them; the
 * numbers of such a view are computed here from what it carries, as the server would (a view of this server has `calc`).
 */
export function v2(c: SheetChar): SheetChar & { calc: SheetCalc } {
  const filled = {
    ...c,
    level: c.level ?? 1, class: c.class ?? '', origin: c.origin ?? '', profession: c.profession ?? '', ceAbility: c.ceAbility ?? null,
    saves: c.saves ?? [0, 0, 0, 0, 0, 0], skills: c.skills ?? {}, customSkills: c.customSkills ?? [], overrides: c.overrides ?? {},
    conditions: c.conditions ?? [], deathSaves: c.deathSaves ?? { ok: 0, fail: 0 }, attacks: c.attacks ?? [], features: c.features ?? [],
    sections: c.sections ?? [], wealth: c.wealth ?? null, bio: c.bio ?? [], dice: c.dice ?? defaultDice(), bar: c.bar ?? defaultBar(),
    records: c.records ?? defaultRecords(),
  } as SheetChar;
  return filled.calc ? (filled as SheetChar & { calc: SheetCalc }) : { ...filled, calc: sheetCalc(filled, () => true) };
}

/**
 * The heading of a section (the mockup's h4): its title folds the section, a folded one shows «▸» before it; `extra`
 * stands after the title (the mockup's chips and buttons of the heading).
 */
export function foldHead(ui: SheetUi, id: string, title: string, extra: Tpl | typeof nothing = nothing): TemplateResult {
  const folded = ui.folded(id);
  return html`<h4 data-fold=${id}><button class="sheet-fold" type="button" aria-expanded=${String(!folded)} title=${folded ? t('Развернуть') : t('Свернуть')}
    @click=${() => ui.fold(id)}>${folded ? html`<span class="sheet-fold-mark" aria-hidden="true">▸</span>` : nothing}${title}</button>${extra}</h4>`;
}

/** The title of a computed number: what it is made of, «задано вручную» when an override stands. */
export function calcTitle(title: string, num: CalcNum): string {
  const parts = num.parts.map((p, i) => (i === 0 || p.base ? `${partLabel(p)} ${p.n}` : `${partLabel(p)} ${sg(p.n)}`)).join(' ');
  const sum = num.parts.reduce((s, p) => s + p.n, 0);
  if (num.override !== null) return t`${title} ${num.value}: задано вручную; по расчёту ${sum}${parts ? ` = ${parts}` : ''}`;
  return parts ? `${title} ${num.value} = ${parts}` : `${title} ${num.value}`;
}

/** The mark of a number set by hand (spec: «введённое число закрепляется значком»). */
export const pinMark = (num: CalcNum): Tpl | typeof nothing =>
  num.override === null ? nothing : html`<span class="sheet-pin" title=${t('Задано вручную')} aria-label=${t('задано вручную')}>✎</span>`;

/**
 * «Правка»: the popover of a computed number — what it is made of, a field for the number set by hand, «Задать» and
 * «По расчёту», which clears it (spec «Вычисляемые числа»).
 */
export function openOverridePop(table: Table, anchor: Element, o: { charId: Id; key: string; title: string; num: () => CalcNum | null; extra?: () => Tpl }): void {
  const pop = table.ctx.ui.shell.pop;
  const range = overrideRange(o.key);
  let input: HTMLInputElement | null = null;
  const send = (value: number | null) => {
    table.store.patchChar(o.charId, setOverride(o.key, value));
    pop.close();
  };
  const apply = () => {
    if (!input) return;
    const raw = input.value.trim().replace('−', '-');
    if (raw === '') return send(null);
    const n = Number(raw);
    if (!Number.isInteger(n) || n < range[0] || n > range[1]) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    send(n);
  };
  const bind = (el: Element | undefined) => {
    if (!(el instanceof HTMLInputElement) || el === input) return;
    input = el;
    const num = o.num();
    input.value = num?.override === null || !num ? '' : String(num.override);
  };
  pop.open(anchor, () => {
    const num = o.num();
    return html`<div class="ovpop">
      ${num ? calcBreakdown(o.title, num, t('Число можно задать вручную; «По расчёту» вернёт расчёт.')) : html`<b>${o.title}</b>`}
      ${o.extra ? o.extra() : nothing}
      <div class="npop-row">
        <input class="inp num npop-in" inputmode="numeric" aria-label=${t`${o.title}: вручную`} placeholder=${num ? String(num.parts.reduce((s, p) => s + p.n, 0)) : ''}
          ${ref(bind)} @keydown=${(e: KeyboardEvent) => e.key === 'Enter' && (e.preventDefault(), apply())}>
        <button class="sh-btn" type="button" @click=${apply}>${t('Задать')}</button>
        <button class="sh-btn" type="button" ?disabled=${!num || num.override === null} @click=${() => send(null)}>${t('По расчёту')}</button>
      </div>
    </div>`;
  }, { label: t`${o.title}: число вручную`, width: DEF_POP_WIDTH + 30, padding: DEF_POP_PADDING });
  (input as HTMLInputElement | null)?.focus();
}

/**
 * The character file v2 as «Экспорт» downloads it: what this viewer holds of the character, without the members of the
 * view (`view`, `rev`, `calc`), with the version of the file first. The GM's file lacks the players' private blocks, a
 * player's the GM's notes; the reader fills what is absent.
 */
export function exportFile(c: SheetChar): { name: string; text: string } {
  const { view: _v, rev: _r, calc: _c, ...rest } = c as SheetChar & { calc?: unknown };
  return { name: `${c.id}.json`, text: `${JSON.stringify({ v: SCHEMA.characters, ...rest }, null, 2)}\n` };
}

/** Starts the download of `file` in the browser; nothing where the page cannot make one (a test's DOM). */
export function download(file: { name: string; text: string; type?: string }): boolean {
  if (typeof URL.createObjectURL !== 'function' || typeof Blob !== 'function') return false;
  const url = URL.createObjectURL(new Blob([file.text], { type: file.type ?? 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return true;
}

/** «7 из 24»: how many of a list's limit are used. */
export const ofLimit = (n: number, max: number): string => t`${n} из ${max}`;

/** The stats as a select's options: «нет» and the six names. */
export const statOptions = (selected: number | null, none = t('нет')): Tpl => html`<option value="" ?selected=${selected === null}>${none}</option>${STAT_NAMES.map(
  (s, i) => html`<option value=${String(i)} ?selected=${selected === i}>${s}</option>`,
)}`;

export const LIMIT_WORDS = {
  counters: LIMITS.counters, features: LIMITS.features, attacks: LIMITS.attacks, items: LIMITS.items, sections: LIMITS.sections,
  customSkills: LIMITS.customSkills, bioBlocks: LIMITS.bioBlocks, sectionRows: LIMITS.sectionRows, bonuses: LIMITS.bonuses,
};

/** The lists of the sheet that keep their order through the `order` op. */
export type OrderedList = 'attacks' | 'features' | 'sections' | 'bio';

/** The handle of a row of `list` in «Правка», reading the list's ids from the store at the moment of the move. */
export function listHandle(ctx: SectionCtx, list: OrderedList, id: Id, label: string): TemplateResult {
  const { table, char } = ctx;
  const o: ReorderOptions = {
    list, id, label,
    ids: () => {
      const now = table.store.char(char.id);
      return (now && now.view !== 'card' ? v2(now) : v2(char))[list].map((x) => x.id);
    },
    commit: (ids) => table.store.patchChar(char.id, orderList(list, ids)),
  };
  return reorderHandle(o);
}
