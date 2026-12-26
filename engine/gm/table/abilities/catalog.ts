// «Каталог способностей»: every ability on one page — its icon, its card, cost, range and target, how long it plays —
// and «▶» that plays it on the stand-ins of the scene, one at a time or all in a row, so a broken or ugly one is seen
// at a glance. A panel over the left of the screen, the stage stays visible beside it. GM-only code; it reuses the
// lab the preview of «Способности» plays in.

import { html, nothing, render } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { describeTarget } from '../../../../shared/fx/describe.ts';
import { FRAME_LABELS, ICON_FRAMES, emblemIssue, frameOf, type IconFrame } from '../../../../shared/icon.ts';
import type { Id } from '../../../../shared/model.ts';
import type { AbilityGm } from '../../../../shared/view.ts';
import { pageBox } from '../../../shell/ui-scale.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { problemRow } from '../problems.ts';
import { STATUS_LABELS, glyph } from './gallery.ts';
import { fmtNum } from './inspector.ts';
import type { AbilityLab, LabHandle } from './lab.ts';
import { filterEntries, type AbilityEntry } from './store.ts';
import { heard, t } from '../../../../shared/i18n.ts';

/** A pause between two abilities of «Подряд», seconds: the stage settles and the eye catches the next card. */
const GAP_S = 0.8;

export type CatalogFilter = 'all' | 'undrawn' | 'broken' | IconFrame;
export const CATALOG_FILTERS: readonly CatalogFilter[] = ['all', 'undrawn', 'broken', ...ICON_FRAMES];
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const FILTER_NAMES: Readonly<Record<CatalogFilter, string>> = {
  all: t('Все'), undrawn: t('Без рисунка'), broken: t('С ошибкой'),
  ...(Object.fromEntries(ICON_FRAMES.map((f) => [f, capital(heard(FRAME_LABELS[f]))])) as Record<IconFrame, string>),
};

/** The page asks for the catalog at once: `/gm/?catalog`. */
export const wantsCatalog = (search: string): boolean => new URLSearchParams(search).has('catalog');

/** An icon with an emblem that draws. */
const drawn = (a: AbilityGm): boolean => typeof a.icon.svg === 'string' && emblemIssue(a.icon.svg) === null;

function keeps(e: AbilityEntry, f: CatalogFilter): boolean {
  if (f === 'all') return true;
  if (f === 'broken') return e.broken || e.ability === null || e.problems.some((p) => p.level === 'error');
  if (e.ability === null) return false;
  if (f === 'undrawn') return !drawn(e.ability);
  return drawn(e.ability) && frameOf(e.ability.icon) === f;
}

export function catalogEntries(list: readonly AbilityEntry[], query: string, f: CatalogFilter): AbilityEntry[] {
  return filterEntries(list, query, 'all').filter((e) => keeps(e, f));
}

export function catalogCounts(list: readonly AbilityEntry[]): Record<CatalogFilter, number> {
  const out = Object.fromEntries(CATALOG_FILTERS.map((f) => [f, 0])) as Record<CatalogFilter, number>;
  for (const e of list) for (const f of CATALOG_FILTERS) if (keeps(e, f)) out[f]++;
  return out;
}

export interface CatalogDeps {
  entries: readonly AbilityEntry[];
  query: string;
  filter: CatalogFilter;
  /** The ability playing now; null for none. */
  playing: Id | null;
  /** «Подряд» is running. */
  row: boolean;
  loop: boolean;
  setQuery(q: string): void;
  setFilter(f: CatalogFilter): void;
  /** Play it on the stand-ins, or stop it when it plays. */
  play(id: Id): void;
  /** Play every shown ability in turn, or stop. */
  playRow(ids: readonly Id[]): void;
  setLoop(on: boolean): void;
  /** Open it in «Способности»: the inspector, the remarks, the assignment. */
  open(id: Id): void;
  close(): void;
  holders(id: Id): string[];
  duration(a: AbilityGm): number;
}

