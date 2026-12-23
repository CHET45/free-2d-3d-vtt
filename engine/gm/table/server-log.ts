// «Журнал сервера» of the section «Настройки»: the last lines the server wrote in its window (server/log.mjs), asked for
// when the block is opened. A refusal elsewhere in the console says «Причина — в «Настройках», «Журнал сервера»».

import { html, nothing, render } from 'lit-html';
import type { Tpl } from '../../table/ui/view.ts';
import { locale, t } from '../../../shared/i18n.ts';

interface LogLine { at: number; text: string }

const time = (at: number): string => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function mountServerLog(host: HTMLElement): void {
  let lines: LogLine[] | null = null;
  let error = '';

  async function load(): Promise<void> {
    try {
      const res = await fetch('/gm/api/log', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      lines = ((await res.json()) as { lines: LogLine[] }).lines.reverse();
      error = '';
    } catch {
      error = t('Сервер не ответил. Если он остановился, причина — в его окне.');
    }
    paint();
  }

  const list = (): Tpl | typeof nothing => {
    if (error) return html`<p class="gm-play-error" role="alert">${error}</p>`;
    if (lines === null) return nothing;
    if (lines.length === 0) return html`<p class="gm-empty">${t('С запуска стола записей нет.')}</p>`;
    return html`<ol class="gm-log">${lines.map((l) => html`<li><time>${time(l.at)}</time><span>${l.text}</span></li>`)}</ol>`;
  };
  function paint(): void {
    render(html`<details class="gm-item gm-log-block" @toggle=${(e: Event) => {
      if ((e.currentTarget as HTMLDetailsElement).open) void load();
    }}>
      <summary><b>${t('Журнал сервера')}</b></summary>
      <p class="gm-note">${t('Что сервер писал в своё окно с запуска, свежее сверху. Видите только вы.')}</p>
      ${list()}
      <div><button class="btn" type="button" @click=${() => void load()}>${t('Обновить')}</button></div>
    </details>`, host);
  }
  paint();
}
