// The sheet, the dock tab «Лист» (the approved mockup's #p-sheet): a sticky head — portrait,
// name, the muted line, the switch «Игра / Правка», then the tabs «Персонаж · О себе», the mini hit point bar, the
// temporary points, «Защита» and the counters that stand on the panel — over the two tab bodies.
// All tab bodies are rendered and the inactive ones hidden, so a field keeps its focus and its text across renders.
// The sheet follows the selection while it is on the screen; the head is one lit-html tree per subject, so a render on
// data that did not change replaces no node (a text being selected stays selected).

import { html, nothing } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { keyed } from 'lit-html/directives/keyed.js';
import { ref } from 'lit-html/directives/ref.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { newId } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Counter, Id } from '../../../shared/model.ts';
import { plural } from '../../../shared/objects/rules.ts';
import type { DockTab } from '../../shell/dock.ts';
import { FIT } from '../../shell/layout.ts';
import { isPhone, isTouch } from '../../shell/phone.ts';
import { panelBox } from '../../shell/ui-scale.ts';
import type { CharGm, CharSheet, CharView, Hp } from '../../../shared/view.ts';
import { parseText } from '../state/parse.ts';
import { defenseOf, defenseTokens, hasSheet, hpPercent } from '../state/read.ts';
import { notesToPage } from '../state/records.ts';
import type { Target } from '../state/store.ts';
import type { SheetTab, SheetTabId, Table } from '../table.ts';
import { conditionChips, deathSavesRow } from './conditions.ts';
import { COUNTER_LIST_POP, counterList } from './counter-list.ts';
import { openDefensePop } from './def-pop.ts';
import { errorText } from './errors.ts';
import { openHpPop } from './hp-pop.ts';
import { avatar } from './parts.ts';
import { bioTab } from './sheet-bio.ts';
import { mainTab, type CounterAdder, type MainHooks } from './sheet-main.ts';
import { ofLimit, type Access, type SectionCtx, type SheetUi } from './sheet-sections.ts';
import { turnEndOf } from './turn-end.ts';
import { mountView, touchesChar, type Tpl } from './view.ts';
import { t } from '../../../shared/i18n.ts';

export interface Sheet {
  open(t: Target, o?: { tab?: SheetTabId; fresh?: boolean }): void;
  close(): void;
  current(): Target | null;
  /** Draw again, e.g. after the look editor slot was filled. */
  refresh(): void;
}

/** «Игра»: hit points, temporary points and counter values change; «Правка»: everything this viewer may change. */
export type SheetMode = 'play' | 'edit';

const GONE_MS = 2000;
/** The head's portrait, px (the mockup's .sticky .pt). */
const HEAD_PORTRAIT = 46;
/** Counter chips in the head before «ещё N», at most. */
const HEAD_COUNTERS = 3;
/** The head's row gap and a chip's least width (table.css .sheet-row2, .sheet-ce: 4.5em of 12 px) where no style can be read. */
const HEAD_GAP_PX = 6;
const CHIP_MIN_PX = 54;
/** The gap inside the death saves chip (table.css `.sheet-death`), for a page that resolves no style. */
const DEATH_GAP_PX = 4;
/** Where the page keeps the folded sections and the switch «только мои» (one page's choice, `localStorage`). */
const FOLDS_KEY = 'dnd3d-sheet-folds';
const ONLY_KEY = 'dnd3d-sheet-only';
const TABS: ReadonlyArray<readonly [SheetTab, string]> = [['main', t('Персонаж')], ['bio', t('О себе')]];
/** The tab ids of the sheet before the rebuild, as `openSheet` still accepts them. */
const OLD_TABS: Readonly<Record<string, SheetTab>> = { sheet: 'main', abilities: 'main', notes: 'bio', look: 'main' };
/** Not the brief's wording: its first two words are a GM phrase of GM_WORDS (tools/build.mjs), which the players' build refuses. */
const LOCKED_TITLE = t('Ведущий закрыл листы');
const clearInvalid = (e: Event) => (e.currentTarget as HTMLElement).removeAttribute('aria-invalid');

/** A value of the page's own storage; nothing where it cannot be read (a private window). */
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function keep(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // a page without storage keeps the choice until it closes
  }
}
function storedFolds(): Set<string> {
  try {
    const v: unknown = JSON.parse(stored(FOLDS_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 100) : []);
  } catch {
    return new Set();
  }
}

/** A tab id as `openSheet` takes it: the three of the sheet, or one of the four before them; null for anything else. */
export function sheetTabOf(id: unknown): SheetTab | null {
  if (typeof id !== 'string') return null;
  if (TABS.some(([t]) => t === id)) return id as SheetTab;
  return Object.prototype.hasOwnProperty.call(OLD_TABS, id) ? OLD_TABS[id] ?? null : null;
}

/**
 * The muted line under the name: «N ур. · класс · происхождение · профессия» from the fields of the character file v2
 * (spec «Лист»), the empty ones left out; the `subtitle` of the v1 file when class, origin and profession are all empty.
 */
export function headLine(c: Pick<CharView, 'subtitle'> & Partial<Pick<CharSheet, 'level' | 'class' | 'origin' | 'profession'>>): string {
  const parts = [c.class, c.origin, c.profession].map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  if (parts.length === 0) return c.subtitle;
  const level = typeof c.level === 'number' && c.level > 0 ? [t`${c.level} ур.`] : [];
  return [...level, ...parts].join(' · ');
}

