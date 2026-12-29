// «Поставить из персонажей», the lower part of the GM's section «Фигурки» (it was the section «Персонажи»): every
// character of the campaign, with create, sheet, place, give to a player and delete, and the deleted ones to bring back.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import { ofPlayers } from '../../../shared/model.ts';
import type { Id } from '../../../shared/model.ts';
import type { RemovedItem, RosterEntry } from '../../../shared/protocol.ts';
import type { CharView } from '../../../shared/view.ts';
import { parseText } from '../../table/state/parse.ts';
import type { Table } from '../../table/table.ts';
import { finds } from '../../table/state/find.ts';
import { errorText } from '../../table/ui/errors.ts';
import { avatar, twoStep } from '../../table/ui/parts.ts';
import { mountView } from '../../table/ui/view.ts';
import type { Tpl, View } from '../../table/ui/view.ts';
import type { GmTab } from '../console.ts';
import { removedList } from '../removed-list.ts';
import { listedPlayers } from './listed-players.ts';
import { heroesBlock } from './heroes.ts';
import { groupTitle, hiddenBox, onPlaceHidden, placeHidden, placeTokens } from './place.ts';
import type { PlaceRequest } from './place.ts';
import { t } from '../../../shared/i18n.ts';

const TEMPLATE_MAX = 12;
const collator = new Intl.Collator('ru');

/** A template gives each of its figurines their own hit points. */
const isTemplate = (c: CharView): boolean => c.view !== 'card' && !c.unique;

/** What a row says of a character besides its name: who holds it, whether it is a template, how many figurines stand. */
export function charChips(c: CharView, onScene: number): string[] {
  const chips = [c.owner ? t`игрок: ${c.owner}` : c.kind === 'pc' ? t('свободен') : t('у ведущего')];
  if (isTemplate(c)) chips.push(t('шаблон'));
  if (onScene > 0) chips.push(t`на сцене: ${onScene}`);
  return chips;
}

/**
 * Whom a character can be given to: the names at the table now, then the players of the GM's list of personal links and
 * the owners the campaign already knows, each name once however it is spelled. A player added a minute ago has no
 * character and is not at the table yet: the list of links is the only place that knows him.
 */
export function ownerChoices(
  roster: readonly RosterEntry[], chars: readonly CharView[], listed: readonly string[] = [],
): { here: string[]; known: string[] } {
  const here: string[] = [];
  for (const r of roster) if (!here.some((n) => sameName(n, r.name))) here.push(r.name);
  const known: string[] = [];
  for (const name of [...listed, ...chars.map((c) => c.owner)]) {
    if (name && !here.some((n) => sameName(n, name)) && !known.some((n) => sameName(n, name))) known.push(name);
  }
  known.sort(collator.compare);
  return { here, known };
}

/** The players' characters first: a new one is under the button that made it, not below the templates. */
export const playersFirst = (chars: readonly CharView[]): CharView[] =>
  [...chars.filter((c) => c.kind === 'pc'), ...chars.filter((c) => c.kind !== 'pc')];

export function deleteConfirm(name: string, onScene: number): string {
  return onScene > 0 ? t`Удалить «${name}»? Его фигурки на сцене (${onScene}) тоже исчезнут` : t`Удалить «${name}»?`;
}

/** «+ Персонаж» and «+ Пустой шаблон» (once «+ Шаблон», which was taken for a choice among ready ones): the server makes it, its sheet opens with the name ready to be typed over. */
export async function createNew(table: Pick<Table, 'store' | 'toast' | 'openSheet'>, kind: 'pc' | 'npc', made?: () => void): Promise<void> {
  const res = await table.store.createChar({ kind, name: kind === 'pc' ? t('Новый персонаж') : t('Новый шаблон') });
  if (!res.ok) {
    table.toast(t`Не получилось: ${errorText(res)}`);
    return;
  }
  made?.();
  table.openSheet({ char: res.id, token: null }, { fresh: true });
}

/** What the place mode gets for «Поставить»: the character's own look, and «Скрытно» for all but the players' own. */
export function placeRequest(table: Pick<Table, 'store' | 'toast'>, c: CharView, count: number): PlaceRequest {
  // given to a player while the group is at the pointer
  const hidden = (): boolean => placeHidden() && !ofPlayers(table.store.char(c.id) ?? c);
  return {
    title: groupTitle(c.name, count),
    color: c.look.color,
    look: c.look,
    count,
    hidden,
    async commit(points) {
      const res = await table.store.addTokens({ char: c.id, at: points, hidden: hidden() });
      if (!res.ok) table.toast(t`Не получилось: ${errorText(res)}`);
    },
  };
}

/**
 * «Назначить игроку…»: the names at the table, the owners known already, «Никому» and a typed name. `done` closes it.
 * `off`: the choices are disabled.
 */
