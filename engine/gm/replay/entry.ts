// «Повтор» in the GM's console: the recorded sessions, each opened in a tab of its own (page.ts), never on this table.

import './replay.css';
import { html, render } from 'lit-html';
import { clockText } from './model.ts';
import { locale, t } from '../../../shared/i18n.ts';
import { starter } from '../../../shared/starter.ts';

interface SessionRow {
  session: string; title: string; started: string; scenes: string[]; titles?: string[]; from: number; to: number; lines: number; casts: number; rounds: number; ended: boolean;
}

/** One line of the list: «Завод · 20.11, 21:02 · 1:40:18 · 22 каста, 8 раундов». */
export function sessionText(s: SessionRow): string {
  const day = new Date(s.started).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const parts = [`${s.title} · ${day}`, clockText(Math.max(0, s.to - s.from))];
  const counts = [s.casts ? t`приёмов ${s.casts}` : '', s.rounds ? t`раундов ${s.rounds}` : ''].filter(Boolean).join(', ');
  if (counts) parts.push(counts);
  if (s.scenes.length > 1) parts.push(t`сцены: ${(s.titles ?? s.scenes).join(', ')}`);
  return parts.join(' · ');
}

/** Mounts the block into the console's «Сцена»; the list is read when the block is opened. */
export function mountReplayEntry(host: HTMLElement): void {
  const box = document.createElement('details');
  box.className = 'gm-item gm-replay';
  host.appendChild(box);
  let rows: SessionRow[] | null = null;
  let error = '';
  const paint = () => render(html`
    <summary class="gm-item-t"><b>${t('Повтор')}</b></summary>
    <div class="gm-replay-list">
      ${error ? html`<div class="gm-replay-empty">${error}</div>`
        : rows === null ? html`<div class="gm-replay-empty">${t('Загрузка…')}</div>`
        : rows.length === 0 ? html`<div class="gm-replay-empty">${t('Записанных сессий нет: запись идёт после «Начать сессию».')}</div>`
        : rows.map((s) => html`<div class="gm-replay-row"><span title=${s.session}>${sessionText(s)}</span>
            <button class="btn" type="button" @click=${() => window.open(`/gm/?replay=${encodeURIComponent(s.session)}`, '_blank', 'noopener')}>${t('Смотреть')}</button></div>`)}
      <button class="btn" type="button" @click=${load}>${t('Обновить список')}</button>
    </div>`, box);
  async function load(): Promise<void> {
    error = '';
    rows = null;
    paint();
    try {
      const res = await fetch('/gm/api/chronicle', { cache: 'no-store' });
      if (!res.ok) throw new Error(t`ответ ${res.status}`);
      rows = starter.fill((await res.json()) as { sessions: SessionRow[] }).sessions.filter((s) => s.lines > 1);
    } catch (e) {
      error = t`Список не загрузился: ${e instanceof Error ? e.message : String(e)}`;
    }
    paint();
  }
  box.addEventListener('toggle', () => {
    if (box.open && rows === null && !error) void load();
  });
  paint();
}
