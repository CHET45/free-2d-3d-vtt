// The GM's «Фигурки» section: a quick NPC on top (name, HP, colour, count, then one click on the scene), the ready
// opponents under it (kit.ts), every
// figurine of the scene below, grouped, with HP, visibility, the camera, the sheet and removal at hand, and under them
// «Поставить из персонажей», the characters' list that was the section «Персонажи» (library-tab.ts). A long section has one
// search on its very top: while something is typed there, only the found figurines and characters are shown.

import { html, nothing } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { defaultLook } from '../../../shared/figure.ts';
import { sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id } from '../../../shared/model.ts';
import type { CharGm, CharView, Hp, TokenView } from '../../../shared/view.ts';
import { setHp } from '../../table/state/edits.ts';
import { parseNumber, parseText } from '../../table/state/parse.ts';
import type { TableStore, Target } from '../../table/state/store.ts';
import type { Table } from '../../table/table.ts';
import { finds, SEARCH_FROM } from '../../table/state/find.ts';
import { errorText } from '../../table/ui/errors.ts';
import { field } from '../../table/ui/field.ts';
import { avatar, typedStep } from '../../table/ui/parts.ts';
import { mountView } from '../../table/ui/view.ts';
import type { Tpl, View } from '../../table/ui/view.ts';
import type { GmTab } from '../console.ts';
import { clearFallen, fallenLabel, fallenOf, fallenTitle } from './fallen.ts';
import { kitBlock } from './kit.ts';
import { mountLibraryTab } from './library-tab.ts';
import type { CharRow, FigureFind } from './library-tab.ts';
import { groupTitle, hiddenBox, onPlaceHidden, placeHidden, placeTokens } from './place.ts';
import type { PlaceRequest } from './place.ts';
import { touchPage } from '../touch-page.ts';
import { t } from '../../../shared/i18n.ts';

/** Base colours a quick NPC can take, lower case as the server stores them. */
export const NPC_COLORS: readonly string[] = ['#c8644a', '#d64545', '#e0a030', '#5aa34a', '#2fa5a0', '#3d7dd6', '#8a5cd6', '#8a8378'];
const COLOR_NAMES = [t('Терракотовый'), t('Красный'), t('Янтарный'), t('Зелёный'), t('Бирюзовый'), t('Синий'), t('Фиолетовый'), t('Серый')];
const QUICK_MAX = 12;
export const DEFAULT_HP = '10';
const CONFIRM_MS = 3_000;
const collator = new Intl.Collator('ru', { numeric: true });

export interface QuickNpc { name: string; hp: number; count: number; color: string; hidden(): boolean }
export interface TokenRow { token: TokenView; char: CharView | undefined; name: string; hp: Hp | null }

/** The form's texts as a quick NPC, or the first field that cannot be read. */
export function parseQuick(raw: { name: string; hp: string; count: string }): { name: string; hp: number; count: number } | { bad: 'name' | 'hp' | 'count' } {
  const name = parseText(raw.name, { max: LIMITS.charName, required: true });
  if (name === undefined) return { bad: 'name' };
  const hp = parseNumber(raw.hp, Number(DEFAULT_HP), { min: 1, max: LIMITS.hpMax[1] });
  if (hp === undefined) return { bad: 'hp' };
  const count = parseNumber(raw.count, 1, { min: 1, max: QUICK_MAX });
  if (count === undefined) return { bad: 'count' };
  return { name, hp, count };
}

/** The leading signs parseNumber reads as a change rather than a value. */
const SIGNED = /^\s*[+\-\u{2212}\u{2013}]/u;

/**
 * HP typed into a row, read as the card's quick HP reads it: "-7" and "+5" change the value and stop at zero and
 * at the maximum, a plain number sets it anywhere the sheet allows, and a value already outside stays put.
 */
export function readRowHp(text: string, current: number, max: number): number | undefined {
  const next = parseNumber(text, current, { min: LIMITS.hp[0], max: LIMITS.hp[1], relative: true });
  if (next === undefined || !SIGNED.test(text)) return next;
  if (next > current) return Math.min(next, Math.max(max, current));
  if (next < current) return Math.max(next, Math.min(0, current));
  return next;
}

/** Index of the colour offered after `used`. */
export function nextColor(used: number): number {
  return (used + 1) % NPC_COLORS.length;
}

/**
 * A template made by an earlier quick NPC: same name, same maximum HP and same colour. A looser match would give
 * the new figurines another NPC's hit points.
 */
