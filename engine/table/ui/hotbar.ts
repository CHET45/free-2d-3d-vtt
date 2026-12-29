// The cells of the bottom panel, as the approved mockup lays them (`#hot`): a grid of
// cols × rows positions of the character's `bar` (shared/bar.ts), the digit of the first ten in the bottom right
// corner, «+N» for filled positions the grid has no room for, dashed empty cells with «+». A cell holds one quick action
// (spec «Ячейки»): a technique or an item's ability aims, an attack, a roll or a formula rolls through
// `table.rolls`, a feature says «применено» and changes nothing. «+» opens the picker (`#picker`); a drag of
// a cell onto another swaps them; a right click or Alt with the digit opens the detail card (`#detail`) with
// «Применить» and «Убрать с панели». The aim row stands in the region over the panel. Or, for an own character not on
// the scene, the button that brings it there. The panel only drives the aim controller; it never sends a cast itself.

import { html, nothing, render, type TemplateResult } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { cellKey } from '../../../shared/bar.ts';
import { describeRoll } from '../../../shared/fx/describe.ts';
import type { BarCell, Counter, Id } from '../../../shared/model.ts';
import { spentCounter } from '../../../shared/spend.ts';
import { formatFeet } from '../../../shared/units.ts';
import type { AbilityView, CharGm, CharSheet, CharView } from '../../../shared/view.ts';
import { icon } from '../../shell/icons.ts';
import { isPhone, isTouch, onPhone } from '../../shell/phone.ts';
import { toStage } from '../../stage-keys.ts';
import { magicWords, saveDc, statLabelsOf } from '../state/magic.ts';
import { cellInfo, pickerGroups, type CellInfo } from '../state/cells.ts';
import { cells, type Cell } from '../state/panel.ts';
import { castDamage, type RollMods } from '../state/rolls.ts';
import { hotbarState, type HotbarState } from '../state/select.ts';
import type { AimController, Table } from '../table.ts';
import { drawnIcon } from './ability-icon.ts';
import { whyNot } from './errors.ts';
import { longPress } from './long-press.ts';
import { safeColor } from './parts.ts';
import { mountView, type Tpl, type View } from './view.ts';
import { t } from '../../../shared/i18n.ts';

type AimState = NonNullable<ReturnType<AimController['state']>>;
type SlotsState = Extract<HotbarState, { kind: 'slots' }>;
type Sheet = CharSheet | CharGm;

/** The digit keys of the first ten cells, in the order of the keyboard row. */
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
const COARSE = '(pointer: coarse)';
/** The width of the detail card, as the mockup's `#detail`; of the picker, as its `#picker`. */
const CARD_WIDTH = 340;
const PICKER_WIDTH = 250;
/** A press that moves this far is a drag, not a click. */
const DRAG_PX = 6;

/** What a cell is and how its card opens: by the right button, under a finger by a long press. */
const lookTitle = (name: string): string => (isTouch() ? t`${name} · долгое касание: подробно` : t`${name} · правый клик: подробно`);

/** The GM's word for an ability that is not effectively approved; players hold no status and get none. */
export function abilityMark(a: AbilityView): string | null {
  if (a.view !== 'gm' || a.effective === 'approved') return null;
  return a.effective === 'draft' ? t('черновик') : t('изменено после проверки');
}

/** The target line of an ability card: the abilities' own description when they are loaded, else the range; `inline`: among other words. */
export function abilityTarget(table: Table, a: AbilityView, inline = false): string {
  const described = table.slots.describeTarget?.(a);
  if (described) return described;
  if (a.range === null) return '';
  return inline ? t`дальность: ${formatFeet(a.range)}` : t`Дальность: ${formatFeet(a.range)}`;
}

/** The dice and the saving throw of an ability card, with the numbers of the sheet of its caster `char`; '' for a card that names none. */
export function abilityRolls(table: Table, a: AbilityView, char: CharView | undefined): string {
  const own = char ? table.rolls.charOf(char.id) : null;
  let { roll } = a;
  if (roll && own) {
    roll = { ...roll, damage: castDamage(own, roll) };
    delete roll.plus;
  }
  return describeRoll(roll, statLabelsOf(table.store), magicWords(table.store).attackIn, saveDc(char));
}

