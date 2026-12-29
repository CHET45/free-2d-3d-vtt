// «Копия кампании» (server/campaign-archive.ts), «Кампания из архива» (open-archive.ts) and «Место на диске» of the section «Настройки»: what the campaign takes
// and what may be thrown away. The server counts when the block is opened and looks once more before it removes anything
// (server/storage.ts).

import { html, nothing, render } from 'lit-html';
import { plural } from '../../../shared/objects/rules.ts';
import type { ArchiveCheck, CampaignPlace, StorageAmount, StorageLook } from '../../../shared/protocol.ts';
import { twoStep } from '../../table/ui/parts.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { locale, t } from '../../../shared/i18n.ts';
import { said } from '../said.ts';
import { archiveOpener } from './open-archive.ts';

/** «12 КБ», «3,4 МБ», «1,2 ГБ». */
export function sizeText(bytes: number): string {
  const [n, unit] = bytes >= 1e9 ? [bytes / 1e9, t('ГБ')] : bytes >= 1e6 ? [bytes / 1e6, t('МБ')] : [bytes / 1e3, t('КБ')];
  return `${n.toLocaleString(locale(), { maximumFractionDigits: n < 10 && bytes >= 1e6 ? 1 : 0 })} ${unit}`;
}
const files = (n: number): string => plural(n, [t`${n} файл`, t`${n} файла`, t`${n} файлов`]);
const pictures = (n: number): string => plural(n, [t`${n} картинка`, t`${n} картинки`, t`${n} картинок`]);
const scenes = (n: number): string => plural(n, [t`${n} сцена`, t`${n} сцены`, t`${n} сцен`]);
const sessions = (n: number): string => plural(n, [t`${n} запись`, t`${n} записи`, t`${n} записей`]);