export function assignList(table: Table, char: CharView, done: () => void, off: boolean): Tpl {
  const { store } = table;
  const { here, known } = ownerChoices(store.roster(), store.chars(), listedPlayers(table));
  const give = (owner: string | null): void => {
    store.patchChar(char.id, { owner });
    done();
  };
  const choice = (name: string): Tpl => html`<button class="gm-pick" type="button" aria-pressed=${sameName(char.owner, name) ? 'true' : 'false'}
    ?disabled=${off} @click=${() => give(name)}>${name}</button>`;
  const typed = (e: KeyboardEvent): void => {
    const input = e.target as HTMLInputElement;
    if (e.key === 'Escape') {
      // the open list is closed, not the sheet or the selection behind it
      e.stopPropagation();
      done();
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const name = parseText(input.value, { max: LIMITS.playerName, required: true });
    if (name === undefined) input.setAttribute('aria-invalid', 'true');
    else give(name);
  };
  return html`<div class="gm-assign">
    <div class="gm-assign-title">${t('Кому отдать персонажа?')}</div>
    ${here.length ? html`<div class="gm-assign-sub">${t('Сейчас за столом')}</div><div class="gm-picks">${here.map(choice)}</div>` : nothing}
    ${known.length ? html`<div class="gm-picks">${known.map(choice)}</div>` : nothing}
    <div class="gm-picks"><button class="gm-pick" type="button" aria-pressed=${char.owner === null ? 'true' : 'false'} ?disabled=${off}
      @click=${() => give(null)}>${t('Никому')}</button></div>
    <label class="gm-field"><span>${t('Другое имя')}</span>
      <input class="inp" type="text" autocomplete="off" maxlength=${LIMITS.playerName} ?disabled=${off} @keydown=${typed}></label>
    <button class="btn" type="button" @click=${done}>${t('Отмена')}</button>
  </div>`;
}

/** What is typed in the search over the section «Фигурки»: it finds the figurines of the scene and the characters. */
export interface FigureFind {
  text(): string;
  set(text: string): void;
}

/** What a page adds to the «⋯» of a character. */
export type CharRow = (c: CharView) => Tpl | typeof nothing;

/** `top`: a host on top of the section, where «Готовые герои» stand while no player has a character. */
export function mountLibraryTab(tab: GmTab, table: Table, find: FigureFind, top: HTMLElement | null = null, more: CharRow = () => nothing): View {
  const { store, ctx } = table;
  let visible = false;
  /** The row whose «⋯» is open, and what it shows. */
  let menu: { id: Id; view: 'menu' | 'assign' } | null = null;
  /** How many figurines of a template «Поставить» places. */
  const counts = new Map<Id, number>();

  let removed: RemovedItem[] = [];
  /** The characters the list of the deleted was asked for beside: another set asks again. */
  let askedFor: string | null = null;
  let returning = false;

  /** A new one is not among the found: the search ends, or it would seem that nothing was made. */
  const make = (kind: 'pc' | 'npc'): void => {
    void createNew(table, kind, () => {
      find.set('');
      view.refresh();
    });
  };

  const loadRemoved = async (): Promise<void> => {
    const res = await store.removedChars();
    if (res.ok) removed = res.items;
    // asked again the next time the section is drawn
    else askedFor = null;
    if (res.ok && visible) view.refresh();
  };
  const follow = (chars: readonly CharView[]): void => {
    const now = chars.map((c) => c.id).sort().join(' ');
    if (!visible || store.phase() !== 'ready' || askedFor === now) return;
    askedFor = now;
    void loadRemoved();
  };
  const bringBack = async (r: RemovedItem): Promise<void> => {
    if (returning) return;
    returning = true;
    view.refresh();
    const res = await store.restoreChar(r);
    returning = false;
    if (res.ok) find.set('');
    table.toast(res.ok ? t`Персонаж «${r.name}» снова в списке.` : t`Не получилось: ${errorText(res)}`);
    await loadRemoved();
    view.refresh();
  };

  const closeMenu = (): boolean => {
    if (!menu) return false;
    menu = null;
    view.refresh();
    return true;
  };

  const place = (c: CharView): void => {
    placeTokens(table, placeRequest(table, c, isTemplate(c) ? counts.get(c.id) ?? 1 : 1));
  };

  const step = (id: Id, by: number): void => {
    counts.set(id, Math.min(TEMPLATE_MAX, Math.max(1, (counts.get(id) ?? 1) + by)));
    view.refresh();
  };

  const remove = (c: CharView): void => {
    menu = null;
    view.refresh();
    void store.deleteChar(c.id).then((res) => {
      if (!res.ok) table.toast(t`Не получилось: ${errorText(res)}`);
    });
  };

  const row = (c: CharView, off: boolean): Tpl => {
    const onScene = store.tokensOf(c.id).length;
    const open = menu?.id === c.id ? menu.view : null;
    const count = counts.get(c.id) ?? 1;
    return html`<li class="gm-lrow">
      <div class="gm-lrow-main">
        ${avatar(c, 32, table.assetUrl)}
        <div class="gm-lrow-text">
          <div class="gm-lrow-name">${c.name}</div>
          ${c.subtitle ? html`<div class="gm-lrow-sub">${c.subtitle}</div>` : nothing}
          <div class="gm-lchips">${charChips(c, onScene).map((text) => html`<span class="gm-lchip">${text}</span>`)}</div>
        </div>
      </div>
      <div class="gm-lrow-actions">
        ${isTemplate(c) ? html`<span class="stepper gm-count">
          <button type="button" class="icon-btn small" aria-label=${t('Убавить')} ?disabled=${off || count <= 1} @click=${() => step(c.id, -1)}>−</button>
          <span class="gm-count-n" title=${t('Сколько фигурок')}>${count}</span>
          <button type="button" class="icon-btn small" aria-label=${t('Прибавить')} ?disabled=${off || count >= TEMPLATE_MAX} @click=${() => step(c.id, 1)}>+</button>
        </span>` : nothing}
        <button class="btn" type="button" ?disabled=${off} @click=${() => place(c)}>${t('Поставить')}</button>
        <button class="btn" type="button" @click=${() => table.openSheet({ char: c.id, token: null })}>${t('Лист')}</button>
        <button class="icon-btn small gm-more" type="button" aria-label=${t('Ещё')} aria-expanded=${open ? 'true' : 'false'} @click=${() => {
          menu = open ? null : { id: c.id, view: 'menu' };
          view.refresh();
        }}>⋯</button>
      </div>
      ${open === 'menu' ? html`<div class="gm-menu">
        <button class="btn" type="button" ?disabled=${off} @click=${() => {
          menu = { id: c.id, view: 'assign' };
          view.refresh();
        }}>${t('Назначить игроку…')}</button>
        ${more(c)}
        ${twoStep(t('Удалить'), deleteConfirm(c.name, onScene), () => remove(c), { cls: 'gm-danger', disabled: off })}
      </div>` : nothing}
      ${open === 'assign' ? assignList(table, c, closeMenu, off) : nothing}
    </li>`;
  };

  const heroes = heroesBlock(table, {
    host: top?.parentElement ?? tab.body,
    assign: (c, done, off) => assignList(table, c, done, off),
    place,
    chips: (c) => charChips(c, store.tokensOf(c.id).length),
  }, () => refresh());

  const template = (): Tpl => {
    const off = store.phase() !== 'ready';
    const chars = playersFirst(store.chars());
    if (menu && !store.char(menu.id)) menu = null;
    follow(chars);
    const found = chars.filter((c) => finds(find.text(), [c.name, c.subtitle, c.owner]));
    return html`${heroes.template(off)}<div class="gm-lib-top"><h3 class="gm-group-title gm-lib-title">${t('Поставить из персонажей')}</h3>
        ${hiddenBox(off, t('Игроки не увидят фигурки, пока вы их не покажете. Персонажи игроков и их спутники всегда на виду'))}</div>
      <div class="gm-lib-head">
        <button class="btn" type="button" ?disabled=${off} title=${t('Новый пустой персонаж для игрока: откроется его лист')} @click=${() => make('pc')}>${t('+ Персонаж')}</button>
        <button class="btn" type="button" ?disabled=${off}
          title=${t('Новый пустой шаблон NPC: откроется его лист. Противники с готовыми числами лежат выше, в «Готовых противниках»')} @click=${() => make('npc')}>${t('+ Пустой шаблон')}</button>
      </div>
      ${chars.length === 0
        ? html`<p class="gm-empty">${t('Персонажей пока нет. «+ Персонаж» — для игрока, «+ Пустой шаблон» — для NPC, которых ставят много раз.')}</p>`
        : found.length === 0 ? html`<p class="gm-empty">${t('Ничего не нашлось.')}</p>`
        : html`<ul class="gm-llist">${repeat(found, (c) => c.id, (c) => row(c, off))}</ul>`}
      ${removedList(removed, off || returning, (r) => void bringBack(r), t('Персонаж вернётся с тем же листом и тем же владельцем. Фигурку поставьте сами.'))}`;
  };

  const view = mountView(tab.body, store, ['chars', 'tokens', 'roster', 'phase'], template, () => visible);
  const above = top && mountView(top, store, ['chars', 'tokens', 'roster', 'phase'], () => {
    const block = heroes.template(store.phase() !== 'ready', 'top');
    // an empty host would still take its gap of the section
    top.hidden = block === nothing;
    return block;
  }, () => visible);
  const refresh = (): void => {
    above?.refresh();
    view.refresh();
  };
  const offHidden = onPlaceHidden(() => view.refresh());
  // Above the drag (30), the sheet (20) and the selection (10): one Escape closes the open «⋯» first
  const offKey = ctx.input.bindKey('Escape', () => visible && closeMenu(), 40);
  tab.onShow(() => {
    visible = true;
    askedFor = null;
    heroes.shown();
    refresh();
  });
  tab.onHide(() => {
    visible = false;
    menu = null;
  });

  return {
    host: tab.body,
    refresh,
    dispose() {
      offHidden();
      offKey();
      above?.dispose();
      view.dispose();
    },
  };
}
