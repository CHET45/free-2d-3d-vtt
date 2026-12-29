// The list of every ability file: a search, the status chips and one card per ability. A file that never
// validated is a card with its file name and its first problem.

import { html, nothing } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { describeTarget } from '../../../../shared/fx/describe.ts';
import { LIMITS } from '../../../../shared/limits.ts';
import type { Id } from '../../../../shared/model.ts';
import type { AbilityGm } from '../../../../shared/view.ts';
import type { AbilityIcon } from '../../../../shared/icon.ts';
import { drawnIcon } from '../../../table/ui/ability-icon.ts';
import { safeColor } from '../../../table/ui/parts.ts';
import type { Tpl } from '../../../table/ui/view.ts';
import { fileButton } from '../../picture-file.ts';
import { problemRow } from '../problems.ts';
import { fmtNum } from './inspector.ts';
import { FILTER_LABELS, FILTERS, filterCounts, filterEntries } from './store.ts';
import type { AbilityEntry, GalleryFilter } from './store.ts';
import { t } from '../../../../shared/i18n.ts';

export const STATUS_LABELS: Readonly<Record<AbilityGm['effective'], string>> = {
  draft: t('Черновик'),
  approved: t('Проверено'),
  changed: t('Изменено после проверки'),
};

export interface GalleryDeps {
  entries: readonly AbilityEntry[];
  query: string;
  filter: GalleryFilter;
  setQuery(q: string): void;
  setFilter(f: GalleryFilter): void;
  open(id: Id): void;
  /** Names of the characters that have the ability. */
  holders(id: Id): string[];
  /** The ability has unsaved inspector edits. */
  dirty(id: Id): boolean;
  /** Seconds the effect lasts on stand-ins. */
  duration(a: AbilityGm): number;
  /** Opens «Каталог способностей» over the scene. */
  openCatalog(): void;
  /** «Наборы» under the search, folded until asked for (engine/gm/table/kits.ts). */
  kits: { open: boolean; toggle(): void; template(): Tpl };
  /** The link is down: nothing can be sent. */
  offline: boolean;
  making: NewForm | null;
  setMaking(f: NewForm | null): void;
  /** `from`: the ability the new one starts as a copy of. */
  create(name: string, from: Id | null): void;
  /** The ability of a file downloaded from another campaign. */
  createFromFile(file: File): void;
}

export interface NewForm { name: string; from: Id | null; sending: boolean }

/** The first field takes the hand as it comes up; one function for every draw, so it does so once. */
const takeFocus = (el?: Element): void => queueMicrotask(() => (el as HTMLElement | undefined)?.focus());

function newForm(d: GalleryDeps, f: NewForm): Tpl {
  const off = f.sending || d.offline;
  const samples = d.entries.flatMap((e) => (e.ability ? [e.ability] : [])).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  return html`<form class="gm-item ab-new" aria-label=${t('Новая способность')} @submit=${(e: Event) => {
    e.preventDefault();
    const name = f.name.trim();
    if (name !== '' && !off) d.create(name, f.from);
  }}>
    <label class="gm-field"><span>${t('Название')}</span><input class="inp" type="text" required ${ref(takeFocus)} maxlength=${LIMITS.abilityName} .value=${f.name} ?disabled=${off}
      @input=${(e: Event) => { f.name = (e.target as HTMLInputElement).value; }}></label>
    <label class="gm-field"><span>${t('За образец')}</span><select class="inp" ?disabled=${off} @change=${(e: Event) => { f.from = (e.target as HTMLSelectElement).value || null; }}>
      <option value="" ?selected=${f.from === null}>${t('Пустая: свечение вокруг себя')}</option>
      ${samples.map((a) => html`<option value=${a.id} ?selected=${f.from === a.id}>${a.name}</option>`)}
    </select></label>
    <p class="gm-note">${t('Возьмите похожую: скопируются карточка, цель и анимация. Дальше поменяйте название, цвет и числа. «Из файла…» берёт способность другой кампании: файл отдаёт «Скачать файл» в её карточке.')}</p>
    <div class="ab-actions">
      <button class="btn accent" type="submit" ?disabled=${off}>${f.sending ? t('Создаю…') : t('Создать')}</button>
      ${fileButton(t('Из файла…'), off, '.json,application/json', d.createFromFile)}
      <button class="btn" type="button" ?disabled=${f.sending} @click=${() => d.setMaking(null)}>${t('Отмена')}</button>
    </div>
  </form>`;
}