/** What a cast takes off a counter the ability names, with what is left of it among `counters`; '' for one that names none (its price is in the words of its card). */
export function abilitySpend(a: AbilityView, counters: readonly Counter[]): string {
  const { choice } = a;
  if (!choice?.name) return '';
  const n = choice.min === choice.max ? String(choice.min) : choice.max === 'ce' ? `${choice.min}+` : `${choice.min}–${choice.max}`;
  const has = spentCounter(choice.counter, counters);
  return has ? t`«${has.name}»: тратит ${n}, есть ${has.cur}` : t`«${choice.name}»: тратит ${n}`;
}

/** After the confirm and until the server answers, the controller still reports the aim, busy and not ready. */
const sending = (st: AimState): boolean => st.busy && !st.ready;

/** «действие» after a number, in the case Russian asks for. */
function actionsWord(n: number): string {
  const ten = n % 10;
  const hundred = n % 100;
  if (ten === 1 && hundred !== 11) return 'действие'; // lang: as is
  if (ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14)) return 'действия'; // lang: as is
  return 'действий'; // lang: as is
}

const NO_MODS: RollMods = { shift: false, ctrl: false, alt: false };
const modsOf = (e: Event): RollMods => {
  const m = e as Partial<MouseEvent>;
  return { shift: m.shiftKey === true, ctrl: m.ctrlKey === true, alt: m.altKey === true };
};

/** One filled position as the panel draws it. */
interface Shown { at: number; cell: BarCell; info: CellInfo; digit: string | null }

