// «Заготовки встреч», the first line of the section «Фигурки»: the chosen figurines kept under a name, put down again with
// one click on this scene or another, all hidden and standing as they stood, shown to the players and taken off together.
// The server keeps them (server/encounters.ts); what a figurine brings along is said in shared/encounter.ts.

import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { DEFAULT_COLOR } from '../../../shared/figure.ts';
import { KEPT_DAYS, numberOf } from '../../../shared/encounter.ts';
import type { Encounter, EncounterFigure } from '../../../shared/encounter.ts';
import { sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, TokenAura } from '../../../shared/model.ts';
import { plural } from '../../../shared/objects/rules.ts';
import type { EncounterRequests, Snapshot } from '../../../shared/protocol.ts';
import type { TokenView } from '../../../shared/view.ts';
import { parseText } from '../../table/state/parse.ts';
import type { TableStore } from '../../table/state/store.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { twoStep } from '../../table/ui/parts.ts';
import { mountView, type Tpl, type View } from '../../table/ui/view.ts';
import { CONSOLE_ID, type GmShell } from '../console.ts';
import { chosenOf } from './figure-group.ts';
import { groupTitle, placeTokens, type PlaceRequest } from './place.ts';
import { touchPage } from '../touch-page.ts';
import { heard, t } from '../../../shared/i18n.ts';

type Sender = Pick<Table, 'store' | 'toast'>;
type Res<K extends keyof EncounterRequests> = EncounterRequests[K]['res'];

/** The search stands over a list longer than this. */
const SEARCH_FROM = 8;
const collator = new Intl.Collator('ru', { numeric: true });

/** The server's own sentence when it sent one: which file is broken, how many places are free. */
const refused = (r: { code: string; msg?: string }): string => (r.msg ? heard(r.msg) : t`Не получилось: ${errorText(r)}`);
export const figures = (n: number): string => plural(n, [t`${n} фигурка`, t`${n} фигурки`, t`${n} фигурок`]);

/** Whether a figurine of a prepared encounter can stand now; if not, why. */
export function standing(store: Pick<TableStore, 'char' | 'tokens'>, char: Id): 'ok' | 'gone' | 'player' | 'there' {
  const c = store.char(char);
  if (!c) return 'gone';
  if (c.owner !== null) return 'player';
  return c.view === 'gm' && c.unique && store.tokens().some((x) => x.char === char) ? 'there' : 'ok';
}

/** Who did not stand and why, in a sentence; '' when all did. */
export function leftOut(store: Pick<TableStore, 'char'>, ids: readonly Id[]): string {
  const names = (list: readonly Id[]): string => [...new Set(list)].map((id) => store.char(id)?.name ?? '').join(', ');
  const gone = ids.filter((id) => !store.char(id));
  const player = ids.filter((id) => store.char(id)?.owner);
  const there = ids.filter((id) => store.char(id)?.owner === null);
  return [
    there.length > 0 ? t`Уже на сцене: ${names(there)}.` : '',
    player.length > 0 ? t`Теперь у игрока: ${names(player)}.` : '',
    gone.length > 0 ? t`Персонаж удалён: ${figures(gone.length)}.` : '',
  ].filter(Boolean).join(' ');
}

/** "Волк ×3, Седой, Вожак": who is in it, by the characters as they are called now, and those the GM named himself by that name. */
export function whoIsIn(store: Pick<TableStore, 'char'>, list: readonly EncounterFigure[]): string {
  /** Per character: how many of each name, those with none of their own first. */
  const byChar = new Map<Id, Map<string, number>>();
  for (const f of list) {
    const name = store.char(f.char)?.name;
    if (name === undefined) continue;
    const names = byChar.get(f.char) ?? new Map([[name, 0]]);
    byChar.set(f.char, names);
    const shown = f.label !== null && numberOf(name, f.label) === 0 ? f.label : name;
    names.set(shown, (names.get(shown) ?? 0) + 1);
  }
  return [...byChar.values()].flatMap((names) => [...names].filter(([, n]) => n > 0).map(([name, n]) => groupTitle(name, n))).join(', ');
}

/** Figurines to put down as they stood: an encounter, or copies of some (copy.ts) without an `id`. */
export interface ToPlace {
  id?: Id;
  name: string;
  /** `hidden`: absent, it comes hidden. */
  figures: ReadonlyArray<EncounterFigure & { hidden?: boolean; aura?: TokenAura; height?: number }>;
  /** What is said when `n` figurines stand. */
  told(n: number): string;
}