export function mountStorage(host: HTMLElement): void {
  let look: StorageLook | null = null;
  let busy = false;
  let error = '';
  let done = '';

  async function ask(at = ''): Promise<void> {
    if (busy) return;
    busy = true;
    error = done = '';
    paint();
    // the search for unused pictures reads every file of the campaign: the sizes stand before it ends
    if (at === '' && look === null) {
      const sizes = await fetch('/gm/api/storage/sizes', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as StorageLook | null;
      if (sizes !== null) look = sizes;
      paint();
    }
    try {
      const res = await fetch(`/gm/api/storage${at}`, at ? { method: 'POST' } : { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as { error?: string; look?: StorageLook; files?: number };
      if (!res.ok) error = said(body.error, res.status);
      else {
        look = at ? body.look ?? null : (body as unknown as StorageLook);
        const n = body.files ?? 0;
        done = at === '/pictures' ? t`Убрано в корзину: ${pictures(n)}. Вернуть можно в «Картинках кампании».` : at === '/scenes' ? t`Убрано: ${scenes(n)}.` : at === '/records' ? t`Убрано: ${sessions(n)}.` : '';
      }
    } catch {
      error = t('Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.');
    }
    busy = false;
    paint();
  }

  let place: CampaignPlace | null = null;
  /** Said unasked: whoever updates or changes the computer looks for it here. */
  async function where(): Promise<void> {
    try {
      const res = await fetch('/gm/api/campaign?where', { cache: 'no-store' });
      if (!res.ok) return;
      place = (await res.json()) as CampaignPlace;
      paint();
    } catch {
      // the block says the rest without it
    }
  }

  let archive = '';
  let archiveError = '';
  let checking = false;
  /** Asked first: a refusal of a download itself nobody would read. */
  async function download(): Promise<void> {
    checking = true;
    archive = archiveError = '';
    paint();
    try {
      const res = await fetch('/gm/api/campaign?check', { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as Partial<ArchiveCheck> & { error?: string };
      if (!res.ok) archiveError = said(body.error, res.status);
      else {
        archive = t`Скачивается: ${files(body.files ?? 0)}, около ${sizeText(body.bytes ?? 0)}. Если файл вышел заметно меньше, загрузка оборвалась: скачайте ещё раз.`;
        const a = document.createElement('a');
        a.href = '/gm/api/campaign';
        a.download = '';
        a.click();
      }
    } catch {
      archiveError = t('Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.');
    }
    checking = false;
    paint();
  }

  const opener = archiveOpener(() => paint(), sizeText);

  const row = (name: string, a: StorageAmount, count: (n: number) => string): Tpl => html`<li><span>${name}</span><span>${count(a.files)}</span><b>${sizeText(a.bytes)}</b></li>`;

  function body(l: StorageLook): Tpl {
    const removed = { files: l.removed.length, bytes: l.removed.reduce((n, s) => n + s.bytes, 0) };
    return html`<ul class="gm-storage">
        ${row(t('Картинки'), l.pictures, files)}
        ${row(t('Модели'), l.models, files)}
        ${row(t('Музыка и фон'), l.sounds, files)}
        ${row(t('Корзина картинок и звуков'), l.bin, files)}
        ${row(t('Резервные копии'), l.copies, files)}
        ${row(t('Удалённые сцены'), removed, scenes)}
        ${l.records ? row(t('Записи сессий'), { files: l.records.sessions, bytes: l.records.bytes }, sessions) : nothing}
      </ul>
      ${l.searching ? (error ? nothing : html`<p class="gm-note" role="status">${t('Ищу ненужные картинки: просматриваю все файлы кампании…')}</p>`)
        : l.unused.files ? html`<p class="gm-note">${t`Не нужны: ${pictures(l.unused.files)}, ${sizeText(l.unused.bytes)}. Их нет ни у персонажей, ни у вещей, ни на картах, ни в резервных копиях.`}</p>
        <div>${twoStep(t('Убрать ненужные картинки'), t`Точно? ${pictures(l.unused.files)} в корзину`, () => void ask('/pictures'), { cls: 'danger', disabled: busy })}</div>`
        : html`<p class="gm-note">${t('Ненужных картинок нет. Загруженные за последние сутки не считаются: они могут понадобиться.')}</p>`}
      ${l.old.files ? html`<p class="gm-note">${t`Удалены больше ${l.days} дней назад: ${l.removed.length === l.old.files ? t('все ') : ''}${scenes(l.old.files)}, ${sizeText(l.old.bytes)}.`}</p>
        <div>${twoStep(t('Очистить старые удалённые сцены'), t`Точно? ${scenes(l.old.files)} с фигурками и вещами, вернуть будет нельзя`, () => void ask('/scenes'), { cls: 'danger', disabled: busy })}</div>`
        : removed.files ? html`<p class="gm-note">${t`Удалённую сцену можно вернуть в разделе «Сцены». Очистить её здесь можно через ${l.days} дней после удаления.`}</p>` : nothing}
      ${l.oldRecords?.sessions ? html`<p class="gm-note">${t`Старше последних ${l.keepRecords ?? 0}: ${sessions(l.oldRecords.sessions)}, ${sizeText(l.oldRecords.bytes)}. Последние записи и та, что идёт сейчас, остаются.`}</p>
        <div>${twoStep(t('Убрать старые записи сессий'), t`Точно? ${sessions(l.oldRecords.sessions)}: они уйдут из списка записей и через ${l.days} дней будут удалены насовсем`, () => void ask('/records'), { cls: 'danger', disabled: busy })}</div>` : nothing}`;
  }

  function paint(): void {
    render(html`<div class="gm-item"><b>${t('Копия кампании')}</b>
      <p class="gm-note">${t('Персонажи, способности, картинки, ваши 2D-сцены с расстановкой и записи сессий одним архивом. Внутри лежит памятка, как открыть его на другом компьютере. Личных ссылок игроков в архиве нет.')}</p>
      ${place ? html`<p class="gm-note">${t('Папка кампании на компьютере стола:')} <span class="gm-path">${place.folder}</span></p>
      <p class="gm-note">${place.apart ? t('Она отдельно от программы: при обновлении папку программы можно заменить целиком. Свои 3D-сцены, если они есть, сначала скопируйте в новую.')
        : t('Она внутри папки программы: не удаляйте ту при обновлении.')}</p>` : nothing}
      <div><button class="btn" type="button" ?disabled=${checking} @click=${() => void download()}>${t('Скачать кампанию')}</button></div>
      ${archive ? html`<p class="gm-note" role="status">${archive}</p>` : nothing}
      ${archiveError ? html`<p class="gm-play-error" role="alert">${archiveError}</p>` : nothing}</div>
    ${opener.view()}
    <details class="gm-item gm-storage-block" @toggle=${(e: Event) => {
      if ((e.currentTarget as HTMLDetailsElement).open) void ask();
    }}>
      <summary><b>${t('Место на диске')}</b></summary>
      ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
      ${done ? html`<p class="gm-note" role="status">${done}</p>` : nothing}
      ${look ? body(look) : busy ? html`<p class="gm-empty">${t('Считаю…')}</p>` : nothing}
    </details>`, host);
  }
  paint();
  void where();
  opener.load();
}