export function mountHotbar(host: HTMLElement, table: Table): View {
  const { store, ctx } = table;
  const shell = ctx.ui.shell;
  const pop = shell.pop;
  const bar = table.bar;
  /** A phone casts nothing (ability-control.ts), so it shows no aim; its cells are hidden by table.css. */
  const noCasts = (): boolean => table.phoneCasts !== true && isPhone();
  const coarse = typeof matchMedia === 'function' ? matchMedia(COARSE) : null;
  // The aim row stands in the region over the panel, like a toast, so the panel keeps its size while aiming; the
  // host passes presses through and the row takes its own (table.css)
  const aimHost = document.createElement('div');
  aimHost.className = 'aim-host sh-pass';
  shell.hud.above.appendChild(aimHost);
  /** The enter request is out: a second click would only be answered with the same figurine. */
  let entering = false;
  let aim: AimController | null = null;
  let offAim: (() => void) | null = null;
  /** What the grid shows now: the popovers draw from it when they are drawn again. */
  let shown: { state: SlotsState; sheet: Sheet; grid: Cell[]; items: Map<number, Shown> } | null = null;
  /** The detail card: the position and what stood there when it opened, and the element it stands over. */
  let card: { at: number; key: string; anchor: Element } | null = null;
  /** The list of «+N», or the picker, open at its cell. */
  let list: Element | null = null;
  let picker: { at: number; anchor: Element } | null = null;
  /** A press on a cell that may become a drag. */
  let drag: { from: number; x: number; y: number; moved: boolean; el: Element } | null = null;
  /** The click that ends a drag uses nothing. */
  let swallow = false;

  /** The controller can be filled, or taken away, after the lane is up: it is followed at every render. */
  function followAim(): void {
    const next = table.slots.aim ?? null;
    if (next === aim) return;
    offAim?.();
    offAim = null;
    aim = next;
    if (aim) offAim = aim.onChange(() => view.refresh());
  }

  async function enter(charId: Id): Promise<void> {
    entering = true;
    view.refresh();
    await table.enterScene(charId);
    entering = false;
    view.refresh();
  }

  /** A technique: the aimed ability again cancels, another one starts. True when the press was the panel's. */
  function aimAt(token: Id, id: Id): boolean {
    const controller = table.slots.aim;
    if (!controller || store.phase() !== 'ready') return false;
    const st = controller.state();
    if (st?.ability === id) {
      if (!sending(st)) controller.cancel();
      return true;
    }
    if (!store.canAct(token)) {
      ctx.ui.flashHint(whyNot(store.settings()));
      return true;
    }
    controller.start(token, id);
    return true;
  }

  /** A press on a cell, its digit, a row of «+N» or «Применить»: what the kind of the cell does. */
  function use(token: Id, item: Shown, mods: RollMods): boolean {
    const { info } = item;
    if (info.missing) {
      table.toast(info.missing, 'hotbar-missing');
      return true;
    }
    if (info.cast) return aimAt(token, info.cast);
    if (info.feature) {
      // the owner's rule: a feature changes nothing; the player changes its counter himself
      table.toast(t`${info.name}: применено. Счётчик меняете вы`);
      return true;
    }
    if (info.roll) {
      void table.rolls.roll({ ...info.roll, token }, mods);
      return true;
    }
    return false;
  }

  /** Why a cell that aims is off now, or null when it may be used. Rolls and features never wait for a turn. */
  function castOff(token: Id): string | null {
    if (store.phase() !== 'ready') return t('Нет связи с сервером');
    if (!aim) return t('Прицеливание ещё загружается');
    return store.canAct(token) ? null : whyNot(store.settings());
  }
  function offOf(token: Id, info: CellInfo): string | null {
    if (info.missing) return info.missing;
    if (info.cast) return castOff(token);
    if (info.roll && store.phase() !== 'ready') return t('Нет связи с сервером');
    return null;
  }

  // ── the detail card ──

  /** The popover draws a template; an empty one stands for a card whose subject went (followPops closes it). */
  const EMPTY = html``;

  function chipsOf(info: CellInfo, char: CharView | undefined, token: Id): string[] {
    const a = info.view;
    if (!a) return info.chips;
    const target = abilityTarget(table, a);
    const range = a.range !== null ? formatFeet(a.range) : '';
    // the target line names the range when the abilities describe it («до …») and is the range line without them
    return [...info.chips, a.cost, abilityRolls(table, a, char), abilitySpend(a, char ? store.countersOf({ char: char.id, token }) : []), target, range && !target.includes(range) ? t`Дальность: ${range}` : ''].filter((c) => c !== '');
  }

  function detail(): TemplateResult {
    if (!card || !shown) return EMPTY;
    const item = shown.items.get(card.at);
    if (!item) return EMPTY;
    const { state } = shown;
    const { info } = item;
    const off = offOf(state.token, info);
    const mark = info.view ? abilityMark(info.view) : null;
    const chips = chipsOf(info, store.char(state.char), state.token);
    const at = card.at;
    return html`<div class="detail">
      <div class="detail-head">
        <b class="detail-name">${drawnIcon(info.icon, 22) ?? (info.name.startsWith(info.glyph.split('\n')[0]) ? nothing : info.glyph)} ${info.name}</b>
        <button class="sh-ib" type="button" aria-label=${t('Закрыть')} title=${t('Закрыть')} @click=${() => pop.close()}>${icon('x')}</button>
      </div>
      ${chips.length > 0 || mark ? html`<div class="detail-chips">
        ${chips.map((c) => html`<span class="sh-chip">${c}</span>`)}
        ${mark ? html`<span class="sh-chip detail-mark">${mark}</span>` : nothing}
      </div>` : nothing}
      ${info.desc ? html`<p class="detail-desc">${info.desc}</p>` : nothing}
      ${info.missing ? html`<p class="detail-desc muted">${info.missing}</p>` : nothing}
      <div class="detail-actions">
        ${info.missing ? nothing : html`<button class="sh-btn pri" type="button" ?disabled=${off !== null} title=${off ?? ''}
          @click=${(e: Event) => {
            pop.close();
            use(state.token, item, modsOf(e));
          }}>${info.damage ? t('Бросить попадание') : t('Применить')}</button>`}
        ${info.damage ? html`<button class="sh-btn" type="button" @click=${(e: Event) => {
          pop.close();
          if (info.damage) void table.rolls.roll({ ...info.damage, token: state.token }, modsOf(e));
        }}>${t('Бросить урон')}</button>` : nothing}
        ${bar.canEdit(state.char) ? html`<button class="sh-btn" type="button" @click=${() => {
          pop.close();
          bar.remove(state.char, at);
        }}>${t('Убрать с панели')}</button>` : nothing}
      </div>
    </div>`;
  }

  /** Viewing is not acting: the card opens for a cell that is greyed too. */
  function openCard(at: number, anchor: Element): boolean {
    const item = shown?.items.get(at);
    if (!item) return false;
    card = { at, key: cellKey(item.cell), anchor };
    list = null;
    picker = null;
    pop.open(anchor, detail, { width: CARD_WIDTH, label: item.info.name });
    return true;
  }

  // ── the list behind «+N» ──

  function moreList(): TemplateResult {
    if (!shown) return EMPTY;
    const { state, grid } = shown;
    const rest = grid.find((c): c is Extract<Cell, { kind: 'more' }> => c.kind === 'more');
    if (!rest) return EMPTY;
    return html`<div class="more-list">
      ${rest.items.map(({ at }) => {
        const item = shown!.items.get(at)!;
        const off = offOf(state.token, item.info);
        return html`<button class="sh-row more-row" type="button" aria-disabled=${off !== null ? 'true' : 'false'}
          title=${lookTitle(off ?? item.info.name)}
          @click=${(e: Event) => {
            if (off !== null && !item.info.cast && !item.info.missing) return;
            pop.close();
            use(state.token, item, modsOf(e));
          }}
          @contextmenu=${(e: Event) => {
            e.preventDefault();
            // the row goes with the list: the card stands over «+N»
            if (list) openCard(at, list);
          }}>
          <b class=${classMap({ 'more-glyph': true, t: item.info.long })}>${drawnIcon(item.info.icon, 26) ?? item.info.glyph}</b><span class="more-name">${item.info.name}</span>
          ${item.info.view?.cost ? html`<span class="more-cost">${item.info.view.cost}</span>` : nothing}${item.digit ? html`<small class="more-key">${item.digit}</small>` : nothing}
        </button>`;
      })}
    </div>`;
  }

  function toggleList(e: Event): void {
    const anchor = e.currentTarget as Element;
    if (pop.isOpen(anchor)) {
      pop.close();
      return;
    }
    card = null;
    picker = null;
    list = anchor;
    pop.open(anchor, moreList, { label: t('Ещё на панели') });
  }

  // ── the picker behind «+» ──

  function pickerView(): TemplateResult {
    if (!picker || !shown) return EMPTY;
    const { state, sheet } = shown;
    const at = picker.at;
    const groups = pickerGroups(sheet, bar.deps());
    return html`<div class="picker">
      <p class="sh-pop-hint">${t('Что положить в ячейку. Из листа то же делает кнопка ⊕ у строки и «на панель».')}</p>
      ${groups.length === 0 ? html`<p class="sh-pop-hint">${t('Всё уже на панели.')}</p>` : nothing}
      ${groups.map((g) => html`<h6>${g.title}</h6>
        ${g.rows.map((r) => html`<button class="sh-row pick-row" type="button" @click=${() => {
          pop.close();
          bar.add(state.char, r.cell, at);
        }}><b class=${classMap({ 'pick-glyph': true, t: r.long })}>${drawnIcon(r.icon, 26) ?? r.glyph}</b><span class="pick-name">${r.name}</span></button>`)}`)}
    </div>`;
  }

  function openPicker(at: number, e: Event): void {
    const anchor = e.currentTarget as Element;
    if (pop.isOpen(anchor)) {
      pop.close();
      return;
    }
    card = null;
    list = null;
    picker = { at, anchor };
    pop.open(anchor, pickerView, { width: PICKER_WIDTH, label: t('Что положить в ячейку') });
  }

  // ── a drag of a cell onto another ──

  const cellAt = (t: EventTarget | null): Element | null => {
    const el = t as Element | null;
    const cell = el && typeof el.closest === 'function' ? el.closest('.sl[data-i]') : null;
    return cell && host.contains(cell) ? cell : null;
  };
  /**
   * The cell under the pointer. A touch pointer is captured by the element it went down on, so its moves and its release
   * all target the first cell: the cell is found by position, as the page lays it out.
   */
  const cellUnder = (e: PointerEvent): Element | null =>
    typeof document.elementFromPoint === 'function' ? cellAt(document.elementFromPoint(e.clientX, e.clientY)) : cellAt(e.target);

  /** A release or a cancel anywhere on the page: one off the panel ends the drag there, moving nothing. */
  function offPanel(): void {
    dragEnd();
  }

  function dragEnd(): void {
    document.removeEventListener('pointerup', offPanel);
    document.removeEventListener('pointercancel', offPanel);
    if (!drag) return;
    drag.el.classList.remove('dragging');
    for (const el of host.querySelectorAll('.sl.over')) el.classList.remove('over');
    drag = null;
  }

  function onDown(e: PointerEvent): void {
    if (e.button !== 0 || !shown || !bar.canEdit(shown.state.char)) return;
    const el = cellAt(e.target);
    const at = el ? Number(el.getAttribute('data-i')) : NaN;
    if (!el || !shown.items.has(at)) return;
    dragEnd();
    drag = { from: at, x: e.clientX, y: e.clientY, moved: false, el };
    // the grid hears a release over it first (it bubbles from there); this one ends a drag let go elsewhere
    document.addEventListener('pointerup', offPanel);
    document.addEventListener('pointercancel', offPanel);
  }

  function onMove(e: PointerEvent): void {
    if (!drag) return;
    if (e.buttons === 0) {
      dragEnd();
      return;
    }
    if (!drag.moved && Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < DRAG_PX) return;
    drag.moved = true;
    drag.el.classList.add('dragging');
    const over = cellUnder(e);
    for (const el of host.querySelectorAll('.sl.over')) if (el !== over) el.classList.remove('over');
    if (over && over !== drag.el) over.classList.add('over');
  }

  function onUp(e: PointerEvent): void {
    if (!drag) return;
    const { from, moved } = drag;
    const over = cellUnder(e);
    dragEnd();
    if (!moved || !shown) return;
    // the click that follows the release uses nothing
    swallow = true;
    setTimeout(() => (swallow = false), 0);
    const to = over ? Number(over.getAttribute('data-i')) : NaN;
    if (Number.isInteger(to) && to !== from) bar.swap(shown.state.char, from, to);
  }

  // ── the cells ──

  function filledCell(item: Shown, st: AimState | null, token: Id): Tpl {
    const { info, at, digit } = item;
    const key = digit ? html`<small class="sl-key">${digit}</small>` : nothing;
    const off = offOf(token, info);
    const aimed = info.cast !== null && st?.ability === info.cast;
    const mark = info.view ? abilityMark(info.view) : null;
    const name = digit ? t`${info.name} — клавиша ${digit}` : info.name;
    // `data-through` (engine/ui.ts): the press that closes the card of the first visit may land on an attack or an ability.
    // A greyed cell is aria-disabled, not disabled: a disabled button gets no right click in every browser, and the
    // card is a look, not an act. A press on it is refused by use() as a digit is: the hint, or nothing offline.
    return html`<button class=${classMap({
      sl: true, off: off !== null, aimed, busy: aimed && st !== null && sending(st), draft: mark !== null, missing: info.missing !== null,
    })}
      type="button" data-i=${at} data-through aria-pressed=${String(aimed)} aria-disabled=${off !== null ? 'true' : 'false'}
      title=${lookTitle(off ?? info.name)} aria-label=${name}
      @click=${(e: Event) => {
        if (swallow) return;
        // a greyed cell that aims or names nothing usable answers with the reason; one that rolls waits for the link
        if (off !== null && !info.cast && !info.missing) return;
        use(token, item, modsOf(e));
        // Enter on the cell
        if ((e as MouseEvent).detail === 0) focusChoice();
      }}
      @contextmenu=${(e: Event) => {
        e.preventDefault();
        // a finger held for the card carries no cell away
        dragEnd();
        openCard(at, e.currentTarget as Element);
      }}>
      ${drawnIcon(info.icon, 40, 'sl-icon') ?? html`<b class=${classMap({ 'sl-glyph': true, t: info.long })}>${info.glyph}</b>`}${mark ? html`<i class="sl-dot" title=${mark}></i>` : nothing}${key}
    </button>`;
  }

  function moreCell(items: ReadonlyArray<{ at: number }>, st: AimState | null): Tpl {
    const aimed = st !== null && items.some(({ at }) => shown?.items.get(at)?.info.cast === st.ability);
    return html`<button class=${classMap({ sl: true, more: true, aimed })} type="button"
      title=${t`Ещё ${items.length} ${actionsWord(items.length)}`} aria-haspopup="dialog" @click=${toggleList}>
      <b class="sl-more">+${items.length}</b>
    </button>`;
  }

  /** Dashed with «+»; a click opens the picker for this position. Without the right to change the panel, a picture. */
  function emptyCell(at: number, editable: boolean): Tpl {
    if (!editable) return html`<span class="sl e" aria-hidden="true" data-i=${at}><span class="sl-plus">+</span></span>`;
    return html`<button class="sl e" type="button" data-i=${at} title=${t('Пустая ячейка: клик, чтобы положить')} aria-haspopup="dialog"
      @click=${(e: Event) => openPicker(at, e)}><span class="sl-plus" aria-hidden="true">+</span></button>`;
  }

  function aimStrip(controller: AimController, st: AimState): Tpl {
    const a = store.ability(st.ability);
    const rolls = a ? abilityRolls(table, a, store.charOf(st.token)) : '';
    return html`<div class=${rolls ? 'sh-glass aim-strip told' : 'sh-glass aim-strip'} role="status">
      ${a ? html`${drawnIcon(a.icon, 26) ?? html`<span class="aim-glyph" style=${`--slot:${safeColor(a.icon.color)}`} aria-hidden="true">${a.icon.glyph}</span>`}
        <b class="aim-name">${a.name}</b>` : nothing}
      ${rolls ? html`<span class="aim-rolls">${rolls}</span>` : nothing}<span class="aim-hint">${st.hint}</span>
      ${st.choose ? st.choose.options.map((n) => html`<button class="sh-btn pri aim-pick" type="button" @click=${() => st.choose?.pick(n)}>${n}</button>`) : nothing}
      ${!st.choose && (st.touch || coarse?.matches)
        ? html`<button class="sh-btn pri" type="button" ?disabled=${!st.ready || st.busy} @click=${() => controller.confirm()}>${t('Применить')}</button>`
        : nothing}
      <button class="sh-btn" type="button" ?disabled=${sending(st)} @click=${() => controller.cancel()}>${t('Отмена')}</button>
    </div>`;
  }

  /** The grid and what each of its filled positions shows, for the character of `state`. */
  function layout(state: SlotsState): { sheet: Sheet; grid: Cell[]; items: Map<number, Shown> } | null {
    const sheet = store.char(state.char);
    if (!sheet || sheet.view === 'card') return null;
    const grid = cells(state.cells, shell.grid.shownCols(), shell.grid.rows());
    const deps = bar.deps();
    const items = new Map<number, Shown>();
    const put = (at: number, cell: BarCell, digit: string | null) => items.set(at, { at, cell, digit, info: cellInfo(sheet, cell, deps) });
    for (const c of grid) {
      if (c.kind === 'cell') put(c.at, c.cell, c.digit);
      else if (c.kind === 'more') for (const it of c.items) put(it.at, it.cell, KEYS[it.at] ?? null);
    }
    return { sheet, grid, items };
  }

  function slotsLane(state: SlotsState): Tpl {
    const laid = layout(state);
    if (!laid) return nothing;
    shown = { state, ...laid };
    const st = aim?.state() ?? null;
    const editable = bar.canEdit(state.char);
    // the grid's columns are the panel's --cols (shell.ts); the shell finds the grid by its class sh-cells and measures a cell off it
    return html`<div class="hot sh-cells" role="toolbar" aria-label=${t('Ячейки')}
      @pointerdown=${onDown} @pointermove=${onMove} @pointerup=${onUp} @pointercancel=${dragEnd}>
      ${laid.grid.map((c) => {
        if (c.kind === 'cell') return filledCell(laid.items.get(c.at)!, st, state.token);
        if (c.kind === 'more') return moreCell(c.items, st);
        return emptyCell(c.at, editable);
      })}
    </div>`;
  }

  function enterLane(state: Extract<HotbarState, { kind: 'enter' }>): Tpl {
    if (table.role !== 'player') return nothing;
    if (state.why === 'act') return html`<div class="hotbar enter"><span class="muted">${whyNot(store.settings())}</span></div>`;
    const offline = state.why === 'offline';
    const name = store.char(state.char)?.name ?? '';
    return html`<div class="hotbar enter">
      <button class="sh-btn pri" type="button" title=${offline ? t('Нет связи с сервером') : t`Поставить фигурку «${name}» у входа на сцену`}
        ?disabled=${offline || entering} @click=${() => void enter(state.char)}>${t('Выйти на сцену')}</button>
    </div>`;
  }

  function lane(state: HotbarState): Tpl {
    shown = null;
    if (state.kind === 'slots') return slotsLane(state);
    if (state.kind === 'enter') return enterLane(state);
    return nothing;
  }

  /** The popovers of the panel follow what it shows: one whose subject has gone closes, the others draw again. */
  function followPops(): void {
    if (card && !pop.isOpen(card.anchor)) card = null;
    if (list && !pop.isOpen(list)) list = null;
    if (picker && !pop.isOpen(picker.anchor)) picker = null;
    if (card) {
      const item = shown?.items.get(card.at);
      if (!item || cellKey(item.cell) !== card.key) {
        card = null;
        pop.close();
      }
    }
    if (list && !shown?.grid.some((c) => c.kind === 'more')) {
      list = null;
      pop.close();
    }
    if (picker && (!shown || shown.items.has(picker.at))) {
      picker = null;
      pop.close();
    }
    // on a phone the cell a popover stands over is gone
    if ((card || list || picker) && isPhone()) {
      card = list = picker = null;
      pop.close();
    }
    if (card || list || picker) queueMicrotask(() => pop.refresh());
  }

  function draw(): Tpl {
    followAim();
    const state = hotbarState(store);
    const out = lane(state);
    followPops();
    const st = aim?.state() ?? null;
    render(state.kind === 'slots' && aim && st && !noCasts() ? aimStrip(aim, st) : nothing, aimHost);
    return out;
  }
  const view = mountView(host, store, ['chars', 'abilities', 'selection', 'tokens', 'settings', 'turn', 'phase', 'campaign'], draw);
  // the panel's rows or the cells it shows in a row changed (a drag on its edges, the stage, the dock): draw the grid again
  const gridKey = (): string => `${shell.grid.shownCols()}x${shell.grid.rows()}`;
  let drawnFor = gridKey();
  let dead = false;
  shell.onChange(() => {
    if (dead || gridKey() === drawnFor) return;
    drawnFor = gridKey();
    view.refresh();
  });

  /** An ability that asks first how much to spend, started by a key: the first answer is under Enter, Tab goes to the rest. */
  function focusChoice(): void {
    if (!aim?.state()?.choose) return;
    render(draw(), host);
    aimHost.querySelector<HTMLElement>('.aim-pick')?.focus();
  }

  /** The filled cell a digit stands on; a cell behind «+N» keeps its digit. */
  function cellOfKey(key: string): { state: SlotsState; item: Shown } | null {
    const state = hotbarState(store);
    if (state.kind !== 'slots') return null;
    const item = [...(layout(state)?.items.values() ?? [])].find((x) => x.digit === key);
    return item ? { state, item } : null;
  }

  const offKeys = KEYS.flatMap((key) => [
    ctx.input.bindKey(`Digit${key}`, (k) => {
      const at = cellOfKey(key);
      if (!at) return false;
      // a held key repeats: one press is one start, cancel or roll, and a self-target ability would cast again on each repeat
      if (k.repeat) return true;
      const used = use(at.state.token, at.item, { ...NO_MODS, shift: k.shift });
      if (aim?.state()) toStage();
      focusChoice();
      return used;
    }, 0),
    // Alt with the digit reads the card and uses nothing (input.ts delivers the press as «Alt+Digit…»)
    ctx.input.bindKey(`Alt+Digit${key}`, (k) => {
      const at = cellOfKey(key);
      if (!at) return false;
      if (k.repeat) return true;
      // the grid on the page may be a frame behind the store: drawn now, the cell is there to anchor the card
      render(draw(), host);
      const anchor = host.querySelector(`.sl[data-i="${at.item.at}"]`) ?? host.querySelector('.sl.more');
      return anchor ? openCard(at.item.at, anchor) : false;
    }, 0),
  ]);
  // the question before an aim is no input mode yet: Escape takes it back all the same, before it closes a panel
  offKeys.push(ctx.input.bindKey('Escape', () => {
    if (!aim?.state()?.choose) return false;
    aim.cancel();
    return true;
  }, 25));
  // an aim whose caster left the scene, outlived the link, or may no longer act has nothing left to cast with
  const offWatch = store.on(['tokens', 'phase', 'settings', 'turn'], () => {
    const controller = table.slots.aim;
    const st = controller?.state();
    if (!controller || !st || sending(st)) return;
    if (store.phase() !== 'ready' || !store.token(st.token) || !store.canAct(st.token)) controller.cancel();
  });
  const offMode = ctx.input.onMode(() => view.refresh());
  const offPhone = onPhone(() => view.refresh());
  // the rows of «+N» stand in the popover, off the panel
  const offHold = longPress(document.body, (t) => cellAt(t) ?? ((t as Element | null)?.closest?.('.more-row') ?? null));

  return {
    host,
    refresh: view.refresh,
    dispose() {
      for (const off of offKeys) off();
      offWatch();
      offMode();
      offPhone();
      offHold();
      offAim?.();
      offAim = null;
      aim = null;
      if (card || list || picker) pop.close();
      dragEnd();
      view.dispose();
      render(nothing, aimHost);
      aimHost.remove();
      dead = true;
    },
  };
}