/** What the place mode gets: whoever can stand now, each with its place among the others. null: nobody can. */
export function placeRequest(table: Sender, e: ToPlace): PlaceRequest | null {
  const { store } = table;
  const now = e.figures.filter((f) => standing(store, f.char) === 'ok');
  if (now.length === 0) return null;
  return {
    title: e.name,
    color: store.char(now[0].char)?.look.color ?? DEFAULT_COLOR,
    count: now.length,
    hidden: () => now.every((f) => f.hidden !== false),
    figures: now.map((f) => ({ look: store.char(f.char)?.look, at: f.at })),
    async commit(points) {
      const spots = now.map(({ at: _, ...f }, i) => ({ ...f, p: points[i] }));
      const r = await store.wire.request<Res<'encounter:place'>>('encounter:place', { ...(e.id === undefined ? {} : { id: e.id }), figures: spots });
      if (!r.ok) {
        table.toast(refused(r));
        return;
      }
      // those the page had left out itself are told too
      const out = [...e.figures.filter((f) => !now.includes(f)).map((f) => f.char), ...r.left];
      const why = leftOut(store, out);
      table.toast(`${e.told(r.ids.length)}${why && ` ${why}`}`);
    },
  };
}

export const encounterRequest = (table: Sender, e: Encounter): PlaceRequest | null => placeRequest(table, {
  ...e, told: (n) => `${t`«${e.name}»: на сцене ${figures(n)}, игрокам не видно.`}${e.turns && n > 0 ? ` ${t('Все в порядке ходов, инициатива брошена.')}` : ''}`,
});