function card(d: CatalogDeps, e: AbilityEntry): Tpl {
  const a = e.ability;
  const first = e.problems[0] ? problemRow(e.problems[0]) : null;
  const issue = first?.first ? html`<p class="cat-issue">${first.dev ? html`<b>${t('Для разработчика:')}</b> ` : nothing}<code>${first.first}</code></p>` : nothing;
  if (a === null) {
    return html`<li class="cat-card broken" data-id=${e.id}>
      <div class="cat-head"><span class="ab-glyph empty">!</span><div class="cat-title"><b class="cat-name">${e.file}</b>
        <span class="cat-line">${t('Рабочей версии нет')}</span></div></div>${issue}
    </li>`;
  }
  const holders = d.holders(e.id);
  const playing = d.playing === e.id;
  const target = describeTarget(a.target, a.range, a.roll?.near);
  return html`<li class="cat-card ${playing ? 'playing' : ''} ${e.broken ? 'broken' : ''}" data-id=${e.id}>
    <div class="cat-head">
      ${glyph(a.icon, 64)}
      <div class="cat-title">
        <b class="cat-name">${a.name}</b>
        <span class="cat-badges">
          ${drawn(a) ? html`<span class="ab-badge frame">${heard(FRAME_LABELS[frameOf(a.icon)])}</span>` : html`<span class="ab-badge bad">${t('без рисунка')}</span>`}
          <span class="ab-badge ${a.effective}">${STATUS_LABELS[a.effective]}</span>
          ${e.openRemarks ? html`<span class="ab-badge remarks">${t`замечаний: ${e.openRemarks}`}</span>` : nothing}
          ${e.broken ? html`<span class="ab-badge bad">${t('ошибка в файле')}</span>` : nothing}
        </span>
        <code class="cat-id">${a.id}</code>
      </div>
      <button type="button" class="cat-play" aria-pressed=${playing ? 'true' : 'false'} title=${playing ? t('Остановить') : t('Показать на болванках')}
        aria-label=${`${playing ? t('Остановить') : t('Показать')}: ${a.name}`} @click=${() => d.play(e.id)}>${playing ? '■' : '▶'}</button>
    </div>
    <dl class="cat-facts">
      ${a.cost ? html`<dt>${t('Цена')}</dt><dd class="cat-cost">${a.cost}</dd>` : nothing}
      <dt>${t('Цель')}</dt><dd class="cat-target">${target}</dd>
      <dt>${t('Длится')}</dt><dd>${t`${fmtNum(d.duration(a))} с`}</dd>
    </dl>
    ${a.description ? html`<p class="cat-desc">${a.description}</p>` : html`<p class="cat-desc muted">${t('Описания нет.')}</p>`}
    ${issue}
    <div class="cat-foot">
      <span class="cat-holders">${holders.length ? holders.join(', ') : t('ни у кого')}</span>
      <button type="button" class="cat-open" @click=${() => d.open(e.id)}>${t('Открыть')}</button>
    </div>
  </li>`;
}

export function catalogView(d: CatalogDeps): Tpl {
  const counts = catalogCounts(d.entries);
  const list = catalogEntries(d.entries, d.query, d.filter);
  const playable = list.filter((e) => e.ability !== null).map((e) => e.id);
  return html`<section class="ab-catalog" role="dialog" aria-label=${t('Каталог способностей')}>
    <header class="cat-top">
      <h3>${t('Каталог способностей')} <small>${d.entries.length}</small></h3>
      <input class="inp cat-search" type="search" placeholder=${t('Поиск: название, стоимость, источник')} .value=${d.query}
        @input=${(e: Event) => d.setQuery((e.target as HTMLInputElement).value)}>
      <button type="button" class="cat-row" aria-pressed=${d.row ? 'true' : 'false'} ?disabled=${!d.row && playable.length === 0}
        title=${t('Показать все найденные по очереди')} @click=${() => d.playRow(playable)}>${d.row ? t('■ Стоп') : t('▶ Подряд')}</button>
      <label class="cat-loop"><input type="checkbox" .checked=${d.loop} @change=${(e: Event) => d.setLoop((e.target as HTMLInputElement).checked)}> ${t('повтор')}</label>
      <button type="button" class="cat-close" aria-label=${t('Закрыть каталог')} title=${t('Закрыть')} @click=${() => d.close()}>×</button>
    </header>
    <div class="ab-chips cat-chips">${CATALOG_FILTERS.map((f) => html`<button type="button" class="gm-flag" aria-pressed=${d.filter === f ? 'true' : 'false'}
      ?disabled=${f !== 'all' && counts[f] === 0 && d.filter !== f} @click=${() => d.setFilter(f)}>${FILTER_NAMES[f]} ${counts[f]}</button>`)}</div>
    ${d.entries.length === 0
      ? html`<p class="gm-empty">${t('Способностей пока нет.')}</p>`
      : list.length === 0
        ? html`<p class="gm-empty">${t('Ничего не нашлось.')}</p>`
        : html`<ul class="cat-grid">${repeat(list, (e) => e.id, (e) => card(d, e))}</ul>`}
  </section>`;
}