export function findTemplate(chars: readonly CharView[], name: string, hpMax: number, color: string): CharGm | undefined {
  return chars.find((c): c is CharGm =>
    c.view === 'gm' && c.kind === 'npc' && !c.unique && sameName(c.name, name) && c.vitals.hpMax === hpMax && c.look.color === color);
}

/**
 * What the place mode gets for a quick NPC. The character is made only when the GM clicks the floor, so Escape
 * leaves nothing behind; its look travels with the create, so its colour is there before its figurines are.
 */
export function quickRequest(table: Pick<Table, 'store' | 'toast'>, q: QuickNpc, placed: () => void): PlaceRequest {
  const { store } = table;
  const look = findTemplate(store.chars(), q.name, q.hp, q.color)?.look ?? defaultLook('npc', undefined, q.color);
  return {
    title: groupTitle(q.name, q.count),
    color: q.color,
    look,
    count: q.count,
    hidden: q.hidden,
    async commit(points) {
      const hidden = q.hidden();
      let char = findTemplate(store.chars(), q.name, q.hp, q.color)?.id;
      if (char === undefined) {
        const made = await store.createChar({
          kind: 'npc', name: q.name, init: { vitals: { hp: q.hp, hpMax: q.hp }, look: defaultLook('npc', undefined, q.color) },
        });
        if (!made.ok) {
          table.toast(t`Не получилось: ${errorText(made)}`);
          return;
        }
        char = made.id;
      }
      const res = await store.addTokens({ char, at: points, hidden });
      if (!res.ok) {
        table.toast(t`Не получилось: ${errorText(res)}`);
        return;
      }
      placed();
    },
  };
}

/** Every figurine of the scene, players' characters apart, each group by name with numbers in order. */
export function tokenGroups(store: Pick<TableStore, 'tokens' | 'charOf' | 'nameOf' | 'hpOf'>): { players: TokenRow[]; others: TokenRow[]; hidden: number } {
  const rows: TokenRow[] = store.tokens().map((token) => ({
    token,
    char: store.charOf(token.id),
    name: store.nameOf(token.id),
    hp: store.hpOf({ char: token.char, token: token.id }),
  }));
  rows.sort((a, b) => collator.compare(a.name, b.name) || (a.token.id < b.token.id ? -1 : a.token.id > b.token.id ? 1 : 0));
  return {
    players: rows.filter((r) => r.char?.kind === 'pc'),
    others: rows.filter((r) => r.char?.kind !== 'pc'),
    hidden: rows.filter((r) => r.token.hidden).length,
  };
}

/** The quick NPC's fields by name; the inputs keep their own text, so nothing a render does can overwrite it. */
type QuickField = 'npc-name' | 'npc-hp' | 'npc-count';
const fieldOf = (f: HTMLFormElement, name: QuickField): HTMLInputElement | null => f.elements.namedItem(name) as HTMLInputElement | null;
const read = (f: HTMLFormElement, name: QuickField): string => fieldOf(f, name)?.value ?? '';
const BAD_FIELD: Record<'name' | 'hp' | 'count', QuickField> = { name: 'npc-name', hp: 'npc-hp', count: 'npc-count' };