/** The drawn icon, or the glyph on the icon colour for a file without an emblem. */
export function glyph(icon: AbilityIcon, size: number): Tpl {
  return drawnIcon(icon, size) ?? html`<span class="ab-glyph" style=${`background:${safeColor(icon.color)};width:${size}px;height:${size}px`}>${icon.glyph}</span>`;
}

function card(d: GalleryDeps, e: AbilityEntry): Tpl {
  const a = e.ability;
  if (a === null) {
    const first = e.problems[0] ? problemRow(e.problems[0]) : null;
    return html`<li><button type="button" class="ab-card broken" @click=${() => d.open(e.id)}>
      <span class="ab-glyph empty">!</span>
      <span class="ab-card-text">
        <span class="ab-card-name">${e.file}</span>
        <span class="ab-card-line">${t('Рабочей версии нет')}</span>
        ${first?.first ? html`<span class="ab-card-issue">${first.dev ? html`<b>${t('Для разработчика:')}</b> ` : nothing}<code>${first.first}</code></span>` : nothing}
      </span>
    </button></li>`;
  }
  const holders = d.holders(e.id);
  return html`<li><button type="button" class="ab-card ${e.broken ? 'broken' : ''}" @click=${() => d.open(e.id)}>
    ${glyph(a.icon, 34)}
    <span class="ab-card-text">
      <span class="ab-card-name">${a.name}${d.dirty(e.id) ? html`<i class="ab-dot" title=${t('Есть несохранённые правки')}></i>` : nothing}</span>
      <span class="ab-card-line">${[a.cost, describeTarget(a.target, a.range, a.roll?.near), t`${fmtNum(d.duration(a))} с`].filter((s) => s !== '').join(' · ')}</span>
      <span class="ab-badges">
        <span class="ab-badge ${a.effective}">${STATUS_LABELS[a.effective]}</span>
        ${e.openRemarks ? html`<span class="ab-badge remarks">${t`замечаний: ${e.openRemarks}`}</span>` : nothing}
        ${e.broken ? html`<span class="ab-badge bad">${t('ошибка в файле')}</span>` : nothing}
      </span>
      ${holders.length ? html`<span class="ab-card-holders">${holders.join(', ')}</span>` : nothing}
    </span>
  </button></li>`;
}

export function galleryView(d: GalleryDeps): Tpl {
  const counts = filterCounts(d.entries);
  const list = filterEntries(d.entries, d.query, d.filter);
  return html`<div class="ab-gallery">
    <div class="ab-gallery-top">
      <input class="inp ab-search" type="search" placeholder=${t('Поиск: название, стоимость, источник')} .value=${d.query}
        @input=${(e: Event) => d.setQuery((e.target as HTMLInputElement).value)}>
      <button type="button" class="btn ab-catalog-open" title=${t('Все способности карточками со значками и показом на болванках')}
        @click=${() => d.openCatalog()}>${t('Каталог')}</button>
      <button type="button" class="btn" aria-expanded=${d.kits.open ? 'true' : 'false'} title=${t('Готовые наборы способностей и вещей, которые лежат рядом со столом')}
        @click=${() => d.kits.toggle()}>${t('Наборы')}</button>
      <button type="button" class="btn" aria-expanded=${d.making ? 'true' : 'false'} @click=${() => d.setMaking(d.making ? null : { name: '', from: null, sending: false })}>${t('Новая')}</button>
    </div>
    ${d.making ? newForm(d, d.making) : nothing}
    ${d.kits.open ? html`<section class="gm-item" aria-label=${t('Наборы')}>${d.kits.template()}</section>` : nothing}
    <div class="ab-chips">${FILTERS.map((f) => html`<button type="button" class="gm-flag" aria-pressed=${d.filter === f ? 'true' : 'false'}
      ?disabled=${f !== 'all' && counts[f] === 0 && d.filter !== f} @click=${() => d.setFilter(f)}>${FILTER_LABELS[f]} ${counts[f]}</button>`)}</div>
    ${d.entries.length === 0
      ? html`<p class="gm-empty">${t('Способностей пока нет. Сделайте первую кнопкой «Новая». Файлы лежат в campaign/abilities/, новый файл тоже появится здесь сам.')}</p>`
      : list.length === 0
        ? html`<p class="gm-empty">${t('Ничего не нашлось.')}</p>`
        : html`<ul class="ab-cards">${repeat(list, (e) => e.id, (e) => card(d, e))}</ul>`}
  </div>`;
}