export interface CatalogHost {
  lab: AbilityLab;
  entries(): readonly AbilityEntry[];
  ability(id: Id): AbilityGm | null;
  holders(id: Id): string[];
  duration(a: AbilityGm): number;
  open(id: Id): void;
  /** Before it plays: the tab's own preview stops, one lab plays one thing. */
  claim(): void;
  toast(text: string): void;
}

export interface Catalog {
  open(): void;
  close(): void;
  isOpen(): boolean;
  refresh(): void;
  dispose(): void;
}

export function createCatalog(host: CatalogHost, parent: HTMLElement = document.body): Catalog {
  const root = document.createElement('div');
  root.className = 'ab-catalog-host';
  let shown = false;
  let query = '';
  let filter: CatalogFilter = 'all';
  let loop = false;
  let playing: Id | null = null;
  let handle: LabHandle | null = null;
  let queue: Id[] | null = null;
  let gap = 0;

  function stop(): void {
    window.clearTimeout(gap);
    queue = null;
    const h = handle;
    handle = null;
    playing = null;
    if (h && host.lab.current === h) host.lab.clear();
  }

  function start(id: Id): boolean {
    const a = host.ability(id);
    if (!a) return false;
    host.claim();
    let h: LabHandle;
    try {
      host.lab.stage(a, { caption: true, left: 'getBoundingClientRect' in root ? pageBox(root).right : 0 });
      h = host.lab.play(a, { loop: loop && queue === null, sound: true });
    } catch {
      host.toast(t`Не удалось показать: ${a.name}`);
      return false;
    }
    handle = h;
    playing = id;
    void h.done.then(() => {
      if (handle !== h) return;
      handle = null;
      playing = null;
      // something else took the stage (the tab's preview, a cast): the row stops with it
      if (host.lab.current !== null && host.lab.current !== h) queue = null;
      if (queue && queue.length > 0) gap = window.setTimeout(next, GAP_S * 1000);
      else queue = null;
      refresh();
    });
    return true;
  }

  function next(): void {
    while (queue && queue.length > 0) {
      const id = queue.shift()!;
      if (start(id)) break;
    }
    refresh();
    root.querySelector(`.cat-card[data-id="${playing ?? ''}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }

  const template = (): Tpl => catalogView({
    entries: host.entries(),
    query,
    filter,
    playing,
    row: queue !== null,
    loop,
    setQuery: (q) => { query = q; refresh(); },
    setFilter: (f) => { filter = f; refresh(); },
    play: (id) => {
      const again = playing === id && queue === null;
      stop();
      if (!again) start(id);
      refresh();
    },
    playRow: (ids) => {
      const running = queue !== null;
      stop();
      if (!running) {
        queue = [...ids];
        next();
      }
      refresh();
    },
    setLoop: (on) => {
      loop = on;
      // the playing one picks the new setting up from its start
      if (playing !== null && queue === null) {
        const id = playing;
        stop();
        start(id);
      }
      refresh();
    },
    open: (id) => { close(); host.open(id); },
    close: () => close(),
    holders: host.holders,
    duration: host.duration,
  });

  function refresh(): void {
    if (shown) render(template(), root);
  }

  const onKey = (e: KeyboardEvent): void => {
    if (shown && e.key === 'Escape' && !(e.target instanceof HTMLInputElement && e.target.value !== '')) close();
  };

  function close(): void {
    if (!shown) return;
    stop();
    shown = false;
    render(nothing, root);
    root.remove();
    document.removeEventListener('keydown', onKey);
  }

  return {
    open() {
      if (shown) return;
      shown = true;
      parent.appendChild(root);
      document.addEventListener('keydown', onKey);
      refresh();
    },
    close,
    isOpen: () => shown,
    refresh,
    dispose: close,
  };
}
