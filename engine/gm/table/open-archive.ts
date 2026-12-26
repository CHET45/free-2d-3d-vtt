// «Открыть кампанию из архива» of «Настройки» (server/campaign-open.ts): the file goes to the server, which checks it while the
// table plays on; what it would bring and what would stay in it is said here, and only then the GM says to open it. It
// opens at the next start of the table, which he may ask for at once.

import { html, nothing } from 'lit-html';
import { t } from '../../../shared/i18n.ts';
import { plural } from '../../../shared/objects/rules.ts';
import type { ArchiveLook, OpenArchive } from '../../../shared/protocol.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { fileButton } from '../picture-file.ts';
import { said } from '../said.ts';

const AT = '/gm/api/campaign/open';
const SILENT = (): string => t('Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.');

/** The file as the body of a request: `fetch` does not say how much of it has gone. */
function send(file: File, gone: (share: number) => void): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', AT);
    x.setRequestHeader('Content-Type', 'application/zip');
    x.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    x.upload.onprogress = (e) => gone(e.lengthComputable && e.total > 0 ? e.loaded / e.total : 0);
    x.onload = () => {
      let body: unknown = {};
      try { body = JSON.parse(x.responseText); } catch { /* the status says it */ }
      resolve({ status: x.status, body });
    };
    x.onerror = x.onabort = () => reject(new Error('link'));
    x.send(file);
  });
}

export interface ArchiveOpener {
  /** Asks the server whether an archive waits already. */
  load(): void;
  view(): Tpl;
}

