// The conditions and the death saves of the sheet's head (spec «Лист»: the head shows the conditions; the mockup's
// «+ состояние» chip). One call from the head, `conditionChips`: the death saves at 0 hit points and
// below, a chip per condition (a press opens it: count, rounds, «Снять»), then «+ состояние» (the catalog of
// shared/conditions.ts and a name of one's own). Every press sends one change through the store; the server ticks the
// rounds. A unique character keeps them on its sheet; a template's figurine keeps its own: the
// sheet of that figurine shows and changes the figurine's. The GM's menus of a figurine and of a group open the same
// picker (openFigureConditions, openConditionPicker).

import { html, nothing, type TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { CONDITIONS, conditionId, conditionKind, conditionLabel, conditionName } from '../../../shared/conditions.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { ConditionSet } from '../../../shared/conditions.ts';
import type { Condition, DeathSaves, Id } from '../../../shared/model.ts';
import { deathSavesShown } from '../../../shared/rest.ts';
import type { CharGm, CharSheet } from '../../../shared/view.ts';
import { setCondition, setSheet } from '../state/edits.ts';
import { deathSaveRoll } from '../state/rolls.ts';
import type { Target } from '../state/store.ts';
import type { Table } from '../table.ts';
import type { Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

/** The popovers' width, px. */
export const COND_POP_WIDTH = 300;

const MARKS = 3;

const NO_MARKS: DeathSaves = { ok: 0, fail: 0 };

/** Whose conditions the picker shows and changes: one figurine or character, or a group the GM holds. */
export interface ConditionHolder {
  conditions(): Condition[];
  setCondition(id: string, set: ConditionSet | null): void;
}

/** The durations of the picker's buttons, rounds: ten are a minute. */
const QUICK_ROUNDS = [1, 2, 3, 10] as const;

/**
 * Whose conditions and death saves a sheet shows: a template's figurine its own, a unique character its sheet's; null for
 * a template's own sheet (the defaults of new figurines), which has none. `send` changes them through the store.
 */
interface Holder extends ConditionHolder {
  deathSaves(): DeathSaves;
  hp(): number;
  setDeathSaves(d: DeathSaves): void;
}

function holderOf(table: Table, t: Target, char: CharSheet | CharGm): Holder | null {
  const { store } = table;
  const tok = t.token === null ? undefined : store.token(t.token);
  if (tok && tok.vitals !== null) {
    const id: Id = tok.id;
    const now = () => store.token(id) ?? tok;
    return {
      conditions: () => now().conditions ?? [],
      deathSaves: () => now().deathSaves ?? NO_MARKS,
      hp: () => now().vitals?.hp ?? 1,
      setCondition: (c, set) => store.patchToken(id, { conditions: [{ id: c, set: set === null ? null : { ...set } }] }),
      setDeathSaves: (d) => store.patchToken(id, { deathSaves: { ...d } }),
    };
  }
  if (!char.unique) return null;
  const cid = char.id;
  const sheet = () => {
    const c = store.char(cid);
    return c && c.view !== 'card' ? c : char;
  };
  return {
    // a view of version 1 has none
    conditions: () => (Array.isArray(sheet().conditions) ? sheet().conditions : []),
    deathSaves: () => sheet().deathSaves ?? NO_MARKS,
    hp: () => store.hpOf(t)?.hp ?? sheet().vitals.hp,
    setCondition: (c, set) => store.patchChar(cid, setCondition(c, set)),
    setDeathSaves: (d) => store.patchChar(cid, setSheet({ deathSaves: d })),
  };
}

/** The conditions of a figurine or a character as this page holds it; null for one whose sheet it does not have. */
export function conditionHolder(table: Table, target: Target): ConditionHolder | null {
  const char = table.store.char(target.char);
  return char && char.view !== 'card' ? holderOf(table, target, char) : null;
}

/** Whether a death save is what a player's character has to roll now: at 0 hit points, and three marks have not ended it. */
export function dying(table: Table, target: Target): boolean {
  const char = table.store.char(target.char);
  if (!char || char.view === 'card' || char.kind !== 'pc' || !(char.vitals.hpMax > 0)) return false;
  const h = holderOf(table, target, char);
  return h !== null && deathSavesShown(h.hp()) && deathEnd(h.deathSaves()) === '';
}

/** What the game master reads at «Невидим»: the condition hides nobody from the players. */
const onlyMark = (table: Table, id: string): string =>
  (table.role === 'gm' && id === 'invisible' ? t('Это отметка. Чтобы игроки не видели фигурку, выберите в её меню «Скрыть от игроков»') : '');

/** A whole number of rounds as typed, within the limits; null for an empty field, undefined for anything else. */
export function readRounds(text: string): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= LIMITS.conditionRounds[0] && n <= LIMITS.conditionRounds[1] ? n : undefined;
}

/** The count a press on mark `i` (0-based) sets: up to that mark, or one less when it is the last one set. */
export const markCount = (count: number, i: number): number => (count === i + 1 ? i : i + 1);

type Pop = Table['ctx']['ui']['shell']['pop'];

function toggle(pop: Pop, at: Element, open: () => void): void {
  if (pop.isOpen(at)) pop.close();
  else open();
}

/**
 * «+ состояние»: how many rounds, then the catalog without what is on and a name of one's own; the rounds count for both.
 * `head`: what the opener shows over them.
 */
export function openConditionPicker(table: Table, at: Element, h: ConditionHolder, head?: () => Tpl): void {
  const pop = table.ctx.ui.shell.pop;
  let name: HTMLInputElement | null = null;
  let rounds: HTMLInputElement | null = null;
  /** The rounds as the field has them: the buttons show which of them it is. */
  let typed = '';
  /** The rounds asked for; undefined when the field holds no such number, and it says so. */
  const term = (): number | null | undefined => {
    const r = rounds ? readRounds(rounds.value) : null;
    if (r === undefined) rounds?.setAttribute('aria-invalid', 'true');
    return r;
  };
  const setTerm = (text: string): void => {
    typed = text;
    if (rounds && rounds.value !== text) rounds.value = text;
    rounds?.removeAttribute('aria-invalid');
    pop.refresh();
  };
  const put = (id: string, r: number | null | undefined): void => {
    if (r === undefined) return;
    const set: ConditionSet = r === null ? {} : { rounds: r };
    // a condition with degrees goes on at the first (exhaustion 1)
    if (conditionKind(id)?.counted) set.n = LIMITS.conditionN[0];
    h.setCondition(id, set);
    pop.close();
  };
  const own = (): void => {
    const id = name ? conditionId(name.value) : null;
    const r = term();
    if (id === null) name?.setAttribute('aria-invalid', 'true');
    else put(id, r);
  };
  const clear = (e: Event) => (e.currentTarget as HTMLElement).removeAttribute('aria-invalid');
  pop.open(at, () => {
    const on = new Set(h.conditions().map((x) => x.id));
    const full = on.size >= LIMITS.conditions;
    return html`<div class="cond-pop">
      ${head?.() ?? nothing}
      <div class="cond-row"><span class="sp">${t('Срок')}</span>
        <span class="sh-seg" role="group" aria-label=${t('Срок в раундах')}>${QUICK_ROUNDS.map((n) => html`<button type="button" class="cond-term" title=${t`Раундов: ${n}`}
          aria-label=${t`Раундов: ${n}`} aria-pressed=${String(typed.trim() === String(n))} @click=${() => setTerm(typed.trim() === String(n) ? '' : String(n))}>${n}</button>`)}</span>
        <input class="inp num cond-rounds" aria-label=${t('Раундов')} placeholder=${t('раундов')} inputmode="numeric"
          @input=${(e: Event) => setTerm((e.currentTarget as HTMLInputElement).value)}
          @keydown=${(e: KeyboardEvent) => e.key === 'Enter' && name?.value.trim() && own()} ${refTo((el) => (rounds = el))}></div>
      ${full ? html`<p class="sh-pop-hint">${t`Не больше ${LIMITS.conditions} состояний.`}</p>` : nothing}
      <div class="cond-list">${CONDITIONS.filter((k) => !on.has(k.id)).map((k) => html`<button class="sh-chip cond-pick" type="button" ?disabled=${full} title=${onlyMark(table, k.id) || nothing}
        @click=${() => put(k.id, term())}>${k.name}</button>`)}</div>
      <div class="cond-own">
        <input class="inp cond-name" aria-label=${t('Своё состояние')} placeholder=${t('Своё: «Горит»')} maxlength=${LIMITS.label}
          @input=${clear} @keydown=${(e: KeyboardEvent) => e.key === 'Enter' && own()}
          ${refTo((el) => (name = el))}>
        <button class="sh-btn" type="button" ?disabled=${full} @click=${own}>${t('Добавить')}</button>
      </div>
      <p class="sh-pop-hint">${t('Раунды убывают с каждым новым раундом боя, а не с ходом; без числа состояние держится, пока его не снимут.')}</p>
    </div>`;
  }, { label: t('Добавить состояние'), width: COND_POP_WIDTH });
}

/** The picker for one figurine, away from its sheet: what is on it stands over the catalog, a press opens that condition. */
export function openFigureConditions(table: Table, at: Element, h: ConditionHolder): void {
  openConditionPicker(table, at, h, () => {
    const list = h.conditions();
    return list.length === 0 ? nothing : html`<div class="cond-list">${list.map((c) => conditionRow(table, at, h, c))}</div>`;
  });
}

/** A condition's popover: its count (for exhaustion, or one that has a count), its rounds, «Снять». */
function openCondition(table: Table, at: Element, h: ConditionHolder, id: string): void {
  const pop = table.ctx.ui.shell.pop;
  let rounds: HTMLInputElement | null = null;
  const send = (set: ConditionSet | null, close: boolean): void => {
    h.setCondition(id, set);
    if (close) pop.close();
    else pop.refresh();
  };
  const setRounds = (): void => {
    // an empty field is no number: «Без срока» takes the duration away
    const r = rounds ? readRounds(rounds.value) : undefined;
    if (r === undefined || r === null) {
      rounds?.setAttribute('aria-invalid', 'true');
      return;
    }
    send({ rounds: r }, true);
  };
  pop.open(at, () => {
    const cond = h.conditions().find((x) => x.id === id);
    if (!cond) return html`<div class="cond-pop"><b>${conditionName(id)}</b><p class="sh-pop-hint">${t('Состояние снято.')}</p></div>`;
    const counted = conditionKind(id)?.counted === true || cond.n !== null;
    const n = cond.n ?? 0;
    return html`<div class="cond-pop">
      <b>${conditionName(id)}</b>
      ${onlyMark(table, id) ? html`<p class="sh-pop-hint">${onlyMark(table, id)}</p>` : nothing}
      ${counted
        ? html`<div class="cond-row"><span class="sp">${t('Степень')}</span>
            <button class="sh-btn cond-step" type="button" aria-label=${t('Убавить')} ?disabled=${n <= LIMITS.conditionN[0]} @click=${() => send({ n: n - 1 }, false)}>−</button>
            <b class="cond-n">${cond.n ?? '—'}</b>
            <button class="sh-btn cond-step" type="button" aria-label=${t('Прибавить')} ?disabled=${n >= LIMITS.conditionN[1]} @click=${() => send({ n: Math.max(n + 1, LIMITS.conditionN[0]) }, false)}>+</button></div>`
        : nothing}
      <div class="cond-row"><span class="sp">${cond.rounds === null ? t('Пока не снимут') : t`Осталось ${cond.rounds.left} из ${cond.rounds.of} р.`}</span>
        <input class="inp num cond-rounds" aria-label=${t('Раундов')} placeholder=${t('раундов')} inputmode="numeric"
          @input=${(e: Event) => (e.currentTarget as HTMLElement).removeAttribute('aria-invalid')}
          @keydown=${(e: KeyboardEvent) => e.key === 'Enter' && setRounds()} ${refTo((el) => (rounds = el))}>
        <button class="sh-btn" type="button" @click=${setRounds}>${t('Задать')}</button></div>
      <div class="cond-row">${cond.rounds !== null ? html`<button class="sh-btn" type="button" @click=${() => send({ rounds: null }, true)}>${t('Без срока')}</button>` : nothing}
        <span class="sp"></span><button class="sh-btn" type="button" @click=${() => send(null, true)}>${t('Снять')}</button></div>
    </div>`;
  }, { label: t`Состояние: ${conditionName(id)}`, width: COND_POP_WIDTH });
}

/** The input element after each render. */
function refTo(take: (el: HTMLInputElement) => void) {
  return ref((el?: Element) => {
    if (el instanceof HTMLInputElement) take(el);
  });
}

/** «Спасброски от смерти»: three marks of success, three of failure; shown at 0 hit points and below only. */
function deathMarks(h: Holder, d: DeathSaves, live: boolean, kind: 'ok' | 'fail', label: string): TemplateResult[] {
  const set = (next: DeathSaves) => h.setDeathSaves(next);
  const count = d[kind];
  return Array.from({ length: MARKS }, (_, i) => {
    const on = i < count;
    return live
      ? html`<button class="death-mark ${kind}" type="button" data-kind=${kind} aria-pressed=${String(on)} aria-label=${`${label} ${i + 1}`}
          @click=${() => set(kind === 'ok' ? { ...d, ok: markCount(d.ok, i) } : { ...d, fail: markCount(d.fail, i) })}></button>`
      : html`<i class="death-mark ${kind}" data-kind=${kind} aria-pressed=${String(on)}></i>`;
  });
}

/** Three of one kind: a word; the table does nothing by itself. '' before that. */
export const deathEnd = (d: DeathSaves): string => (d.ok >= MARKS ? t('стабилен') : d.fail >= MARKS ? t('погиб') : '');

/** The death saves on a screen for fingers: a line of their own in the head, with what to do and marks big enough to press. */
export function deathSavesRow(table: Table, target: Target, char: CharSheet | CharGm, live: boolean): Tpl {
  const h = holderOf(table, target, char);
  if (h === null || !deathSavesShown(h.hp())) return nothing;
  const d = h.deathSaves();
  const end = deathEnd(d);
  return html`<div class="sheet-death-row" role="group" aria-label=${t('Спасброски от смерти: успехи и провалы')}>
    <div class="death-top"><span><b>${t('Спасброски от смерти')}</b>${end ? html` · <b class="death-end">${end}</b>`
      : live ? html`<small>${t('Бросьте d20: 10 и больше — успех, меньше — провал. Отметьте сами.')}</small>` : nothing}</span>
      ${live && !end ? html`<button class="sh-btn pri" type="button" @click=${() => void table.rolls.roll(deathSaveRoll(char.id, target.token ?? undefined))}>${t`Бросить ${'d20'}`}</button>` : nothing}</div>
    <div class="death-lines"><span>${t('Успехи')}<span class="death-marks">${deathMarks(h, d, live, 'ok', t('Успех'))}</span></span>
      <span>${t('Провалы')}<span class="death-marks">${deathMarks(h, d, live, 'fail', t('Провал'))}</span></span></div>
  </div>`;
}

function deathSaves(h: Holder, d: DeathSaves, live: boolean, bare: boolean): TemplateResult {
  const ending = deathEnd(d);
  const end = ending ? html` <b class="death-end">${ending}</b>` : nothing;
  // the word goes when the head's line is short (CondFit.bare): kept out of the flow, invisible, measured; the title stays
  return html`<span class="sh-chip sheet-death" title=${t('Спасброски от смерти: успехи и провалы. Бросьте d20: 10 и больше — успех')}><span class=${bare ? 'death-word sheet-out' : 'death-word'}
    aria-hidden=${bare ? 'true' : nothing}>${t('Спасброски')}</span>
    <span class="death-marks" role="group" aria-label=${t('Успехи')}><small aria-hidden="true">${t('успехи')}</small>${deathMarks(h, d, live, 'ok', t('Успех'))}</span>
    <span class="death-marks" role="group" aria-label=${t('Провалы')}><small aria-hidden="true">${t('провалы')}</small>${deathMarks(h, d, live, 'fail', t('Провал'))}</span>${end}</span>`;
}

/**
 * How the head lays the conditions out (sheet.ts headLineFit): `compact` draws «+ состояние» as «+»; `fold` draws one chip
 * «состояния: N» for all of them. The forms not in use are still drawn, out of the flow and invisible (`sheet-out`), so
 * the head can measure them.
 */
export interface CondFit {
  compact: boolean;
  fold: boolean;
  /** The death saves without their word «Спасброски»; what each three marks are stays said. */
  bare?: boolean;
  /** false: neither «+ состояние» nor «+» stands on the line (with conditions on, «состояния: N» offers it). */
  add?: boolean;
  /** The death saves have a line of their own (deathSavesRow). */
  deathApart?: boolean;
}

/** A condition in a popover of several: a press opens it in the same place. */
const conditionRow = (table: Table, at: Element, h: ConditionHolder, c: Condition): TemplateResult => html`<button class="sh-chip sheet-cond-row" type="button"
  title=${t`${conditionLabel(c)}: изменить или снять`} @click=${() => openCondition(table, at, h, c.id)}>${conditionLabel(c)}</button>`;

/** «состояния: N»: every condition as a row that opens it, and «+ состояние». */
function openFolded(table: Table, at: Element, h: Holder): void {
  const pop = table.ctx.ui.shell.pop;
  pop.open(at, () => html`<div class="cond-pop">
    <div class="cond-list cond-folded">${repeat(h.conditions(), (c) => c.id, (c) => conditionRow(table, at, h, c))}</div>
    <div class="cond-row"><span class="sp"></span><button class="sh-btn" type="button" @click=${() => openConditionPicker(table, at, h)}>${t('+ состояние')}</button></div>
  </div>`, { label: t('Состояния'), width: COND_POP_WIDTH });
}

/**
 * The head's conditions: the death saves (hit points 0 and below), a chip per condition, «+ состояние». `live`: this viewer
 * changes them (the GM, the owner; «Игра», so a closed sheet leaves them open). Nothing to show draws nothing. `fit`: the
 * head's choice of forms (CondFit); the death saves never fold.
 */
export function conditionChips(table: Table, target: Target, char: CharSheet | CharGm, live: boolean, fit: CondFit = { compact: false, fold: false }): Tpl {
  const pop = table.ctx.ui.shell.pop;
  const h = holderOf(table, target, char);
  if (h === null) return nothing;
  const list = h.conditions();
  const dying = fit.deathApart !== true && deathSavesShown(h.hp());
  if (!live && list.length === 0 && !dying) return nothing;
  const fold = fit.fold && list.length > 0;
  const noAdd = fit.add === false;
  const out = (hide: boolean) => (hide ? ' sheet-out' : '');
  const hidden = (hide: boolean) => (hide ? 'true' : nothing);
  const add = (e: Event) => {
    const at = e.currentTarget as Element;
    toggle(pop, at, () => openConditionPicker(table, at, h));
  };
  return html`<span class="sheet-conds">
    ${dying ? deathSaves(h, h.deathSaves(), live, fit.bare === true) : nothing}
    ${repeat(list, (c) => c.id, (c) => (live
      ? html`<button class=${`sh-chip sheet-cond${out(fold)}`} type="button" aria-haspopup="dialog" aria-hidden=${hidden(fold)} title=${t`${conditionLabel(c)}: изменить или снять`}
          @click=${(e: Event) => {
            const at = e.currentTarget as Element;
            toggle(pop, at, () => openCondition(table, at, h, c.id));
          }}>${conditionLabel(c)}</button>`
      : html`<span class=${`sh-chip sheet-cond${out(fold)}`} aria-hidden=${hidden(fold)}>${conditionLabel(c)}</span>`))}
    ${list.length > 0
      ? live
        ? html`<button class=${`sh-chip sheet-cond-fold${out(!fold)}`} type="button" aria-haspopup="dialog" aria-hidden=${hidden(!fold)}
            title=${list.map(conditionLabel).join(', ')} @click=${(e: Event) => {
              const at = e.currentTarget as Element;
              toggle(pop, at, () => openFolded(table, at, h));
            }}>${t`состояния: ${list.length}`}</button>`
        : html`<span class=${`sh-chip sheet-cond-fold${out(!fold)}`} aria-hidden=${hidden(!fold)} title=${list.map(conditionLabel).join(', ')}>${t`состояния: ${list.length}`}</span>`
      : nothing}
    ${live
      ? html`<button class=${`sh-chip sheet-cond-add${out(fit.compact || noAdd)}`} type="button" aria-haspopup="dialog" aria-hidden=${hidden(fit.compact || noAdd)} @click=${add}>${t('+ состояние')}</button>
          <button class=${`sh-chip sheet-cond-add-mini sheet-cond-mini${out(!fit.compact || noAdd)}`} type="button" aria-haspopup="dialog" aria-hidden=${hidden(!fit.compact || noAdd)}
            aria-label=${t('Добавить состояние')} title=${t('Добавить состояние')} @click=${add}>+</button>`
      : nothing}
  </span>`;
}
