// «Вышла новая версия»: the server compares the number of this copy with the last release on GitHub (server/new-version.ts),
// and the line stands on top of «Настройки» only when there is a newer one. The switch at the foot is of this browser and off
// until the GM presses it; while it is off the server is not asked and asks nobody.

import { html, nothing, render } from 'lit-html';
import type { NewVersion } from '../../../server/new-version.ts';
import { SOURCE_URL } from '../../../shared/source.ts';
import { lang, t } from '../../../shared/i18n.ts';

/** '0': the GM has pressed the switch here; anything else, or nothing: nobody is asked. */
const OFF_KEY = 'gm-no-version-check';
const wanted = (): boolean => {
  try {
    return localStorage.getItem(OFF_KEY) === '0';
  } catch {
    return false;
  }
};

const HOW: Record<NewVersion['how'], string> = {
  git: t('Остановите стол, выполните git pull в папке проекта и запустите снова.'),
  docker: t('Выполните в папке проекта git pull и docker compose up -d --build.'),
  zip: t('Скачайте архив со страницы выпуска, распакуйте рядом со старой папкой и запустите: окно стола скажет, что ещё перенести из старой.'),
};

export function mountNewVersion(top: HTMLElement, foot: HTMLElement, version: string): void {
  let found: NewVersion | null = null;
  /** Switched on on this page: kept apart, for a browser that keeps nothing. */
  let on = wanted();
  /** What came of the press on the switch. */
  let said = '';
  async function ask(pressed = false): Promise<void> {
    try {
      const res = await fetch('/gm/api/version', { cache: 'no-store' });
      found = res.ok ? await res.json() as NewVersion : null;
    } catch {
      found = null;
    }
    if (pressed) said = !found?.latest ? t('Узнать не получилось: нет интернета или выпусков пока нет.') : found.newer ? '' : t`У вас последняя версия, ${found.current}.`;
    paint();
  }
  function paint(): void {
    const release = found?.tag ? `${SOURCE_URL}/releases/tag/${encodeURIComponent(found.tag)}` : null;
    render(on && found?.newer && release ? html`<div class="gm-item gm-new-version" role="status"><b>${t('Вышла версия')} ${found.latest}${t`, у вас ${found.current}`}</b>
      <p class="gm-note">${HOW[found.how]}</p>
      <div class="gm-scenes-line"><a class="btn primary" href=${release} target="_blank" rel="noopener">${t('Страница выпуска')}</a>
        <a class="btn" href=${`${SOURCE_URL}/blob/${encodeURIComponent(found.tag!)}/CHANGELOG.md`} target="_blank" rel="noopener">${t('Что нового')}</a>
        <a class="btn" href=${`${SOURCE_URL}/blob/HEAD/docs/${lang() === 'en' ? 'en' : 'guide'}/updating.md`} target="_blank" rel="noopener">${t('Как обновиться')}</a></div></div>` : nothing, top);
    render(html`<label class="gm-check" title=${t('Сервер спросит у GitHub номер последнего выпуска сейчас и потом, когда вы открываете страницу ведущего, но не чаще раза в шесть часов. О вашем столе он ничего не отправляет. Пока галочки нет, не спрашивает вовсе')}><input type="checkbox" .checked=${on}
        @change=${(e: Event) => {
          on = (e.target as HTMLInputElement).checked;
          said = on ? t('Спрашиваю…') : '';
          try {
            localStorage.setItem(OFF_KEY, on ? '0' : '1');
          } catch {
            // private mode: off again at the next visit
          }
          if (on) void ask(true);
          paint();
        }}>${t('Сообщать о новых версиях')}</label>
      ${said ? html`<span role="status">${said}</span>` : nothing}
      <span>${version}</span>`, foot);
  }
  paint();
  if (on) void ask();
}