/** `size`: a number of bytes in words (storage.ts). */
export function archiveOpener(paint: () => void, size: (bytes: number) => string, post = send): ArchiveOpener {
  let now: OpenArchive = { look: null, go: false, restarts: true };
  let error = '';
  let doing = '';
  /** The GM says that the archive is his own, though the table does not know it. */
  let mine = false;

  async function ask(what: 'yes' | 'mine' | 'no' | 'restart' | null): Promise<void> {
    error = '';
    doing = what === 'restart' ? t('Стол перезапускается…') : doing;
    paint();
    try {
      // with the archive this page shows: another page of the GM may have given another one meanwhile
      const res = await fetch(what === null ? AT : `${AT}/${what}`, what === null ? { cache: 'no-store' } : { method: 'POST', headers: { 'X-Archive': now.look?.id ?? '' } });
      const body = (await res.json().catch(() => ({}))) as Partial<OpenArchive> & { error?: string };
      if (!res.ok) {
        // asked by the page itself, an older server or a busy one is no trouble of the GM
        doing = '';
        if (what !== null) {
          await ask(null);
          error = said(body.error, res.status);
        }
      } else if (body.look !== undefined) now = body as OpenArchive;
    } catch {
      if (what !== null) error = SILENT();
      doing = '';
    }
    paint();
  }

  async function take(file: File): Promise<void> {
    error = '';
    mine = false;
    doing = t('Передаю архив…');
    paint();
    try {
      const { status, body } = await post(file, (share) => {
        doing = share < 1 ? t`Передаю архив: ${Math.floor(share * 100)}%` : t('Проверяю архив. Игра за столом продолжается…');
        paint();
      });
      if (status === 200) now = body as OpenArchive;
      else error = said((body as { error?: string }).error, status);
    } catch {
      error = t('Архив не передан: связь оборвалась. Большой архив открывайте на том компьютере, где запущен стол.');
    }
    doing = '';
    paint();
  }

  const chars = (n: number): string => plural(n, [t`${n} персонаж`, t`${n} персонажа`, t`${n} персонажей`]);
  const files = (n: number): string => plural(n, [t`${n} файл`, t`${n} файла`, t`${n} файлов`]);

  function about(l: ArchiveLook): Tpl {
    const line = (text: string): Tpl => html`<li>${text}</li>`;
    return html`<p class="gm-note" role="status">${l.name ? html`<b>${l.name}</b>. ` : nothing}${t`В архиве ${chars(l.chars)}, всего ${files(l.files)}, ${size(l.bytes)}.`}</p>
      <ul class="gm-archive">
        ${l.scenes.length > 0 ? line(t`Сцены: ${l.scenes.join(', ')}.`) : line(t('Своих сцен в архиве нет: стол откроется на одной из тех, что есть здесь.'))}
        ${l.scenesStay.length > 0 ? line(t`Сцены нынешней кампании, которых нет в архиве, останутся в списке: ${l.scenesStay.slice(0, 10).join(', ')}${l.scenesStay.length > 10 ? '…' : '.'}`) : nothing}
        ${line(t('Нынешняя кампания останется на компьютере стола, в папке before-restore-… с сегодняшней датой.'))}
        ${l.whose === 'other' ? line(t('Это архив другой кампании, не той, что сейчас на столе.')) : nothing}
        ${l.sameTable ? line(t('Это архив этого же стола: личные ссылки и знакомые браузеры игроков останутся прежними.')) : nothing}
        ${l.linksEnd ? line(t('Личные ссылки игроков, выданные за этим столом, перестанут действовать. Новые выдают в разделе «Игроки».')) : nothing}
        ${l.privateLeft > 0 ? line(t`Личное игроков из журнала останется в архиве, строк: ${l.privateLeft}. Это сообщения ведущему, от него и друг другу, скрытые броски, картинки и просьбы лично им: этот стол не знает, кто войдёт под их именами.`) : nothing}
        ${l.scenesLeft.length > 0 ? line(t`Не войдут сцены, которые уже есть в папке программы: ${l.scenesLeft.join(', ')}.`) : nothing}
        ${l.left > 0 ? line(t`Не войдут файлы, которых в кампании не бывает (${l.left}): ${l.leftSome.join(', ')}${l.left > l.leftSome.length ? '…' : ''}`) : nothing}
      </ul>`;
  }

  return {
    load: () => void ask(null),
    view() {
      const { look, go, restarts } = now;
      const busy = doing !== '';
      const cancel = html`<button class="btn" type="button" ?disabled=${busy} @click=${() => void ask('no')}>${t('Не открывать')}</button>`;
      return html`<div class="gm-item"><b>${t('Кампания из архива')}</b>
        ${look === null ? html`<p class="gm-note">${t('Архив, который дала кнопка «Скачать кампанию» за этим или другим столом. Сначала стол проверит его и скажет, что в нём. Нынешняя кампания не пропадёт.')}</p>
            <div class="gm-archive-row">${fileButton(t('Открыть кампанию из архива…'), busy, '.zip,application/zip', (file) => void take(file))}</div>`
          : html`${about(look)}
            ${go ? html`<p class="gm-note" role="status">${restarts ? t('Кампания откроется при следующем запуске стола. Перезапуск займёт несколько секунд: страницы вернутся сами, начатая запись сессии закончится.')
                : t('Кампания откроется при следующем запуске стола: остановите его в окне сервера и запустите снова.')}</p>
              <div class="gm-archive-row">${restarts ? html`<button class="btn primary" type="button" ?disabled=${busy} @click=${() => void ask('restart')}>${t('Перезапустить стол сейчас')}</button>` : nothing}${cancel}</div>`
              : html`${look.whose !== 'other' && (look.linksEnd || look.privateLeft > 0) ? html`<label class="gm-check"><input type="checkbox" .checked=${mine} ?disabled=${busy} @change=${(e: Event) => { mine = (e.currentTarget as HTMLInputElement).checked; }}>
                  <span>${t('Архив сделан из этой же кампании, и играют в ней те же люди: оставить личные ссылки игроков и всё личное в журнале. Отмечайте, только если уверены: личное прочтёт тот, кто первым войдёт под именем игрока без ссылки.')}</span></label>` : nothing}
                <div class="gm-archive-row"><button class="btn primary" type="button" ?disabled=${busy} @click=${() => void ask(mine ? 'mine' : 'yes')}>${t('Открыть эту кампанию')}</button>${cancel}</div>`}`}
        ${busy ? html`<p class="gm-note" role="status">${doing}</p>` : nothing}
        ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}</div>`;
    },
  };
}
