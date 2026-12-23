// «Копия кампании» (server/campaign-archive.ts) and «Место на диске» of the section «Настройки»: what the campaign takes
// and what may be thrown away. The server counts when the block is opened and looks once more before it removes anything
// (server/storage.ts).

import { html, nothing, render } from 'lit-html';
import { plural } from '../../../shared/objects/rules.ts';
import type { ArchiveCheck, StorageAmount, StorageLook } from '../../../shared/protocol.ts';
import { twoStep } from '../../table/ui/parts.ts';
import type { Tpl } from '../../table/ui/view.ts';

/** «12 КБ», «3,4 МБ», «1,2 ГБ». */
export function sizeText(bytes: number): string {
  const [n, unit] = bytes >= 1e9 ? [bytes / 1e9, 'ГБ'] : bytes >= 1e6 ? [bytes / 1e6, 'МБ'] : [bytes / 1e3, 'КБ'];
  return `${n.toLocaleString('ru', { maximumFractionDigits: n < 10 && unit !== 'КБ' ? 1 : 0 })} ${unit}`;
}
const files = (n: number): string => `${n} ${plural(n, ['файл', 'файла', 'файлов'])}`;
const pictures = (n: number): string => `${n} ${plural(n, ['картинка', 'картинки', 'картинок'])}`;
const scenes = (n: number): string => `${n} ${plural(n, ['сцена', 'сцены', 'сцен'])}`;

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
    try {
      const res = await fetch(`/gm/api/storage${at}`, at ? { method: 'POST' } : { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as { error?: string; look?: StorageLook; files?: number };
      if (!res.ok) error = body.error ?? `Сервер ответил ${res.status}.`;
      else {
        look = at ? body.look ?? null : (body as unknown as StorageLook);
        const n = body.files ?? 0;
        done = at === '/pictures' ? `Убрано в корзину: ${pictures(n)}. Вернуть можно в «Картинках кампании».` : at === '/scenes' ? `Убрано: ${scenes(n)}.` : '';
      }
    } catch {
      error = 'Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.';
    }
    busy = false;
    paint();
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
      if (!res.ok) archiveError = body.error ?? `Сервер ответил ${res.status}.`;
      else {
        archive = `Скачивается: ${files(body.files ?? 0)}, около ${sizeText(body.bytes ?? 0)}. Если файл вышел заметно меньше, загрузка оборвалась: скачайте ещё раз.`;
        const a = document.createElement('a');
        a.href = '/gm/api/campaign';
        a.download = '';
        a.click();
      }
    } catch {
      archiveError = 'Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.';
    }
    checking = false;
    paint();
  }

  const row = (name: string, a: StorageAmount, count: (n: number) => string): Tpl => html`<li><span>${name}</span><span>${count(a.files)}</span><b>${sizeText(a.bytes)}</b></li>`;

  function body(l: StorageLook): Tpl {
    const removed = { files: l.removed.length, bytes: l.removed.reduce((n, s) => n + s.bytes, 0) };
    return html`<ul class="gm-storage">
        ${row('Картинки', l.pictures, files)}
        ${row('Модели', l.models, files)}
        ${row('Музыка и фон', l.sounds, files)}
        ${row('Корзина картинок и звуков', l.bin, files)}
        ${row('Резервные копии', l.copies, files)}
        ${row('Удалённые сцены', removed, scenes)}
      </ul>
      ${l.unused.files ? html`<p class="gm-note">Не нужны: ${pictures(l.unused.files)}, ${sizeText(l.unused.bytes)}. Их нет ни у персонажей, ни у вещей, ни на картах, ни в резервных копиях.</p>
        <div>${twoStep('Убрать ненужные картинки', `Точно? ${pictures(l.unused.files)} в корзину`, () => void ask('/pictures'), { cls: 'danger', disabled: busy })}</div>`
        : html`<p class="gm-note">Ненужных картинок нет. Загруженные за последние сутки не считаются: они могут понадобиться.</p>`}
      ${l.old.files ? html`<p class="gm-note">Удалены больше ${l.days} дней назад: ${l.removed.length === l.old.files ? 'все ' : ''}${scenes(l.old.files)}, ${sizeText(l.old.bytes)}.</p>
        <div>${twoStep('Очистить старые удалённые сцены', `Точно? ${scenes(l.old.files)} с фигурками и вещами, вернуть будет нельзя`, () => void ask('/scenes'), { cls: 'danger', disabled: busy })}</div>`
        : removed.files ? html`<p class="gm-note">Удалённую сцену можно вернуть в разделе «Сцены». Очистить её здесь можно через ${l.days} дней после удаления.</p>` : nothing}`;
  }

  function paint(): void {
    render(html`<div class="gm-item"><b>Копия кампании</b>
      <p class="gm-note">Персонажи, способности, картинки, ваши 2D-сцены с расстановкой и записи сессий одним архивом. Внутри лежит памятка, как открыть его на другом компьютере. Личных ссылок игроков в архиве нет.</p>
      <div><button class="btn" type="button" ?disabled=${checking} @click=${() => void download()}>Скачать кампанию</button></div>
      ${archive ? html`<p class="gm-note" role="status">${archive}</p>` : nothing}
      ${archiveError ? html`<p class="gm-play-error" role="alert">${archiveError}</p>` : nothing}</div>
    <details class="gm-item gm-storage-block" @toggle=${(e: Event) => {
      if ((e.currentTarget as HTMLDetailsElement).open) void ask();
    }}>
      <summary><b>Место на диске</b></summary>
      ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
      ${done ? html`<p class="gm-note" role="status">${done}</p>` : nothing}
      ${look ? body(look) : busy ? html`<p class="gm-empty">Считаю…</p>` : nothing}
    </details>`, host);
  }
  paint();
}
