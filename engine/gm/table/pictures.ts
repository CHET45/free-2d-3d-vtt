// The pictures of the campaign (server/pictures.ts): «Картинки» of the section «Настройки» — what is uploaded, who uses
// it, and the bin a removed one waits in — and the choice «Из загруженных…» of every place that takes a picture.

import { html, nothing, render } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { CampaignPicture, PicturesLook, PictureUse, RemovedPicture } from '../../../shared/protocol.ts';
import type { Table, TableSlots } from '../../table/table.ts';
import { twoStep } from '../../table/ui/parts.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { sizeText } from './storage.ts';
import { locale, t } from '../../../shared/i18n.ts';
import { starter } from '../../../shared/starter.ts';
import { said } from '../said.ts';

/** So many are drawn at once: each is the picture itself, there are no small copies of them. */
const PAGE = 36;
const DAY = 86_400_000;

type Answer = { ok: true; look: PicturesLook } | { ok: false; error: string };

async function ask(at = '', body?: object): Promise<Answer> {
  try {
    const res = await fetch(`/gm/api/pictures${at}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    const data = starter.fill((await res.json().catch(() => ({}))) as PicturesLook & { error?: string });
    // the sounds have a section of their own (sound-tab.ts); only the bin is one
    return res.ok ? { ok: true, look: { ...data, items: data.items.filter((p) => !p.sound) } } : { ok: false, error: said(data.error, res.status) };
  } catch {
    return { ok: false, error: t('Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.') };
  }
}

const USE: Record<PictureUse['what'], (name: string) => string> = {
  char: (n) => t`персонаж ${n}`, ability: (n) => t`способность «${n}»`, thing: (n) => t`вещь «${n}»`, scene: (n) => t`сцена «${n}»`,
  shown: () => t('показ игрокам: полка в журнале или колода'), other: () => t('настройки стола'), record: () => t('запись сессии'), copy: () => t('резервная копия'),
};
export const inPlay = (p: CampaignPicture): boolean => p.uses.some((u) => u.what !== 'copy' && u.what !== 'record');

/** «Персонаж Рин, сцена «Двор»». */
export function usesText(p: CampaignPicture): string {
  const live = p.uses.filter((u) => u.what !== 'copy' && u.what !== 'record');
  const text = (live.length ? live : p.uses).map((u) => USE[u.what](u.name)).join(', ');
  if (text === '') return t('Нигде не используется');
  return live.length ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : t`Сейчас нигде. Её помнит ${text}`;
}

/** Every word of the search is met in the name or in who uses it. */
export function matching(items: readonly CampaignPicture[], query: string): CampaignPicture[] {
  const words = query.toLocaleLowerCase('ru').split(/\s+/).filter(Boolean);
  return items.filter((p) => {
    const text = `${p.name} ${usesText(p)}`.toLocaleLowerCase('ru');
    return words.every((w) => text.includes(w));
  });
}

const when = (ms: number): string => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
const facts = (p: CampaignPicture): string => [p.w && p.h ? `${p.w} × ${p.h}` : '', sizeText(p.bytes), when(p.at)].filter(Boolean).join(' · ');
const keyOf = (p: { id: string; scene: string | null }): string => `${p.scene ?? ''}/${p.id}`;
const which = ({ id, scene }: { id: string; scene: string | null }): object => ({ id, scene });
const search = (value: string, set: (v: string) => void): Tpl => html`<input class="inp" type="search" placeholder=${t('Поиск: имя, персонаж, сцена')} aria-label=${t('Поиск картинки')} .value=${value}
  @input=${(e: Event) => set((e.currentTarget as HTMLInputElement).value)}>`;

export function mountPictures(host: HTMLElement): void {
  let look: PicturesLook | null = null;
  let query = '';
  let idleOnly = false;
  let shown = PAGE;
  let busy = false;
  let error = '';
  let done = '';

  async function run(at?: string, body?: object, said = ''): Promise<void> {
    if (busy) return;
    busy = true;
    error = done = '';
    paint();
    const res = await ask(at, body);
    busy = false;
    if (res.ok) {
      look = res.look;
      done = said;
    } else error = res.error;
    paint();
  }

  const row = (p: CampaignPicture): Tpl => html`<li>
    <a href=${p.url} target="_blank" rel="noopener" title=${t('Открыть целиком')}><img src=${p.url} alt="" loading="lazy" decoding="async"></a>
    <span class="gm-picture"><b>${p.name}</b><span class="gm-note">${facts(p)}</span><span class="gm-note">${usesText(p)}</span></span>
    ${inPlay(p) ? nothing : twoStep(t('Убрать'), t('В корзину?'), () => void run('/remove', which(p), t`Убрано в корзину: ${p.name}.`), { disabled: busy })}</li>`;
  const gone = (p: RemovedPicture): Tpl => html`<li>
    ${p.sound ? html`<span class="gm-bin-sound" aria-hidden="true">♪</span>` : html`<img src=${p.url} alt="" loading="lazy" decoding="async">`}
    <span class="gm-picture"><b>${p.name}</b><span class="gm-note">${p.sound ? t('Звук, убран') : t('Убрана')} ${when(p.at)}, ${sizeText(p.bytes)}</span></span>
    <button class="btn" type="button" ?disabled=${busy} @click=${() => void run('/restore', which(p), t`Возвращено: ${p.name}.`)}>${t('Вернуть')}</button></li>`;

  function body(l: PicturesLook): Tpl {
    const list = matching(l.items, query).filter((p) => !idleOnly || !inPlay(p));
    const old = l.bin.filter((p) => p.at < Date.now() - l.days * DAY).length;
    return html`${search(query, (v) => { query = v; shown = PAGE; paint(); })}
      <label class="gm-check"><input type="checkbox" .checked=${idleOnly} @change=${(e: Event) => { idleOnly = (e.currentTarget as HTMLInputElement).checked; shown = PAGE; paint(); }}>${t('Только те, что сейчас нигде не стоят')}</label>
      ${list.length === 0 ? html`<p class="gm-empty">${l.items.length === 0 ? t('Картинок в кампании пока нет.') : t('Таких картинок нет.')}</p>`
        : html`<ul class="gm-pictures">${repeat(list.slice(0, shown), keyOf, row)}</ul>`}
      ${list.length > shown ? html`<div><button class="btn" type="button" @click=${() => { shown += PAGE; paint(); }}>${t`Показать ещё (${list.length - shown})`}</button></div>` : nothing}
      ${l.bin.length === 0 ? nothing : html`<details class="gm-pictures-bin"><summary>${t`Корзина: ${l.bin.length}`}</summary>
        <ul class="gm-pictures">${repeat(l.bin, keyOf, gone)}</ul>
        ${old ? html`<div>${twoStep(t`Очистить старые (${old})`, t('Точно? Вернуть будет нельзя'), () => void run('/purge', {}, t('Старое убрано насовсем.')), { cls: 'danger', disabled: busy })}</div>`
          : html`<p class="gm-note">${t`Убрать насовсем можно через ${l.days} дней: кнопка появится здесь.`}</p>`}</details>`}`;
  }

  function paint(): void {
    render(html`<details class="gm-item gm-storage-block" @toggle=${(e: Event) => {
      // the list of the bin inside opens with an event of its own
      if (e.target === e.currentTarget && (e.currentTarget as HTMLDetailsElement).open) void run();
    }}>
      <summary><b>${t('Картинки кампании')}</b></summary>
      ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
      ${done ? html`<p class="gm-note" role="status">${done}</p>` : nothing}
      ${look ? body(look) : busy ? html`<p class="gm-empty">${t('Загружаю список…')}</p>` : nothing}
    </details>`, host);
  }
  paint();
}

/** The maps of the scenes are all called `map.webp`: under a map stands the name of its scene. */
const caption = (p: CampaignPicture): string => (p.scene === null ? p.name : p.uses.find((u) => u.what === 'scene')?.name ?? t`${p.scene}, прежняя`);

/** «Из загруженных…»: the pictures by a button, in a popover of the shell; a press on one chooses it. */
export function pictureChoice(table: Table): NonNullable<TableSlots['choosePicture']> {
  return (at, picked, maps = false) => {
    const { pop } = table.ctx.ui.shell;
    if (pop.isOpen(at)) return pop.close();
    let look: Answer | null = null;
    let query = '';
    let shown = PAGE;
    const draw = (): void => { if (pop.isOpen(at)) pop.refresh(); };
    const list = (l: PicturesLook): Tpl => {
      // for a map the maps come first
      const offered = maps ? [...l.items.filter((p) => p.scene !== null), ...l.items.filter((p) => p.scene === null)] : l.items.filter((p) => p.scene === null);
      const found = matching(offered, query);
      return html`${search(query, (v) => { query = v; shown = PAGE; draw(); })}
        ${found.length === 0 ? html`<p class="gm-empty">${query ? t('Таких картинок нет.') : t('Загруженных картинок пока нет.')}</p>`
          : html`<div class="gm-choice">${repeat(found.slice(0, shown), keyOf, (p) => html`<button type="button" title=${`${p.name}. ${usesText(p)}`} @click=${() => { pop.close(); picked(p); }}>
              <img src=${p.url} alt="" loading="lazy" decoding="async"><span>${caption(p)}</span></button>`)}</div>`}
        ${found.length > shown ? html`<button class="btn" type="button" @click=${() => { shown += PAGE; draw(); }}>${t`Показать ещё (${found.length - shown})`}</button>` : nothing}`;
    };
    pop.open(at, () => html`<div class="gm-choice-box"><h6>${t('ИЗ ЗАГРУЖЕННЫХ')}</h6>
      ${look === null ? html`<p class="gm-empty">${t('Загружаю список…')}</p>` : look.ok ? list(look.look) : html`<p class="gm-play-error" role="alert">${look.error}</p>`}</div>`,
    { label: t('Загруженные картинки'), width: 380, padding: 12 });
    void ask().then((a) => { look = a; draw(); });
  };
}
