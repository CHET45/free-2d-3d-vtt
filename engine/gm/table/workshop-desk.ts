// «Архивы мастерской» of the section «Фигурки», between the figurines and the characters: an archive a player sent back is looked at and accepted, a
// character's archive is given out, and the players' things for «Созидание» wait here for the GM (server/desk-http.ts).

import { html, nothing } from 'lit-html';
import { knownAbilities, usesAbility } from '../../../shared/item-abilities.ts';
import { plural } from '../../../shared/objects/rules.ts';
import type { ThingDraft, WorkshopLook } from '../../../shared/protocol.ts';
import type { Table } from '../../table/table.ts';
import { twoStep } from '../../table/ui/parts.ts';
import { mountView, type Tpl, type View } from '../../table/ui/view.ts';
import type { GmTab } from '../console.ts';
import { fileButton } from '../picture-file.ts';
import { heard, t } from '../../../shared/i18n.ts';
import { said } from '../said.ts';

interface Answer { error?: string; look?: WorkshopLook; name?: string; things?: ThingDraft[] }

const ACTIONS = { update: t('изменится'), new: t('новая'), fork: t('копия для этого персонажа, у других останется прежняя') };

async function ask(at: string, init?: RequestInit): Promise<Answer & { ok: boolean }> {
  try {
    const res = await fetch(`/gm/api/workshop/${at}`, init ?? { cache: 'no-store' });
    const body = (await res.json().catch(() => ({}))) as Answer;
    return { ...body, ok: res.ok, ...(res.ok ? {} : { error: said(body.error, res.status) }) };
  } catch {
    return { ok: false, error: t('Сервер не ответил. Проверьте, что он запущен, и попробуйте ещё раз.') };
  }
}