export function mountEncounters(host: HTMLElement, table: Table, shell: Pick<GmShell, 'show'>): View {
  const { store } = table;
  const { wire } = store;
  const chosen = chosenOf(table);
  const all = new Map<Id, Encounter>();
  let name = '';
  let find = '';
  let bad = false;
  /** «Сохранить выбранные» was pressed with no name: said in words under the field until a letter is typed. */
  let unnamed = false;
  let busy = false;
  /** The encounter whose «⋯» is open, and what is typed as its new name. */
  let menu: Id | null = null;
  let rename = '';

  wire.on('snapshot', (s: Snapshot) => {
    all.clear();
    for (const e of s.encounters ?? []) all.set(e.id, e);
    view.refresh();
  });
  wire.on('encounter', ({ id, now }: { id: Id; now: Encounter | null }) => {
    if (now) all.set(id, now);
    else all.delete(id);
    view.refresh();
  });

  /** One request at a time; a refusal is told. */
  async function ask<K extends keyof EncounterRequests>(event: K, req: EncounterRequests[K]['req']): Promise<Res<K> | null> {
    if (busy) return null;
    busy = true;
    view.refresh();
    const r = await wire.request<Res<K> & object>(event, req);
    busy = false;
    view.refresh();
    if (r.ok) return r;
    table.toast(refused(r));
    return null;
  }

  /** The chosen figurines that can be kept: a player's character goes with the party, a summoned one with its ability. */
  const mine = (): Id[] => chosen.ids().filter((id) => {
    const x = store.token(id);
    return x !== undefined && x.summon === undefined && store.char(x.char)?.owner === null;
  });
  const kept = (e: string, n: number, left: number): void => {
    table.toast(`${t`«${e}»: сохранено, ${figures(n)}.`}${left > 0 ? ` ${t`Не вошли персонажи игроков и повторы: ${left}.`}` : ''}`);
  };

  async function save(f: HTMLFormElement): Promise<void> {
    const text = parseText(name, { max: LIMITS.title, required: true });
    const tokens = chosen.ids();
    if (text === undefined || tokens.length === 0) {
      bad = text === undefined;
      unnamed = bad;
      view.refresh();
      f.querySelector('input')?.focus();
      return;
    }
    const twin = [...all.values()].find((e) => e.gone === undefined && sameName(e.name, text));
    if (twin) {
      bad = true;
      table.toast(t`«${twin.name}» уже есть. Назовите иначе или замените её: «⋯» в её строке.`);
      view.refresh();
      return;
    }
    const r = await ask('encounter:save', { name: text, tokens });
    if (!r) return;
    name = '';
    find = '';
    kept(text, tokens.length - r.left, r.left);
    view.refresh();
  }
  async function replace(e: Encounter): Promise<void> {
    const tokens = chosen.ids();
    const r = tokens.length > 0 ? await ask('encounter:save', { id: e.id, tokens }) : null;
    if (!r) return;
    menu = null;
    kept(e.name, tokens.length - r.left, r.left);
    view.refresh();
  }
  async function call(e: Encounter): Promise<void> {
    const text = parseText(rename, { max: LIMITS.title, required: true });
    if (text === undefined || text === e.name || await ask('encounter:set', { id: e.id, name: text })) menu = null;
    view.refresh();
  }
  async function drop(e: Encounter): Promise<void> {
    if (!await ask('encounter:set', { id: e.id, gone: true })) return;
    menu = null;
    view.refresh();
  }
  function place(e: Encounter): void {
    const req = encounterRequest(table, e);
    if (req) placeTokens(table, req);
    else table.toast(t`Ставить некого. ${leftOut(store, e.figures.map((f) => f.char))}`);
  }
  const show = (list: readonly TokenView[]): void => {
    for (const x of list) if (x.hidden) store.patchToken(x.id, { hidden: false });
  };
  async function takeOff(list: readonly TokenView[]): Promise<void> {
    for (let i = 0; i < list.length; i += LIMITS.removeIds) {
      const r = await store.removeTokens(list.slice(i, i + LIMITS.removeIds).map((x) => x.id));
      if (r.ok) continue;
      table.toast(refused(r));
      return;
    }
  }

  const more = (e: Encounter, off: boolean): Tpl => {
    const n = mine().length;
    return html`<div class="gm-menu">
      <form class="gm-quick-row" @submit=${(ev: Event) => { ev.preventDefault(); void call(e); }}>
        <label class="gm-field gm-quick-name"><span>${t('Название')}</span><input class="inp" type="text" autocomplete="off" maxlength=${LIMITS.title}
          .value=${live(rename)} ?disabled=${off} @input=${(ev: Event) => { rename = (ev.currentTarget as HTMLInputElement).value; }}></label>
        <button class="btn" type="submit" ?disabled=${off}>${t('Переименовать')}</button></form>
      <label class="gm-check" title=${t('1к20 и инициатива из листа каждому. Если порядка ходов нет, он включится, и игроки это увидят, но не то, кто в нём')}><input type="checkbox" .checked=${live(e.turns === true)} ?disabled=${off}
        @change=${(ev: Event) => void ask('encounter:set', { id: e.id, turns: (ev.currentTarget as HTMLInputElement).checked })}>${t('Сразу в порядок ходов')}</label>
      ${twoStep(t`Заменить выбранными (${n})`, t`Точно заменить? Сейчас в ней ${figures(e.figures.length)}`, () => void replace(e), {
        disabled: off || n === 0, title: n === 0 ? t('Сначала выберите фигурки на сцене') : undefined,
      })}
      <button class="btn" type="button" ?disabled=${off} title=${t('Фигурки на сцене останутся, заготовку можно вернуть')} @click=${() => void drop(e)}>${t('Удалить заготовку')}</button>
    </div>`;
  };

  const row = (e: Encounter, off: boolean): Tpl => {
    const on = store.tokens().filter((x) => x.encounter === e.id);
    const hidden = on.filter((x) => x.hidden).length;
    const gone = e.figures.filter((f) => !store.char(f.char)).length;
    const who = whoIsIn(store, e.figures);
    return html`<li class="gm-lrow gm-enc">
      <div class="gm-lrow-text"><span class="gm-lrow-name">${e.name}</span>
        <span class="gm-lrow-sub">${figures(e.figures.length)}${who ? `: ${who}` : ''}</span>
        ${e.turns ? html`<span class="gm-lrow-sub">${t('Сразу в порядок ходов')}</span>` : nothing}
        ${gone > 0 ? html`<span class="gm-lrow-sub gm-enc-gone">${t`Персонаж удалён, не встанет: ${figures(gone)}`}</span>` : nothing}
        ${on.length > 0 ? html`<span class="gm-lrow-sub">${hidden === 0 ? t`На сцене: ${figures(on.length)}` : t`На сцене: ${figures(on.length)}, скрыто ${hidden}`}</span>` : nothing}</div>
      <div class="gm-lrow-actions">
        ${hidden > 0 ? html`<button class="btn" type="button" ?disabled=${off} title=${t('Игроки увидят её фигурки')} @click=${() => show(on)}>${t('Показать')}</button>` : nothing}
        ${on.length > 0 ? twoStep(t('Убрать'), t`Точно убрать ${on.length}?`, () => void takeOff(on), { disabled: off, title: t('Снять её фигурки со сцены') }) : nothing}
        <button class="btn primary" type="button" ?disabled=${off} title=${t('Щелчок по сцене поставит всех, скрытыми от игроков')} @click=${() => place(e)}>${t('Поставить')}</button>
        <button class="icon-btn small" type="button" aria-label=${t`Ещё: ${e.name}`} aria-expanded=${menu === e.id ? 'true' : 'false'} @click=${() => {
          menu = menu === e.id ? null : e.id;
          rename = e.name;
          view.refresh();
        }}>⋯</button></div>
      ${menu === e.id ? more(e, off) : nothing}
    </li>`;
  };

  const view = mountView(host, store, ['chars', 'tokens', 'selection', 'phase'], () => {
    const off = busy || store.phase() !== 'ready';
    const list = [...all.values()].sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1));
    const use = list.filter((e) => e.gone === undefined);
    const gone = list.filter((e) => e.gone !== undefined).sort((a, b) => b.gone! - a.gone!);
    const wanted = find.trim().toLocaleLowerCase('ru');
    const found = use.length > SEARCH_FROM && wanted ? use.filter((e) => e.name.toLocaleLowerCase('ru').includes(wanted)) : use;
    const n = mine().length;
    return html`<details class="gm-item gm-desk gm-encounters"><summary><b>${t('Заготовки встреч')}</b>${use.length > 0 ? html` <span class="sh-chip">${use.length}</span>` : nothing}</summary>
      <form class="gm-quick-row" @submit=${(e: Event) => { e.preventDefault(); void save(e.currentTarget as HTMLFormElement); }}>
        <label class="gm-field gm-quick-name"><span>${t('Название встречи')}</span><input class="inp" name="encounter" type="text" autocomplete="off" maxlength=${LIMITS.title}
          .value=${live(name)} aria-invalid=${bad ? 'true' : 'false'} ?disabled=${off} @input=${(e: Event) => {
            name = (e.currentTarget as HTMLInputElement).value;
            if (bad) { bad = false; unnamed = false; view.refresh(); }
          }}></label>
        <button class="btn" type="submit" ?disabled=${off || n === 0}>${t`Сохранить выбранные (${n})`}</button></form>
      ${unnamed ? html`<p class="gm-play-error" role="alert">${t('Сначала назовите встречу: впишите название в поле «Название встречи».')}</p>` : nothing}
      <p class="gm-note">${n === 0
        ? touchPage() ? t('Выберите фигурки на сцене: «Инструменты» → «Несколько фигурок». Персонажи игроков в заготовку не входят.') : t('Выберите фигурки на сцене: Shift и щелчок по каждой или рамка с Shift. Персонажи игроков в заготовку не входят.')
        : t('Запомнятся места, поворот и подписи. Хиты каждый раз берутся из листа, состояния не сохраняются.')}</p>
      ${use.length > SEARCH_FROM ? html`<input class="inp" type="search" placeholder=${t('Найти заготовку')} aria-label=${t('Найти заготовку')} .value=${find}
        @input=${(e: Event) => { find = (e.currentTarget as HTMLInputElement).value; view.refresh(); }}>` : nothing}
      ${found.length > 0 ? html`<ul class="gm-llist">${repeat(found, (e) => e.id, (e) => row(e, off))}</ul>` : use.length > 0 ? html`<p class="gm-empty">${t('Ничего не нашлось.')}</p>` : nothing}
      ${gone.length > 0 ? html`<details class="gm-desk"><summary>${t`Удалённые: ${gone.length}`}</summary><ul class="gm-llist">${gone.map((e) => html`<li class="gm-item-t">
        <span class="gm-quick-name">${e.name}</span><button class="btn" type="button" ?disabled=${off} @click=${() => void ask('encounter:set', { id: e.id, gone: false })}>${t('Вернуть')}</button></li>`)}</ul>
        <p class="gm-note">${t`Хранятся ${KEPT_DAYS} дней.`}</p></details>` : nothing}
    </details>`;
  });
  chosen.onChange(() => view.refresh());
  // the row of the group's menu on the scene
  chosen.keep = () => {
    shell.show('tokens');
    table.ctx.ui.shell.dock.show(CONSOLE_ID);
    const block = host.querySelector('details');
    if (!block) return;
    block.open = true;
    block.scrollIntoView?.({ block: 'nearest' });
    block.querySelector('input')?.focus();
  };
  return view;
}