/** «Пределы: …» under the head in «Правка»: the limits of what this sheet edits now. */
export interface HeadFitIn {
  /** Width left on the line of «Защита» after it and the row's gap, px. */
  room: number;
  /** Natural widths of the first counter chips (up to three), px. */
  chips: readonly number[];
  /** Pinned counters in all. */
  total: number;
  /** The least width a chip shrinks to with «…», px. */
  min: number;
  gap: number;
  /** Width of the chip «ещё N», px. */
  more: number;
}

/**
 * How many counter chips stand on the line of «Временные хиты» and «Защита» (rule «Many counters in the sheet's head»
 * of the rebuild plan): the most, up to three, that fit there each shrunk to its least width (a narrower chip keeps
 * its own), with «ещё N» after them when some counters are left. 0: «ещё N» alone. The head so never grows a fourth line.
 */
export function headCounterFit(i: HeadFitIn): number {
  for (let k = Math.min(HEAD_COUNTERS, i.chips.length, i.total); k > 0; k--) {
    let need = (k - 1) * i.gap + (i.total > k ? i.gap + i.more : 0);
    for (let j = 0; j < k; j++) need += Math.min(i.chips[j], i.min);
    if (need <= i.room + FIT) return k;
  }
  return 0;
}

/** What shares the line after «Защита»: the counter chips, «ещё N», the death saves, the conditions, «+ состояние». */
export interface HeadLineIn extends HeadFitIn {
  /** Width of the death saves chip, 0 when hit points are above 0. */
  death: number;
  /** Width of the death saves chip without its word «Спасброски» (the marks alone). */
  deathBare: number;
  /** Natural widths of the condition chips. */
  conds: readonly number[];
  /** Width of the chip «состояния: N». */
  fold: number;
  /** Widths of «+ состояние» and of its compact «+» (0: not drawn, a viewer who changes nothing). */
  add: number;
  addMini: number;
}
/**
 * The head's choice: `chips` counter chips stand, `compact` draws «+», `fold` one chip «состояния: N», `more` draws
 * «ещё N» while counters are left, `bare` the death saves without their word, `add` false leaves «+» off the line.
 */
export interface HeadLineFit { chips: number; compact: boolean; fold: boolean; more: boolean; bare: boolean; add: boolean }

/**
 * One budget for the line of «Временные хиты» and «Защита» (rule «Many counters in the sheet's head»): the death saves take their place first, and everything else after
 * «Защита» gives way in this order — «+ состояние» becomes «+» when every counter then keeps its whole name, the counter
 * chips shrink to their least width, «+ состояние» becomes «+», the
 * counter chips go behind «ещё N» down to «ещё N» alone, the conditions fold into one chip «состояния: N» (the counters
 * then take back what that frees). When that is still too wide (the death saves are long): «ещё N» leaves the line (the
 * counters stay on the bottom panel and in «Ресурсы»), the death saves drop their word (the marks stay), «+» leaves the
 * line (with conditions on, «состояния: N» still offers «+ состояние»). The death saves never fold. The head so keeps
 * three lines. An empty box of counters takes no gap (CSS `.sheet-ces-empty`).
 */
export function headLineFit(i: HeadLineIn): HeadLineFit {
  const top = Math.min(HEAD_COUNTERS, i.chips.length, i.total);
  const width = (f: HeadLineFit): number => headLineWidth(i, f);
  const form = (chips: number, compact: boolean, fold: boolean, rest: Partial<HeadLineFit> = {}): HeadLineFit =>
    ({ chips, compact, fold, more: true, bare: false, add: true, ...rest });
  const fits = (f: HeadLineFit) => width(f) <= i.room + FIT;
  const first = form(top, false, false);
  if (fits(first)) {
    // names cut to two letters say nothing: the words of the button go first when that saves them all
    const whole = (f: HeadLineFit) => headLineWidth({ ...i, min: Infinity }, f) <= i.room + FIT;
    const plus = form(top, true, false);
    return top > 0 && !whole(first) && whole(plus) ? plus : first;
  }
  for (let k = top; k >= 0; k--) if (fits(form(k, true, false))) return form(k, true, false);
  const folded = i.conds.length > 0;
  if (folded) for (let k = top; k >= 0; k--) if (fits(form(k, true, true))) return form(k, true, true);
  // the further steps, after the ruled ones; each keeps what the step before took
  const steps: Array<Partial<HeadLineFit>> = [];
  if (i.total > 0) steps.push({ more: false });
  if (i.death > 0) steps.push({ bare: true });
  if (i.add > 0 || i.addMini > 0) steps.push({ add: false });
  let last = form(0, true, folded);
  for (const step of steps) {
    last = { ...last, ...step };
    if (fits(last)) return last;
  }
  return last;
}

/** The least width a form of the line after «Защита» takes (the counter chips at their least width), gaps included. */
export function headLineWidth(i: HeadLineIn, f: HeadLineFit): number {
  let w = 0;
  let n = 0;
  const put = (x: number) => {
    if (!(x > 0)) return;
    w += (n > 0 ? i.gap : 0) + x;
    n++;
  };
  for (let j = 0; j < f.chips; j++) put(Math.min(i.chips[j] ?? i.min, i.min));
  if (i.total > f.chips && f.more) put(i.more);
  put(f.bare ? i.deathBare : i.death);
  if (f.fold && i.conds.length > 0) put(i.fold);
  else for (const c of i.conds) put(c);
  if (f.add) put(f.compact ? i.addMini : i.add);
  return w;
}