export function mountWorkshopDesk(host: HTMLElement, table: Table, tab: Pick<GmTab, 'onShow'>): View {
  const { store } = table;
  let file: File | null = null;
  let look: WorkshopLook | null = null;
  /** «Взять хиты и счётчики из архива». */
  let hp = false;
  let things: ThingDraft[] = [];
  let busy = '';
  let error = '';
  let done = '';
  let give = '';

  /** One request at a time; `what` is said meanwhile. */
  async function run(what: string, job: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = what;
    error = done = '';
    view.refresh();
    await job();
    busy = '';
    view.refresh();
  }
  const query = (): string => `hp=${hp ? 1 : 0}`;
  const close = (): void => {
    file = look = null;
    hp = false;
    error = '';
  };
  const read = (f: File): Promise<void> => run(t('Читаю архив…'), async () => {
    file = f;
    const a = await ask(`read?${query()}`, { method: 'POST', body: f });
    look = a.look ?? null;
    if (!a.ok) error = a.error ?? '';
  });
  const accept = (): Promise<void> => run(t('Записываю…'), async () => {
    if (!file || !look) return;
    const a = await ask(`accept?${query()}&seen=${look.seen}`, { method: 'POST', body: file });
    if (!a.ok) {
      error = a.error ?? '';
      look = a.look ?? look;
      return;
    }
    const { fresh, name } = look;
    close();
    done = fresh ? t`«${name}» теперь в кампании. Отдайте персонажа игроку: «⋯» → «Назначить игроку…».` : t`«${name}»: архив принят. Прежний лист остался в резервных копиях.`;
    await loadThings();
  });
  async function loadThings(): Promise<void> {
    const a = await ask('things');
    if (a.ok) things = a.things ?? [];
  }
  const judge = (one: ThingDraft, at: 'thing' | 'thing/reject'): Promise<void> => run(t('Записываю…'), async () => {
    const a = await ask(at, { method: 'POST', body: JSON.stringify({ id: one.id, dc: one.dc, defects: one.defects }) });
    if (!a.ok) {
      error = a.error ?? '';
      return;
    }
    things = a.things ?? [];
    done = at === 'thing' ? t`Вещь «${one.name}» теперь в каталоге Созидания.` : t`Вещь «${one.name}» отклонена, файл остался в резервных копиях.`;
  });

  /** «Хиты и счётчики: изменено»: the member of the sheet, then what became of it. */
  const change = (l: string): string => {
    const at = l.indexOf(': ');
    const whole = heard(l);
    return whole !== l || at < 0 ? whole : `${heard(l.slice(0, at))}: ${heard(l.slice(at + 2))}`;
  };
  const lines = (title: string, items: string[]): Tpl | typeof nothing => (items.length ? html`<div><b>${title}</b><ul class="gm-desk-list">${items.map((l) => html`<li>${change(l)}</li>`)}</ul></div>` : nothing);

  function lookCard(l: WorkshopLook): Tpl {
    return html`<div class="gm-item" role="group" aria-label=${t('Что поменяет архив')}>
      <div class="gm-item-t"><b>${l.name}</b><span>${l.fresh ? t('новый персонаж') : l.owner ? t`игрок: ${l.owner}` : t('свободен')}</span></div>
      ${l.dirty ? nothing : html`<p class="gm-note">${t('В архиве то же, что в кампании. Принимать нечего.')}</p>`}
      ${lines(t('Лист'), l.changes)}
      ${lines(t('Способности'), l.abilities.map((a) => `${a.name}: ${ACTIONS[a.action]}`))}
      ${lines(t('Вещи для Созидания, на вашу проверку'), l.things)}
      ${l.files ? html`<p class="gm-note">${t`Новых картинок и моделей: ${l.files}.`}</p>` : nothing}
      ${lines(t('Предупреждения'), l.warnings)}
      ${l.fresh ? nothing : html`<label class="gm-check"><input type="checkbox" .checked=${hp} ?disabled=${busy !== ''} @change=${(e: Event) => {
        hp = (e.target as HTMLInputElement).checked;
        if (file) void read(file);
      }}>${t('Взять из архива хиты, счётчики и состояния')}</label>`}
      <div class="gm-scenes-line">
        ${l.dirty ? html`<button class="btn primary" type="button" ?disabled=${busy !== ''} @click=${() => void accept()}>${t('Принять')}</button>` : nothing}
        <button class="btn" type="button" ?disabled=${busy !== ''} @click=${() => { close(); view.refresh(); }}>${l.dirty ? t('Отмена') : t('Закрыть')}</button>
      </div>
    </div>`;
  }

  function thingCard(one: ThingDraft): Tpl {
    return html`<li class="gm-item">
      <div class="gm-item-t"><b>${one.name}</b><span>${one.from ? t`прислал: ${one.from}` : ''}</span></div>
      <p class="gm-note">${one.facts.split('\n').map(heard).join(', ')}${one.replaces ? t`. Заменит в каталоге «${one.replaces}»` : ''}</p>
      ${one.note ? html`<p class="gm-note">${one.note}</p>` : nothing}
      <div class="gm-scenes-line">
        <label class="gm-field"><span>${t('Сл быстрого создания')}</span><input class="inp" type="number" min="1" max="40" .value=${one.dc === null ? '' : String(one.dc)} ?disabled=${busy !== ''}
          @input=${(e: Event) => { const n = (e.target as HTMLInputElement).valueAsNumber; one.dc = Number.isInteger(n) ? n : null; }}></label>
        <label class="gm-field"><span>${t('Таблица дефектов')}</span><input class="inp" type="text" .value=${one.defects} ?disabled=${busy !== ''}
          @input=${(e: Event) => { one.defects = (e.target as HTMLInputElement).value; }}></label>
      </div>
      ${one.check ? html`<p class="gm-note">${t('Ступень III и выше: без Сл быстрое создание пройдёт без проверки.')}</p>` : nothing}
      <div class="gm-scenes-line">
        <button class="btn primary" type="button" ?disabled=${busy !== ''} @click=${() => void judge(one, 'thing')}>${t('Принять в каталог')}</button>
        ${twoStep(t('Отклонить'), t('Точно отклонить?'), () => void judge(one, 'thing/reject'), { cls: 'gm-danger', disabled: busy !== '' })}
      </div>
    </li>`;
  }

  const view = mountView(host, store, ['chars', 'abilities', 'phase'], () => {
    const chars = store.chars().filter((c) => c.kind === 'pc');
    const chosen = chars.find((c) => c.id === give) ?? chars[0];
    const secret = (id: string): boolean => { const a = store.ability(id); return a !== undefined && 'castBy' in a && a.castBy === 'gm'; };
    const sheet = chosen && chosen.view !== 'card' ? chosen : null;
    const whole = sheet !== null && store.abilities().some((a) => secret(a.id) && usesAbility(sheet, a.id));
    const byItem = sheet !== null && knownAbilities(sheet).some((id) => !sheet.abilities.includes(id) && !secret(id));
    const waits = things.length ? plural(things.length, [t`${things.length} вещь ждёт проверки`, t`${things.length} вещи ждут проверки`, t`${things.length} вещей ждут проверки`]) : '';
    return html`<details class="gm-item gm-desk"><summary><b>${t('Архивы мастерской')}</b>${waits ? html` <span class="sh-chip">${waits}</span>` : nothing}</summary>
      <p class="gm-note">${t('Игрок правит персонажа в мастерской без сервера и присылает вам файл .character.zip. Сначала вы увидите, что поменяется.')}</p>
      ${look ? lookCard(look) : html`<div class="gm-scenes-line">${fileButton(t('Принять архив…'), busy !== '', '.zip,.json,application/zip,application/json', (f) => void read(f))}</div>`}
      ${busy ? html`<p class="gm-note" role="status">${busy}</p>` : nothing}
      ${error ? html`<p class="gm-play-error gm-desk-error" role="alert">${error}</p>` : nothing}
      ${done ? html`<p class="gm-note" role="status">${done}</p>` : nothing}
      ${chosen ? html`<div class="gm-scenes-line"><label class="gm-field"><span>${t('Выдать архив игроку')}</span>
        <select class="inp" @change=${(e: Event) => { give = (e.target as HTMLSelectElement).value; view.refresh(); }}>
          ${chars.map((c) => html`<option value=${c.id} ?selected=${c.id === chosen.id}>${c.name}</option>`)}</select></label>
        <a class="btn" href=${`/gm/api/workshop/file/${chosen.id}`} download=${`${chosen.id}.character.zip`}>${t('Скачать')}</a>
        ${whole ? html`<a class="btn" href=${`/gm/api/workshop/file/${chosen.id}?whole=1`} download=${`${chosen.id}.gm.character.zip`}>${t('Полный, для вас')}</a>` : nothing}</div>` : nothing}
      ${whole ? html`<p class="gm-note">${t('Способностей, которые применяет только ведущий, в архиве для игрока нет. Когда архив вернётся, они останутся на месте. «Полный, для вас» их везёт в другую кампанию: игроку его не отдавайте.')}</p>` : nothing}
      ${byItem ? html`<p class="gm-note">${t('Персонажу даёт способность его предмет. Такой архив откроет мастерская не старее этой версии стола. Старая ответит «на этот ресурс нет ссылки»: пусть игрок обновит страницу мастерской.')}</p>` : nothing}
      ${things.length ? html`<b>${t('Вещи игроков для Созидания')}</b><ul class="gm-desk-things">${things.map(thingCard)}</ul>` : nothing}
    </details>`;
  });
  tab.onShow(() => void loadThings().then(() => view.refresh()));
  return view;
}
