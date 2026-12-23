// «Прежняя расстановка» of the scene on the table, a block of the section «Сцены»: the figurines and things as the
// backups remember them (server/layouts.ts), put back at once for everybody.

import { html, nothing } from 'lit-html';
import { plural } from '../../shared/objects/rules.ts';
import type { LayoutVersion } from '../../shared/protocol.ts';
import { twoStep } from '../table/ui/parts.ts';
import type { Tpl } from '../table/ui/view.ts';

const when = (ms: number): string => new Date(ms).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const content = (v: LayoutVersion): string => `${v.figurines} ${plural(v.figurines, ['фигурка', 'фигурки', 'фигурок'])}, ${v.things} ${plural(v.things, ['вещь', 'вещи', 'вещей'])}`;

export interface LayoutsBlock {
  toggle(): void;
  readonly shown: boolean;
  template(): Tpl | typeof nothing;
}

export function layoutsBlock(paint: () => void): LayoutsBlock {
  let shown = false;
  let versions: LayoutVersion[] | null = null;
  let busy = false;
  let error = '';
  let done = '';

  async function load(): Promise<void> {
    try {
      const res = await fetch('/gm/api/layouts', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      versions = ((await res.json()) as { versions: LayoutVersion[] }).versions;
    } catch {
      versions = null;
      error = 'Не удалось получить список расстановок.';
    }
    paint();
  }
  async function restore(v: LayoutVersion): Promise<void> {
    if (busy) return;
    busy = true;
    error = done = '';
    paint();
    try {
      const res = await fetch('/gm/api/layouts/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ at: v.at }) });
      if (res.ok) done = `Расстановка возвращена: ${when(v.at)}. То, что стояло до этого, теперь первое в списке.`;
      else error = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Сервер ответил ${res.status}.`;
    } catch {
      error = 'Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.';
    }
    busy = false;
    await load();
  }

  return {
    get shown() { return shown; },
    toggle() {
      shown = !shown;
      error = done = '';
      versions = null;
      paint();
      if (shown) void load();
    },
    template: () => (!shown ? nothing : html`<div class="gm-item" role="group" aria-label="Прежняя расстановка">
      <p class="gm-note">Фигурки и вещи этой сцены, какими они были раньше. Вместе с ними вернутся раунд и хиты NPC. Листы игроков, туман, раскрытые места, двери и разведанное не изменятся. Возврат увидят все.</p>
      ${done ? html`<p class="gm-note" role="status">${done}</p>` : nothing}
      ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
      ${versions === null ? (error ? nothing : html`<p class="gm-empty">Загружаю…</p>`)
        : versions.length === 0 ? html`<p class="gm-empty">Прежних расстановок пока нет. Стол запоминает их сам, раз в десять минут, пока на сцене что-то меняется.</p>`
          : html`<ul class="gm-scenes-list">${versions.map((v) => html`<li><span class="gm-layout"><b>${when(v.at)}</b><span class="gm-note">${content(v)}</span></span>
            ${twoStep('Вернуть', 'Точно?', () => void restore(v), { disabled: busy })}</li>`)}</ul>`}
    </div>`),
  };
}