export function mountTokensTab(tab: GmTab, table: Table, find: Pick<FigureFind, 'text'> = { text: () => '' }): View {
  const { store } = table;
  let visible = false;
  /** Index into NPC_COLORS of the colour picked for the next quick NPC. */
  let color = 0;
  let bad: 'name' | 'hp' | 'count' | null = null;
  /** The row whose «×» asks once more. */
  let confirming: Id | null = null;
  let confirmTimer = 0;

  const submit = (f: HTMLFormElement): void => {
    if (store.phase() !== 'ready') return;
    const typed = read(f, 'npc-name');
    const q = parseQuick({ name: typed, hp: read(f, 'npc-hp'), count: read(f, 'npc-count') });
    if ('bad' in q) {
      bad = q.bad;
      view.refresh();
      fieldOf(f, BAD_FIELD[q.bad])?.focus();
      return;
    }
    bad = null;
    view.refresh();
    const used = color;
    let fresh = true;
    placeTokens(table, quickRequest(table, { ...q, color: NPC_COLORS[used], hidden: placeHidden }, () => {
      // the first group that stands frees the form for the next NPC, unless the GM has begun typing it already
      if (!fresh || !f.isConnected || read(f, 'npc-name') !== typed) return;
      fresh = false;
      // back to the defaults the inputs were written with; «Скрытно» keeps the remembered state
      f.reset();
      color = nextColor(used);
      view.refresh();
    }));
  };

  const step = (e: Event, by: number): void => {
    const f = (e.currentTarget as HTMLElement).closest('form');
    const input = f ? fieldOf(f, 'npc-count') : null;
    if (!input) return;
    const now = parseNumber(input.value, 1, { min: 1, max: QUICK_MAX }) ?? 1;
    input.value = String(Math.min(QUICK_MAX, Math.max(1, now + by)));
  };

  // Enter in any field places, the box «Скрытно» included, which a browser would not submit by itself
  const onFormKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    submit(e.currentTarget as HTMLFormElement);
  };

  const remove = (id: Id): void => {
    window.clearTimeout(confirmTimer);
    if (confirming !== id) {
      confirming = id;
      confirmTimer = window.setTimeout(() => {
        confirming = null;
        view.refresh();
      }, CONFIRM_MS);
      view.refresh();
      return;
    }
    confirming = null;
    view.refresh();
    void store.removeTokens([id]).then((res) => {
      if (!res.ok) table.toast(t`Не получилось: ${errorText(res)}`);
    });
  };

  const showAll = (): void => {
    store.asStep(() => {
      for (const t of store.tokens()) if (t.hidden) store.patchToken(t.id, { hidden: false });
    });
  };

  /**
   * The row buttons stay out of the Tab order, so that Tab goes from one HP field to the next («−7 Tab −2»);
   * the arrow keys walk from a row's HP field along its buttons and back.
   */
  const rowKeys = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const at = e.target as HTMLElement;
    const row = at.closest('.gm-trow');
    if (!row) return;
    const hp = row.querySelector<HTMLElement>('.gm-trow-hp input');
    // the name is a pointer's way to the sheet; the arrows keep to the row's tools
    const buttons = [...row.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.disabled && !b.classList.contains('gm-trow-open'));
    const stops: HTMLElement[] = hp ? [hp, ...buttons] : buttons;
    const i = stops.indexOf(at);
    if (i < 0) return;
    if (at instanceof HTMLInputElement) {
      // inside the HP text the arrows move the caret; only past its end do they leave it
      const end = at.value.length;
      if (e.key === 'ArrowLeft' || at.selectionStart !== end || at.selectionEnd !== end) return;
    }
    const next = stops[i + (e.key === 'ArrowRight' ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };

  /** Arrow keys move the choice of colour, as in any radio group; the chosen swatch is the group's one Tab stop. */
  const swatchKeys = (e: KeyboardEvent): void => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    color = (color + by + NPC_COLORS.length) % NPC_COLORS.length;
    view.refresh();
    (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.gm-swatch')[color]?.focus();
  };

  /** A click on the row itself selects the figurine; its controls do their own thing. */
  const pick = (e: Event, id: Id): void => {
    if ((e.target as Element).closest('button, input, label')) return;
    store.select(id);
  };

  const quick = (off: boolean): Tpl => html`<form class="gm-quick" @submit=${(e: Event) => {
      e.preventDefault();
      submit(e.currentTarget as HTMLFormElement);
    }} @keydown=${onFormKey}>
    <div class="gm-block-title">${t('Быстрый NPC')}</div>
    <div class="gm-quick-row">
      <label class="gm-field gm-quick-name"><span>${t('Имя')}</span>
        <input class="inp" name="npc-name" type="text" autocomplete="off" maxlength=${LIMITS.charName}
          aria-invalid=${bad === 'name' ? 'true' : 'false'} ?disabled=${off}></label>
      <label class="gm-field gm-quick-hp"><span>${t('Хиты')}</span>
        <input class="inp num" name="npc-hp" type="text" inputmode="numeric" value=${DEFAULT_HP}
          aria-invalid=${bad === 'hp' ? 'true' : 'false'} ?disabled=${off}></label>
    </div>
    <div class="gm-swatches" role="radiogroup" aria-label=${t('Цвет подставки')} @keydown=${swatchKeys}>${NPC_COLORS.map((c, i) => html`<button type="button"
        class="gm-swatch" tabindex=${i === color ? '0' : '-1'} role="radio" aria-checked=${i === color ? 'true' : 'false'} aria-label=${COLOR_NAMES[i]}
        title=${COLOR_NAMES[i]} style=${`--swatch: ${c}`} ?disabled=${off} @click=${() => {
          color = i;
          view.refresh();
        }}></button>`)}</div>
    <div class="gm-quick-row">
      <span class="stepper gm-count">
        <button type="button" class="icon-btn small" tabindex="-1" aria-label=${t('Убавить')} ?disabled=${off} @click=${(e: Event) => step(e, -1)}>−</button>
        <input class="inp num" name="npc-count" type="text" inputmode="numeric" value="1" aria-label=${t('Сколько фигурок')}
          aria-invalid=${bad === 'count' ? 'true' : 'false'} ?disabled=${off}>
        <button type="button" class="icon-btn small" tabindex="-1" aria-label=${t('Прибавить')} ?disabled=${off} @click=${(e: Event) => step(e, 1)}>+</button>
      </span>
      ${hiddenBox(off)}
      <button class="btn primary gm-quick-go" type="submit" ?disabled=${off}>${t('Поставить')}</button>
    </div>
    <p class="gm-note">${touchPage() ? t('«Поставить», а потом коснитесь места на сцене.') : t('Enter — и щёлкните по сцене, куда ставить.')}</p>
  </form>`;

  /** HP of the figurine, or of its character when they share one sheet. Tab goes on to the next row's field. */
  const hpField = (target: Target, hp: Hp): Tpl => html`<span class="gm-trow-hp" title=${t('Введите число, −7 или +5 и нажмите Enter')}>
    <input class="inp num" type="text" inputmode="numeric" aria-label=${t('Хиты')} ${field({
      value: hp.hp,
      // the maximum of this moment, not of the render: another screen may have changed it since
      parse: (text, current) => readRowHp(text, current, store.hpOf(target)?.hpMax ?? hp.hpMax),
      commit: (v, _shown, text) => store.patchVitals(target, setHp(v, typedStep(text, hp.hp))),
      reset: true,
    })}><span class="gm-trow-max">/ ${hp.hpMax}</span></span>`;

  const row = (r: TokenRow, off: boolean, selected: Id | null): Tpl => {
    const tok = r.token;
    const target: Target = { char: tok.char, token: tok.id };
    const ask = confirming === tok.id;
    return html`<li class=${classMap({ 'gm-trow': true, sel: tok.id === selected, hid: tok.hidden })} data-token=${tok.id}
        @click=${(e: Event) => pick(e, tok.id)} @keydown=${rowKeys}>
      ${r.char ? avatar(r.char, 24, table.assetUrl) : html`<span class="gm-trow-dot"></span>`}
      <span class="gm-trow-name"><button class="btn link gm-trow-open" type="button" tabindex="-1" title=${t('Открыть лист и навести камеру')}
        @click=${() => {
          // the name opens the sheet (spec «Экран ведущего») and flies to the figurine (spec, camera)
          store.select(tok.id);
          table.focusToken(tok.id);
          table.openSheet(target);
        }}>${r.name || '—'}</button>${tok.hidden ? html` <span class="gm-trow-hid">${t('скрыта')}</span>` : nothing}</span>
      ${r.hp ? hpField(target, r.hp) : nothing}
      <button class=${classMap({ 'icon-btn': true, small: true, 'gm-eye': true, off: tok.hidden })} type="button" tabindex=${r.hp ? '-1' : '0'}
        title=${tok.hidden ? t('Показать игрокам') : t('Скрыть от игроков')} aria-label=${tok.hidden ? t('Показать игрокам') : t('Скрыть от игроков')}
        ?disabled=${off} @click=${() => store.patchToken(tok.id, { hidden: !tok.hidden })}>👁</button>
      <button class="icon-btn small" type="button" tabindex="-1" title=${t('Навести камеру')} aria-label=${t('Навести камеру')}
        @click=${() => table.focusToken(tok.id)}>⌖</button>
      <button class="icon-btn small" type="button" tabindex="-1" title=${t('Открыть лист')} aria-label=${t('Открыть лист')}
        @click=${() => table.openSheet(target)}>✎</button>
      <button class=${classMap({ 'icon-btn': true, small: true, 'gm-ask': ask })} type="button" tabindex="-1" title=${t('Убрать со сцены')}
        aria-label=${ask ? t('Убрать?') : t('Убрать со сцены')} ?disabled=${off} @click=${() => remove(tok.id)}>${ask ? t('Убрать?') : '×'}</button>
    </li>`;
  };

  const group = (title: string, rows: TokenRow[], off: boolean, selected: Id | null, extra: Tpl = nothing): Tpl => rows.length === 0
    ? nothing
    : html`<section class="gm-group"><div class="gm-group-head"><h3 class="gm-group-title">${title}</h3>${extra}</div>
        <ul class="gm-tlist">${repeat(rows, (r) => r.token.id, (r) => row(r, off, selected))}</ul></section>`;

  const template = (): Tpl => {
    const off = store.phase() !== 'ready';
    const g = tokenGroups(store);
    const query = find.text();
    const found = (rows: TokenRow[]) => rows.filter((r) => finds(query, [r.name, r.char?.name, r.char?.subtitle, r.char?.owner]));
    const selected = store.selection();
    const fallen = fallenOf(table, g.others.map((r) => r.token.id));
    const empty = g.players.length + g.others.length === 0;
    // the counts in the headings are of the scene; what is done to all of them waits for the whole list
    return html`${quick(off)}${kit(off)}
      ${query.trim() !== '' ? group(t('На сцене'), [...found(g.players), ...found(g.others)], off, selected) : empty
        ? html`<p class="gm-empty">${t('На сцене пока нет фигурок. Создайте быстрого NPC, возьмите готового противника, поставьте кого-то из персонажей ниже или подождите игроков.')}</p>`
        : html`${group(t`Игроки · ${g.players.length}`, g.players, off, selected)}
          ${group(t`Остальные · ${g.others.length}`, g.others, off, selected, fallen.length === 0 ? nothing : html`<button class="btn gm-fallen" type="button" ?disabled=${off} title=${fallenTitle()}
            @click=${() => void clearFallen(table, fallen)}>${fallenLabel(fallen.length)}</button>`)}
          ${g.hidden ? html`<button class="btn gm-show-all" type="button" ?disabled=${off} @click=${showAll}>${t('Показать всех скрытых')}</button>` : nothing}`}`;
  };

  const kit = kitBlock(table, placeHidden, hiddenBox, () => view.refresh());
  const view = mountView(tab.body, store, ['tokens', 'chars', 'settings', 'selection', 'phase'], template, () => visible);

  const badge = (): void => {
    const n = store.tokens().length;
    tab.setBadge(n ? String(n) : '');
  };
  // The newly selected row comes into view after the frame that marks it
  const reveal = (): void => {
    if (!visible) return;
    requestAnimationFrame(() => {
      const id = store.selection();
      if (id !== null) tab.body.querySelector(`[data-token="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  };
  const offs = [store.on(['tokens', 'phase'], badge), store.on('selection', reveal), onPlaceHidden(() => view.refresh())];
  tab.onShow(() => {
    visible = true;
    view.refresh();
  });
  tab.onHide(() => {
    visible = false;
  });
  badge();

  return {
    host: tab.body,
    refresh: view.refresh,
    dispose() {
      for (const off of offs) off();
      window.clearTimeout(confirmTimer);
      view.dispose();
    },
  };
}

/** A part of a section: its own host at the end of the section's body, told when the section is shown and hidden. */
function part(tab: GmTab, cls: string, badge: boolean): GmTab {
  const body = document.createElement('div');
  body.className = `gm-part ${cls}`;
  tab.body.appendChild(body);
  return {
    id: tab.id,
    body,
    setBadge: badge ? (text, tone) => tab.setBadge(text, tone) : () => {},
    onShow: (fn) => tab.onShow(fn),
    onHide: (fn) => tab.onHide(fn),
  };
}

/**
 * The whole section «Фигурки»: the figurines (with the section's badge), then the characters to place from. `row`: one
 * more in the «⋯» of a character.
 */
export function mountFigurines(tab: GmTab, table: Table, row?: CharRow): View {
  const { store } = table;
  let text = '';
  const find: FigureFind = {
    text: () => text,
    set(typed) {
      text = typed;
      tab.body.classList.toggle('gm-finding', typed.trim() !== '');
      top.refresh();
      figurines.refresh();
      chars.refresh();
    },
  };
  const seek = part(tab, 'gm-seek', false);
  let shown = false;
  const top = mountView(seek.body, store, ['chars', 'tokens'], () => (text !== '' || store.chars().length + store.tokens().length >= SEARCH_FROM
    ? html`<input class="inp" type="search" autocomplete="off" placeholder=${t('Найти: имя, подпись, игрок')} aria-label=${t('Найти фигурку или персонажа')} .value=${text}
        @input=${(e: Event) => find.set((e.currentTarget as HTMLInputElement).value)}>` : nothing), () => shown);
  seek.onShow(() => {
    shown = true;
    top.refresh();
  });
  seek.onHide(() => {
    shown = false;
  });
  const heroes = part(tab, 'gm-heroes-top', false).body;
  const figurines = mountTokensTab(part(tab, 'gm-figs', true), table, find);
  const chars = mountLibraryTab(part(tab, 'gm-from-chars', false), table, find, heroes, row);
  return {
    host: tab.body,
    refresh() {
      top.refresh();
      figurines.refresh();
      chars.refresh();
    },
    dispose() {
      top.dispose();
      figurines.dispose();
      chars.dispose();
    },
  };
}
