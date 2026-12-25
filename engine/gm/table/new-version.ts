// «Вышла новая версия»: the server compares the number of this copy with the one on GitHub (server/new-version.ts), and the
// line stands on top of «Настройки» only when there is a newer one. The switch at the foot is of this browser; while it
// is off the server is not asked and asks nobody.

import { html, nothing, render } from 'lit-html';
import type { NewVersion } from '../../../server/new-version.ts';
import { SOURCE_URL } from '../../../shared/source.ts';
import { lang, t } from '../../../shared/i18n.ts';

const OFF_KEY = 'gm-no-version-check';
const wanted = (): boolean => {
  try {
    return localStorage.getItem(OFF_KEY) !== '1';
  } catch {
    return true;
  }
};

const HOW: Record<NewVersion['how'], string> = {
  git: t('Остановите стол, выполните git pull в папке проекта и запустите снова.'),
  docker: t('Выполните в папке проекта git pull и docker compose up -d --build.'),
  zip: t('Скачайте новую папку проекта и замените ею старую. Если игра лежит внутри неё, сначала прочтите, что перенести.'),
};

export function mountNewVersion(top: HTMLElement, foot: HTMLElement, version: string): void {
  let found: NewVersion | null = null;
  async function ask(): Promise<void> {
    try {
      const res = await fetch('/gm/api/version', { cache: 'no-store' });
      found = res.ok ? await res.json() as NewVersion : null;
    } catch {
      found = null;
    }
    paint();
  }
  function paint(): void {
    const on = wanted();
    render(on && found?.newer ? html`<div class="gm-item gm-new-version" role="status"><b>${t('Вышла версия')} ${found.latest}${t`, у вас ${found.current}`}</b>
      <p class="gm-note">${HOW[found.how]}</p>
      <div class="gm-scenes-line"><a class="btn" href=${`${SOURCE_URL}/blob/HEAD/CHANGELOG.md`} target="_blank" rel="noopener">${t('Что нового')}</a>
        <a class="btn" href=${`${SOURCE_URL}/blob/HEAD/docs/${lang() === 'en' ? 'en' : 'guide'}/updating.md`} target="_blank" rel="noopener">${t('Как обновиться')}</a></div></div>` : nothing, top);
    render(html`<label class="gm-check" title=${t('Сервер раз в несколько часов спрашивает у GitHub номер последней версии. О вашем столе он ничего не отправляет')}><input type="checkbox" .checked=${on}
        @change=${(e: Event) => {
          const yes = (e.target as HTMLInputElement).checked;
          try {
            localStorage.setItem(OFF_KEY, yes ? '0' : '1');
          } catch {
            // private mode: asked again at the next visit
          }
          if (yes) void ask();
          paint();
        }}>${t('Сообщать о новых версиях')}</label>
      <span>${version}</span>`, foot);
  }
  paint();
  if (wanted()) void ask();
}