export function limitsLine(): string {
  const counters = plural(LIMITS.counters, ['счётчик', 'счётчика', 'счётчиков']); // lang: as is
  const features = plural(LIMITS.features, ['особенность', 'особенности', 'особенностей']); // lang: as is
  const items = plural(LIMITS.items, ['предмет', 'предмета', 'предметов']); // lang: as is
  return t`Правка: меняйте базовые числа, добавляйте, перетаскивайте и удаляйте строки и разделы. Всё сохраняется само. Пунктир показывает, что можно менять. Пределы: ${LIMITS.counters} ${counters}, ${LIMITS.features} ${features}, ${LIMITS.items} ${items}, ${LIMITS.sections} своих разделов.`;
}

const sameTarget = (a: Target | null, b: Target | null): boolean => a?.char === b?.char && (a?.token ?? null) === (b?.token ?? null);
const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
const counterValue = (c: Counter): string => (c.max === null ? String(c.cur) : `${c.cur}/${c.max}`);

export function mountSheet(host: HTMLElement, table: Table, dockTab: DockTab): Sheet {
  const { store, ctx } = table;
  const shell = ctx.ui.shell;

  let target: Target | null = null;
  /** The character shown last, kept after the tab closes: the GM with nothing selected sees it again. */
  let last: Target | null = null;
  /** The selection the sheet last looked at: only a new one moves the sheet to another character. */
  let seenSel: Id | null = null;
  /** True while `open()` shows the dock tab: its onShow must not follow the selection away from what was named. */
  let showing = false;
  let tab: SheetTab = 'main';
  let mode: SheetMode = 'play';
  let fresh = false;
  /** The name last shown, for the message when the character is deleted. */
  let lastName = '';
  let gone: { timer: number } | null = null;
  /** Something was saved since the drawer opened: only then does «Сохранено» mean anything. */
  let edited = false;
  let adding = false;
  let nameEl: HTMLInputElement | null = null;
  let counterEl: HTMLInputElement | null = null;
  /** The anchor of the popover this sheet opened last; it closes when the subject changes. */
  let popAt: Element | null = null;
  /** The popover at `popAt` is the list of every counter (the head's «ещё N»): it follows the values while open. */
  let listOpen = false;
  /** Counter chips shown in the head: those that fit on the line of «Защита» at the last measure (headCounterFit). */
  let headFit: HeadLineFit = { chips: HEAD_COUNTERS, compact: false, fold: false, more: true, bare: false, add: true };
  /** Pinned counters of the head as last drawn. */
  let headTotal = 0;
  /** «Перенести на страницу «Заметки»» is on its way: a second press sends nothing. */
  let moving = false;
  /** Sections folded and the switch «только мои»: this page's, kept in the browser. */
  const folds = storedFolds();
  let onlyMine = stored(ONLY_KEY) === '1';
  /** Rows of `.item.x` open (techniques, features, wealth), by key. */
  const openRows = new Set<string>();

  const takeName = (el?: Element) => (nameEl = el instanceof HTMLInputElement ? el : null);
  const takeCounter = (el?: Element) => (counterEl = el instanceof HTMLInputElement ? el : null);

  function blurInside(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && host.contains(active)) active.blur();
  }

  function closePop(): void {
    if (popAt && shell.pop.isOpen(popAt)) shell.pop.close();
    popAt = null;
    listOpen = false;
  }

  /** Forget what belonged to the character shown; an upload on its way still saves into its own character. */
  function forget(): void {
    if (gone) window.clearTimeout(gone.timer);
    gone = null;
    edited = false;
    adding = false;
  }

  /** Who may switch to «Правка»: the GM always; a player on an own sheet the GM has not closed. */
  const mayEdit = (charId: Id): boolean => store.access(charId) === 'full';
  /** The mode in force: «Правка» falls back to «Игра» the moment the right to edit goes (the GM closed the sheets). */
  const editing = (charId: Id): boolean => mode === 'edit' && mayEdit(charId);

  /** Show `t`; the mode returns to «Игра» on another subject, the tab to «Персонаж» on another character unless kept. */
  function setSubject(t: Target, o: { tab?: SheetTabId; fresh?: boolean; keepTab?: boolean } = {}): void {
    const otherChar = target?.char !== t.char;
    const other = otherChar || !sameTarget(target, t);
    if (other) {
      // an edit still in a field belongs to the character it was typed for
      blurInside();
      closePop();
      mode = 'play';
    }
    if (otherChar) forget();
    target = { char: t.char, token: t.token };
    last = target;
    const asked = sheetTabOf(o.tab);
    tab = asked ?? (otherChar && !o.keepTab ? 'main' : tab);
    fresh = o.fresh === true;
    // a character just made is named at once: its name field is in «Правка»
    if (fresh && mayEdit(t.char)) mode = 'edit';
    lastName = store.char(t.char)?.name ?? lastName;
    view.refresh();
  }

  function open(t: Target, o: { tab?: SheetTabId; fresh?: boolean } = {}): void {
    seenSel = store.selection();
    setSubject(t, o);
    showing = true;
    try {
      shell.dock.show(dockTab.id);
    } finally {
      showing = false;
    }
  }

  function close(): void {
    if (!target) return;
    blurInside();
    closePop();
    forget();
    // before the dock hides: its onHide comes back here and must find nothing open
    target = null;
    mode = 'play';
    view.refresh();
    const dock = shell.dock;
    if (dock.current() === dockTab.id) dock.hide();
    // closeSheet() or Escape in a floating window closes that window
    else if (dock.floating(dockTab.id) && dockTab.visible()) dock.toggle(dockTab.id);
  }

  /** The viewer's own character: the figurine they play now (the GM's selected one), else their main character. */
  function own(): Target | null {
    const caster = store.activeCaster();
    const tok = caster === null ? undefined : store.token(caster);
    if (tok) return { char: tok.char, token: tok.id };
    const main = store.mainChar();
    return main !== null && store.char(main) ? { char: main, token: null } : null;
  }

  const alive = (t: Target | null): Target | null => (t && store.char(t.char) ? t : null);

  /**
   * What the tab shows when it comes on the screen or the selection changes: a newly selected figurine's character;
   * for a player with nothing selected, the own character; otherwise what it shows, or showed last.
   */
  function follow(): void {
    const sel = store.selection();
    const tok = sel === null ? undefined : store.token(sel);
    const isNew = sel !== seenSel;
    seenSel = sel;
    let next: Target | null = null;
    if (tok && isNew) next = { char: tok.char, token: tok.id };
    else if (!tok && store.me().role !== 'gm') next = own();
    if (!next && !target) next = alive(last) ?? (tok ? { char: tok.char, token: tok.id } : null);
    if (next && !sameTarget(next, target)) setSubject(next, { keepTab: true });
  }

  /** The tabs of this sheet: the two of every sheet, and the GM's own one where his layer gives it. */
  function tabsOf(t: Target, char: CharView): ReadonlyArray<readonly [SheetTab, string]> {
    const gm = table.slots.sheetGmTab?.(t, char) ?? null;
    return gm === null ? TABS : [...TABS, ['gm', gm.label]];
  }

  function select(id: SheetTab): void {
    tab = id;
    view.refresh();
  }

  function setMode(next: SheetMode): void {
    if (next === mode || (next === 'edit' && (!target || !mayEdit(target.char)))) return;
    // a value typed in «Правка» is committed before its field goes
    blurInside();
    mode = next;
    view.refresh();
  }

  async function addCounter(): Promise<void> {
    const whom = target;
    const input = counterEl;
    if (!whom || !input || adding) return;
    const name = parseText(input.value, { max: LIMITS.counterName, required: true });
    if (name === undefined) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    adding = true;
    view.refresh();
    const res = await store.addCounter(whom, name);
    if (!res.ok) table.toast(t`Не сохранено: ${errorText(res)}`);
    // the drawer may show another character by now, and the field is that character's
    if (target?.char !== whom.char) return;
    adding = false;
    if (res.ok) input.value = '';
    view.refresh();
  }

  async function release(id: Id): Promise<void> {
    const res = await store.releaseChar(id);
    if (!res.ok) {
      table.toast(t`Не получилось: ${errorText(res)}`);
      return;
    }
    if (target?.char === id) close();
  }

  /** A popover of this sheet at `anchor`; a second press on the same anchor closes it. */
  function toggle(anchor: Element, openIt: () => void): void {
    if (shell.pop.isOpen(anchor)) {
      shell.pop.close();
      return;
    }
    openIt();
    popAt = anchor;
    listOpen = false;
  }

  /** The hit point popover of the bottom panel (hp-pop.ts), from the mini bar or the temporary points chip. */
  const openHp = (t: Target) => (e: Event) => {
    const at = e.currentTarget as Element;
    toggle(at, () => openHpPop(table, at, t));
  };

  /** The chip «Защита»: a popover with what the number is made of (def-pop.ts); the override is set in the section «Бой». */
  const defenseClick = (char: CharSheet | CharGm, token: Id | null) => (e: Event) => {
    const at = e.currentTarget as Element;
    toggle(at, () => openDefensePop(table, at, char.id, token));
  };
  /** Its number with what the lasting effects on the character's figurines add while they last. */
  const defenseChip = (char: CharSheet | CharGm, token: Id | null): Tpl => {
    const d = defenseOf(char, defenseTokens(char, store.tokensOf(char.id), token)).value;
    return html`<button class="sh-chip sheet-def" type="button" title=${t`Защита ${d}: из чего сложена`} aria-haspopup="dialog" @click=${defenseClick(char, token)}>${t('Защита')} <b>${d}</b></button>`;
  };

  /** The mockup's .mini: a bar with «hp / max»; a button that opens the hit point popover when the viewer may change it. */
  function miniHp(target: Target, hp: Hp, live: boolean): Tpl {
    const fill = html`<i style=${`width:${percent(hpPercent(hp))}`}></i><span>${hp.hp} / ${hp.hpMax}</span>`;
    return live
      ? html`<button class="sheet-mini" type="button" title=${t('Урон, лечение, временные хиты')} aria-label=${t`Хиты ${hp.hp} из ${hp.hpMax}`} @click=${openHp(target)}>${fill}</button>`
      : html`<span class="sheet-mini" role="img" aria-label=${t`Хиты ${hp.hp} из ${hp.hpMax}`}>${fill}</span>`;
  }

  /**
   * The head's «ещё N»: the list of every counter, as the panel's «ещё N» (counter-list.ts). A row's number opens its
   * popover at this chip; a press then brings the list back, and a press on the open list closes it.
   */
  const openList = (t: Target) => (e: Event) => {
    const at = e.currentTarget as Element;
    if (shell.pop.isOpen(at) && listOpen) {
      shell.pop.close();
      listOpen = false;
      return;
    }
    shell.pop.open(at, () => counterList(table, t, { numberAt: () => at, onNumber: () => (listOpen = false) }), COUNTER_LIST_POP);
    popAt = at;
    listOpen = true;
  };

  /**
   * Row two of the head: the tabs, the mini bar, the temporary points, «Защита», the counters standing on the panel.
   * The counter chips flow on the line of «Защита»: up to three are drawn, those that do not fit there (fitHead) stand
   * out of the flow, invisible and measured, and «ещё N» counts them with the rest (rule «Many counters in the sheet's
   * head» of the rebuild plan). With nothing behind it «ещё» is drawn invisible too, so that its width is known.
   */
  function headRow2(target: Target, char: CharView, access: Access): Tpl {
    const hp = store.hpOf(target);
    const live = access !== 'none' && hasSheet(char);
    const sheet = hasSheet(char) ? char : null;
    // the counters that are bars on the bottom panel: those of the file v2 with `pinned` (a v1 view counts every one)
    const pinned = sheet ? store.countersOf(target).filter((c) => c.pinned !== false) : [];
    return html`<div class="sheet-row2">
      ${sheet
        ? html`<span class="sh-seg sheet-tabs" role="tablist" aria-label=${t('Разделы листа')}>${tabsOf(target, char).map(([id, label]) => html`<button type="button" role="tab"
            aria-selected=${String(tab === id)} @click=${() => select(id)}>${label}</button>`)}</span>`
        : nothing}
      ${hp ? miniHp(target, hp, live) : nothing}
      ${hp && sheet
        ? live
          ? html`<button class="sh-chip sheet-temp" type="button" title=${t('Изменить временные хиты')} @click=${openHp(target)}>${t`Временные хиты: ${hp.hpTemp}`}</button>`
          : html`<span class="sh-chip sheet-temp">${t`Временные хиты: ${hp.hpTemp}`}</span>`
        : nothing}
      ${sheet ? defenseChip(sheet, target.token) : nothing}
      ${pinned.length > 0 ? counterChips(target, pinned) : nothing}
      ${sheet ? conditionChips(table, target, sheet, access !== 'none', { compact: headFit.compact, fold: headFit.fold, bare: headFit.bare, add: headFit.add, deathApart: isTouch() }) : nothing}
    </div>${sheet && isTouch() ? deathSavesRow(table, target, sheet, access !== 'none') : nothing}`;
  }

  function counterChips(target: Target, pinned: readonly Counter[]): Tpl {
    headTotal = pinned.length;
    const shown = Math.min(headFit.chips, HEAD_COUNTERS, pinned.length);
    const left = pinned.length - shown;
    const more = left > 0 && headFit.more;
    return html`<span class=${shown > 0 || more ? 'sheet-ces' : 'sheet-ces sheet-ces-empty'}>${repeat(pinned.slice(0, HEAD_COUNTERS), (c) => c.id, (c, i) => html`<span class=${i >= shown ? 'sh-chip sheet-ce sheet-out' : 'sh-chip sheet-ce'}
        aria-hidden=${i >= shown ? 'true' : nothing} title=${`${c.name} ${counterValue(c)}`}><span class="sheet-ce-n">${c.name}</span> <span class="sheet-ce-v">${counterValue(c)}</span></span>`)}${more
        ? html`<button class="sh-chip sheet-more" type="button" aria-haspopup="dialog" title=${t('Все счётчики')} @click=${openList(target)}>${t`ещё ${left}`}</button>`
        : html`<span class="sh-chip sheet-more sheet-out" aria-hidden="true">${t`ещё ${left > 0 ? left : pinned.length}`}</span>`}</span>`;
  }

  /**
   * Measures the line of «Защита» and everything after it (forms out of the flow keep their boxes) and redraws the head
   * when another layout fits (headLineFit). Runs after each paint and each relayout of the shell (the dock's
   * width changed). A page that lays nothing out changes nothing.
   */
  function fitHead(): void {
    const row = host.querySelector('.sheet-row2');
    // no counter on the panel: no box of chips, the line still holds the death saves, the conditions and «+»
    const ces = row?.querySelector('.sheet-ces') ?? null;
    // the chips follow «Защита»; a card without it measures from what stands before them
    const def = row?.querySelector('.sheet-def') ?? ces?.previousElementSibling;
    if (!row || !def) return;
    const r = panelBox(row);
    if (!(r.width > 0)) return;
    const style = (el: Element): CSSStyleDeclaration | null => (typeof getComputedStyle === 'function' ? getComputedStyle(el) : null);
    const px = (v: string | undefined, fallback: number): number => {
      const n = parseFloat(v ?? '');
      return Number.isFinite(n) ? n : fallback;
    };
    const gap = px(style(row)?.columnGap, HEAD_GAP_PX);
    const chipEls = Array.from(ces?.querySelectorAll('.sheet-ce') ?? []);
    const chips = chipEls.map((c) => {
      const w = panelBox(c).width;
      const name = c.querySelector('.sheet-ce-n');
      // a shrunk chip: its name's whole text is its scroll width
      const cut = name ? name.scrollWidth - name.clientWidth : 0;
      return Number.isFinite(cut) && cut > 0 ? w + cut : w;
    });
    // a browser gives the least width resolved in px; an unresolved «4.5em» (read as 4.5) takes the fallback
    const least = chipEls.length > 0 ? px(style(chipEls[0])?.minWidth, CHIP_MIN_PX) : CHIP_MIN_PX;
    const min = least >= CHIP_MIN_PX / 2 ? least : CHIP_MIN_PX;
        const total = ces ? headTotal : 0;
    const widthOf = (el: Element | null | undefined): number => (el ? panelBox(el).width : 0);
    const more = widthOf(ces?.querySelector('.sheet-more'));
    const conds = row.querySelector('.sheet-conds');
    // the death saves with and without their word, whichever form is drawn now
    const deathEl = conds?.querySelector('.sheet-death') ?? null;
    const word = deathEl?.querySelector('.death-word') ?? null;
    const drawn = widthOf(deathEl);
    const wordW = deathEl && word && drawn > 0 ? widthOf(word) + px(style(deathEl)?.columnGap, DEATH_GAP_PX) : 0;
    const bareNow = word?.classList.contains('sheet-out') === true;
    const lineIn: HeadLineIn = {
      room: r.right - panelBox(def).right - gap, chips, total, min, gap, more,
      death: bareNow ? drawn + wordW : drawn,
      deathBare: bareNow ? drawn : Math.max(0, drawn - wordW),
      conds: Array.from(conds?.querySelectorAll('.sheet-cond') ?? []).map(widthOf),
      fold: widthOf(conds?.querySelector('.sheet-cond-fold')),
      add: widthOf(conds?.querySelector('.sheet-cond-add')),
      addMini: widthOf(conds?.querySelector('.sheet-cond-mini')),
    };
    const fit = headLineFit(lineIn);
    // the box of the chips never shrinks under what it shows (the chips at their least width and «ещё N»), and it is
    // as wide as what it shows where the line has room (never growing into the line's free room: the mockup's 6 px
    // between chips), so what follows it stands right after it
    const shown = Math.min(fit.chips, total);
    const withMore = total > shown && fit.more;
    let need = (shown > 0 ? (shown - 1) * gap : 0) + (withMore ? (shown > 0 ? gap : 0) + more : 0);
    let natural = need;
    for (let j = 0; j < shown; j++) {
      need += Math.min(chips[j] ?? min, min);
      natural += chips[j] ?? min;
    }
    const rest = headLineWidth(lineIn, { ...fit, chips: 0, more: false });
    const free = lineIn.room - (rest > 0 ? rest + gap : 0);
    if (ces) {
      const box = ces as HTMLElement;
      box.style.minWidth = `${Math.round(need)}px`;
      box.style.flexBasis = `${+Math.max(need, Math.min(natural, free)).toFixed(2)}px`;
    }
    if ((Object.keys(fit) as Array<keyof HeadLineFit>).some((k) => fit[k] !== headFit[k])) {
      headFit = fit;
      view.refresh();
    }
  }

  /** The mode switch: «Правка» is off for a player while the GM keeps the sheets closed. */
  function modeSwitch(char: CharView, access: Access): Tpl {
    if (!hasSheet(char)) return nothing;
    const on = editing(char.id);
    const why = access === 'vitals' ? LOCKED_TITLE : access === 'none' ? t('Только просмотр') : nothing;
    return html`<span class="sh-seg sheet-mode" role="group" aria-label=${t('Режим листа')}>
      <button type="button" aria-pressed=${String(!on)} @click=${() => setMode('play')}>${t('Игра')}</button>
      <button type="button" aria-pressed=${String(on)} ?disabled=${access !== 'full'} title=${why} @click=${() => setMode('edit')}>${t('Правка')}</button>
    </span>`;
  }

  /** The field and «+ счётчик» of «Правка»: the field is kept between draws (ref), so typed text survives a delta. */
  const adder: CounterAdder = {
    render: (atLimit, count) => html`<span class="counter-add-row">
      <input class="inp" aria-label=${t('Название счётчика')} placeholder=${t('Название счётчика')} maxlength=${LIMITS.counterName} ?disabled=${atLimit}
        ${ref(takeCounter)} @input=${clearInvalid} @keydown=${(e: KeyboardEvent) => e.key === 'Enter' && void addCounter()}>
      <button class="sh-chip sheet-add" type="button" ?disabled=${store.phase() !== 'ready' || adding || atLimit} @click=${() => void addCounter()}>${t('+ счётчик')}</button>
      <span class="mut sm">${ofLimit(count, LIMITS.counters)}</span>
      ${atLimit ? html`<span class="hint">${t`Не больше ${LIMITS.counters} счётчиков.`}</span>` : nothing}
    </span>`,
  };

  /** What the sections ask of the sheet: folds and «только мои» kept in the browser, rows open, popovers. */
  const ui: SheetUi = {
    folded: (id) => folds.has(id),
    fold(id) {
      if (!folds.delete(id)) folds.add(id);
      keep(FOLDS_KEY, JSON.stringify([...folds]));
      view.refresh();
    },
    onlyMine: () => onlyMine,
    setOnlyMine(on) {
      onlyMine = on;
      keep(ONLY_KEY, on ? '1' : null);
      view.refresh();
    },
    isOpen: (key) => openRows.has(key),
    toggleOpen(key) {
      if (!openRows.delete(key)) openRows.add(key);
      view.refresh();
    },
    toggle,
    refresh: () => view.refresh(),
    editAt(find) {
      setMode('edit');
      requestAnimationFrame(() => {
        const to = host.querySelector<HTMLElement>(find);
        if (!to) return;
        const field = to.matches('input, button, select');
        // a block comes with its heading at the top, under the head of the sheet where that stays over what scrolls
        const top = host.querySelector<HTMLElement>('.sheet-head');
        const sticky = top !== null && typeof getComputedStyle === 'function' && getComputedStyle(top).position === 'sticky';
        to.style.scrollMarginTop = sticky ? `${top.offsetHeight + 8}px` : '';
        to.scrollIntoView({ block: field ? 'center' : 'start' });
        (field ? to : to.querySelector<HTMLElement>('input, button, select'))?.focus({ preventScroll: true });
      });
    },
  };

  /**
   * «О себе», the end: the notes are the page «Заметки» of «Записи» now: no field here edits
   * the old `notes` any more, one line leads to the page; text still left in the old field (typed after the migration, or
   * an outside edit of the file) is shown read-only and moved onto the page in one edit.
   */
  function notesLine(char: CharSheet | CharGm, access: Access): Tpl {
    const left = char.notes.trim();
    // the page first, as one request; the old field is cleared only once the server took the page (never two lanes
    // racing: a refused page must leave the text where it is)
    const move = async () => {
      const now = store.char(char.id);
      if (moving || !now || !hasSheet(now) || !now.notes.trim()) return;
      const ops = notesToPage(now.records?.pages ?? [], now.notes, newId);
      if (ops === null) {
        table.toast(t`Не перенесено: страниц не больше ${LIMITS.pages}`);
        return;
      }
      moving = true;
      view.refresh();
      const res = await store.wire.request('char:patch', { id: now.id, set: { ops } });
      moving = false;
      view.refresh();
      if (!res.ok) {
        table.toast(t`Не перенесено: ${errorText(res)}`);
        return;
      }
      store.patchChar(now.id, { notes: '' }, { notes: now.notes });
    };
    return html`<h4>${t('Заметки')}</h4>
      <p class="sheet-notes-moved">${t('Заметки теперь в «Записи» → «Страницы» → «Заметки».')}
        <button class="sh-chip" type="button" @click=${() => table.records.open({ section: 'pages', page: 'notes' })}>${t('Открыть')}</button></p>
      ${left
        ? html`<div class="sheet-old-notes">
            <p class="hint">${t('В старом поле заметок остался текст. Его можно перенести на страницу «Заметки».')}</p>
            <pre class="theirs" tabindex="0">${char.notes}</pre>
            ${access !== 'none' ? html`<button class="btn" type="button" ?disabled=${moving} @click=${() => void move()}>${t('Перенести на страницу «Заметки»')}</button>` : nothing}
          </div>`
        : nothing}`;
  }

  /** The base colour of the figurine: swatches, changed in «Правка». */
  function body(t: Target, char: CharSheet | CharGm, access: Access, edit: boolean): Tpl {
    const ctx: SectionCtx = { table, t, char, access, edit, ui };
    const hooks: MainHooks = { takeName, release: () => void release(char.id) };
    const gmTab = table.slots.sheetGmTab?.(t, char) ?? null;
    // a tab the GM's layer gave another character falls back to the first
    if (tab === 'gm' && gmTab === null) tab = 'main';
    return html`<div class="sheet-body">
      <section data-tab="main" role="tabpanel" ?hidden=${tab !== 'main'}>${mainTab(ctx, hooks, adder)}</section>
      <section data-tab="bio" role="tabpanel" ?hidden=${tab !== 'bio'}>${bioTab(ctx, notesLine(char, access))}</section>
      ${gmTab ? html`<section data-tab="gm" role="tabpanel" ?hidden=${tab !== 'gm'}>${gmTab.body()}</section>` : nothing}
    </div>`;
  }

  /**
   * A phone keyboard covers the lower half of the screen: the field typed into is brought into view. Only a field: a row
   * that rolls takes the focus while the finger is still on it, and moved away then it never got its click.
   */
  const reveal = (e: Event) => {
    if (isPhone() && e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.target.scrollIntoView({ block: 'center' });
  };

  function subject(target: Target, char: CharView): Tpl {
    const access = store.access(char.id);
    const edit = hasSheet(char) && editing(char.id);
    const pending = store.pending('char', char.id) || (target.token !== null && store.pending('token', target.token));
    edited ||= pending;
    const offline = store.phase() !== 'ready';
    const saved = access === 'none' ? t('Только просмотр')
      : offline ? t('Нет связи — сохраню, когда она вернётся')
      : pending ? t('Сохраняю…')
      : store.refused(char.id) ? t('Последняя правка не сохранена')
      : edited ? t('Сохранено')
      : '';
    const lines = [
      access === 'vitals' ? t('Ведущий закрыл листы от правки. Хиты, счётчики, вещи, записи и тексты «О себе» менять можно.') : '',
      access === 'none' ? t('Это чужой персонаж: только просмотр.') : '',
      hasSheet(char) && !char.unique && target.token !== null ? t`Шаблон. Хиты и счётчики — у фигурки «${store.nameOf(target.token)}», остальное общее.` : '',
    ].filter(Boolean);
    const shownName = target.token !== null && hasSheet(char) && !char.unique ? store.nameOf(target.token) || char.name : char.name;

    return html`<div class=${classMap({ 'sheet-inner': true, editing: edit })} role="dialog" aria-label=${t('Лист персонажа')} @focusin=${reveal}>
      <header class="sheet-head">
        <div class="sheet-row1">
          ${avatar(char, HEAD_PORTRAIT, table.assetUrl)}
          <div class="sheet-title">
            <b class="sheet-name" title=${shownName}>${shownName}</b>
            <div class="sheet-sub"><span class="sheet-line1">${headLine(char)}</span><span class="save-state" role="status">${saved}</span></div>
          </div>
          ${modeSwitch(char, access)}
        </div>
        ${headRow2(target, char, access)}
        ${edit ? html`<div class="sheet-limits">${limitsLine()}</div>` : nothing}
      </header>
      ${repeat(lines, (line) => line, (line) => html`<p class="sheet-line">${line}</p>`)}
      ${hasSheet(char) ? body(target, char, access, edit) : nothing}
    </div>`;
  }

  function template(): Tpl {
    // shown only while the tab is: opened by its button or key with no character to show
    if (!target) return store.me().role === 'player'
      ? html`<div class="sheet-none"><p>${t('Здесь будет лист вашего персонажа. Чужие листы открываются по щелчку на фигурке.')}</p>
          <button class="btn primary" type="button" @click=${() => table.openLobby()}>${t('Выбрать персонажа')}</button></div>`
      : html`<p class="sheet-none">${t('Выберите фигурку, чтобы открыть её лист.')}</p>`;
    if (gone) {
      return html`<div class="sheet-inner" role="dialog" aria-label=${t('Лист персонажа')}><p class="sheet-gone">${t('Этого персонажа больше нет.')}</p></div>`;
    }
    const char = store.char(target.char);
    if (!char) return nothing;
    // the figurine went away: its template's sheet now shows the defaults for new figurines
    if (target.token !== null && !store.token(target.token)) target = { char: target.char, token: null };
    const whom = target;
    lastName = char.name;

    if (fresh) {
      fresh = false;
      queueMicrotask(() => {
        nameEl?.focus();
        nameEl?.select();
      });
    }
    // one tree per subject: a render for the same subject updates values in place and replaces no node
    return html`${keyed(`${whom.char}|${whom.token ?? ''}`, subject(whom, char))}`;
  }

  const view = mountView(host, store, ['chars', 'tokens', 'abilities', 'settings', 'campaign', 'pending', 'phase', 'turn'], () => {
    const out = template();
    queueMicrotask(fitHead);
    // after this paint, so that the anchor is the one on the page: the open list shows the values just painted
    if (listOpen) queueMicrotask(() => {
      if (!popAt || !shell.pop.isOpen(popAt)) listOpen = false;
      else if (listOpen) shell.pop.refresh();
    });
    return out;
  }, undefined, touchesChar(store, (id) => id === target?.char));

  shell.onChange(fitHead);
  table.rolls.onChange(view.refresh);
  turnEndOf(table).onChange(view.refresh);

  // The right to edit went (the GM closed the sheets, the character changed hands): back to «Игра», so that the sheets
  // opened again do not bring the fields back without a press; a value still in a field is committed first.
  store.on(['settings', 'chars'], () => {
    if (mode !== 'edit' || !target || mayEdit(target.char)) return;
    blurInside();
    mode = 'play';
  });

  // another player on the page: the sheet of the one before stays only where he may change it too
  store.on('me', () => {
    last = null;
    if (target && store.access(target.char) === 'none') close();
  });

  store.on('chars', () => {
    if (!target || gone || store.char(target.char)) return;
    // it is the name of this page that changes: the character stays where it was, out of the next player's sight
    if (store.renaming() !== null) return close();
    gone = { timer: window.setTimeout(close, GONE_MS) };
    last = null;
    closePop();
    table.toast(t`Персонаж «${lastName}» удалён`, `gone ${target.char}`);
  });

  // The tab follows the selection while it is on the screen; a hidden tab catches up when it is shown.
  store.on('selection', () => {
    if (!gone && dockTab.visible()) follow();
  });

  // The dock shows the tab by its button or key: the selected figurine's character, else the viewer's own (a player),
  // else the one shown last. With none the tab stays and says what to do; hiding the dock here would take away the tab
  // it replaced (the GM's console).
  dockTab.onShow(() => {
    if (!showing && !gone) follow();
  });
  // The dock was hidden (its close button): the sheet closes.
  // Another tab took the dock, or the floating window was closed: the character stays, only a field in edit is committed.
  dockTab.onHide(() => {
    if (!target) return;
    const dock = shell.dock;
    if (dock.current() === null && !dock.floating(dockTab.id)) close();
    else {
      blurInside();
      closePop();
    }
  });
  // Escape closes the sheet after the current tool mode and before the selection (contract section 4.2);
  // a sheet under another dock tab is not on the screen and leaves Escape to others
  ctx.input.bindKey('Escape', () => {
    if (!target || !dockTab.visible()) return false;
    close();
    return true;
  }, 20);

  return { open, close, current: () => target, refresh: () => view.refresh() };
}
