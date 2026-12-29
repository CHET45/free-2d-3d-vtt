// «Архивы мастерской» of the section «Фигурки», between the figurines and the characters: an archive a player sent back is looked at and accepted, a
// character's archive is given out, and the players' things for «Созидание» wait here for the GM (server/desk-http.ts).

import { html, nothing } from 'lit-html';
import { characterArchiveName } from '../../../shared/file-name.ts';
import { knownAbilities, usesAbility } from '../../../shared/item-abilities.ts';
import { plural } from '../../../shared/objects/rules.ts';
import type { ThingDraft } from '../../../shared/protocol.ts';
import type { Table } from '../../table/table.ts';
import { twoStep } from '../../table/ui/parts.ts';
import { mountView, type Tpl, type View } from '../../table/ui/view.ts';
import type { CharView } from '../../../shared/view.ts';
import type { GmTab } from '../console.ts';
import { archiveLook, askDesk } from './archive-look.ts';
import { fileButton } from '../picture-file.ts';
import { heard, t } from '../../../shared/i18n.ts';

/** The workshop of the program itself (server/workshop-page.ts), with a character of the campaign open in it. */
const PAGE = '/gm/workshop/';
/** A row of a character's «⋯» on the page of a table: the sandbox of the workshop shows the same list and has no such row. */
export const workshopRow = (c: CharView): Tpl | typeof nothing =>
  (c.kind === 'pc' ? html`<a class="btn" href=${`${PAGE}?char=${c.id}`} target="_blank" rel="noopener">${t('Править в мастерской')}</a>` : nothing);

export function mountWorkshopDesk(host: HTMLElement, table: Table, tab: Pick<GmTab, 'onShow'>): View {
  const { store } = table;
  let things: ThingDraft[] = [];
  let give = '';
  const desk = archiveLook({ refresh: () => view.refresh(), accepted: loadThings, free: (id) => store.char(id)?.owner === null });

  async function loadThings(): Promise<void> {
    const a = await askDesk('things');
    if (a.ok) things = a.things ?? [];
  }
  const judge = (one: ThingDraft, at: 'thing' | 'thing/reject'): Promise<void> => desk.run(t('Записываю…'), async () => {
    const a = await askDesk(at, { method: 'POST', body: JSON.stringify({ id: one.id, dc: one.dc, defects: one.defects }) });
    if (!a.ok) {
      desk.error = a.error ?? '';
      return;
    }
    things = a.things ?? [];
    desk.done = at === 'thing' ? t`Вещь «${one.name}» теперь в каталоге Созидания.` : t`Вещь «${one.name}» отклонена, файл остался в резервных копиях.`;
  });

  function thingCard(one: ThingDraft): Tpl {
    return html`<li class="gm-item">
      <div class="gm-item-t"><b>${one.name}</b><span>${one.from ? t`прислал: ${one.from}` : ''}</span></div>
      <p class="gm-note">${one.facts.split('\n').map(heard).join(', ')}${one.replaces ? t`. Заменит в каталоге «${one.replaces}»` : ''}</p>
      ${one.note ? html`<p class="gm-note">${one.note}</p>` : nothing}
      <div class="gm-scenes-line">
        <label class="gm-field"><span>${t('Сл быстрого создания')}</span><input class="inp" type="number" min="1" max="40" .value=${one.dc === null ? '' : String(one.dc)} ?disabled=${desk.busy() !== ''}
          @input=${(e: Event) => { const n = (e.target as HTMLInputElement).valueAsNumber; one.dc = Number.isInteger(n) ? n : null; }}></label>
        <label class="gm-field"><span>${t('Таблица дефектов')}</span><input class="inp" type="text" .value=${one.defects} ?disabled=${desk.busy() !== ''}
          @input=${(e: Event) => { one.defects = (e.target as HTMLInputElement).value; }}></label>
      </div>
      ${one.check ? html`<p class="gm-note">${t('Ступень III и выше: без Сл быстрое создание пройдёт без проверки.')}</p>` : nothing}
      <div class="gm-scenes-line">
        <button class="btn primary" type="button" ?disabled=${desk.busy() !== ''} @click=${() => void judge(one, 'thing')}>${t('Принять в каталог')}</button>
        ${twoStep(t('Отклонить'), t('Точно отклонить?'), () => void judge(one, 'thing/reject'), { cls: 'gm-danger', disabled: desk.busy() !== '' })}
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
      ${desk.card() ?? html`<div class="gm-scenes-line"><a class="btn" href=${PAGE} target="_blank" rel="noopener">${t('Открыть мастерскую')}</a>
        ${fileButton(t('Принять архив…'), desk.busy() !== '', '.zip,.json,application/zip,application/json', (f) => void desk.read(f))}</div>`}
      ${desk.told()}
      ${chosen ? html`<div class="gm-scenes-line"><label class="gm-field"><span>${t('Выдать архив игроку')}</span>
        <select class="inp" @change=${(e: Event) => { give = (e.target as HTMLSelectElement).value; view.refresh(); }}>
          ${chars.map((c) => html`<option value=${c.id} ?selected=${c.id === chosen.id}>${c.name}</option>`)}</select></label>
        <a class="btn" href=${`/gm/api/workshop/file/${chosen.id}`} download=${characterArchiveName(chosen.name, chosen.id)}>${t('Скачать')}</a>
        ${whole ? html`<a class="btn" href=${`/gm/api/workshop/file/${chosen.id}?whole=1`} download=${characterArchiveName(chosen.name, chosen.id, true)}>${t('Полный, для вас')}</a>` : nothing}</div>` : nothing}
      ${whole ? html`<p class="gm-note">${t('Способностей, которые применяет только ведущий, в архиве для игрока нет. Когда архив вернётся, они останутся на месте. «Полный, для вас» их везёт в другую кампанию: игроку его не отдавайте.')}</p>` : nothing}
      ${byItem ? html`<p class="gm-note">${t('Персонажу даёт способность его предмет. Такой архив откроет мастерская не старее этой версии стола. Старая ответит «на этот ресурс нет ссылки»: пусть игрок обновит страницу мастерской.')}</p>` : nothing}
      ${things.length ? html`<b>${t('Вещи игроков для Созидания')}</b><ul class="gm-desk-things">${things.map(thingCard)}</ul>` : nothing}
    </details>`;
  });
  tab.onShow(() => void loadThings().then(() => view.refresh()));
  return view;
}
