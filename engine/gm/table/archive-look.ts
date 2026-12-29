// An archive of the workshop on its way into the campaign: sent to be read, shown as «Что поменяет архив», accepted by the
// GM (server/desk-http.ts). The console takes one from a file («Архивы мастерской»); the workshop itself, when a table
// serves it, sends the character that is open there.

import { html, nothing } from 'lit-html';
import type { ThingDraft, WorkshopLook } from '../../../shared/protocol.ts';
import { heard, t } from '../../../shared/i18n.ts';
import type { Id } from '../../../shared/model.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { said } from '../said.ts';

interface Answer { error?: string; look?: WorkshopLook; name?: string; things?: ThingDraft[] }

export async function askDesk(at: string, init?: RequestInit): Promise<Answer & { ok: boolean }> {
  try {
    const res = await fetch(`/gm/api/workshop/${at}`, init ?? { cache: 'no-store' });
    const body = (await res.json().catch(() => ({}))) as Answer;
    return { ...body, ok: res.ok, ...(res.ok ? {} : { error: said(body.error, res.status) }) };
  } catch {
    return { ok: false, error: t('Сервер не ответил. Проверьте, что он запущен, и попробуйте ещё раз.') };
  }
}

/** «Хиты и счётчики: изменено»: the member of the sheet, then what became of it. */
const change = (l: string): string => {
  const at = l.indexOf(': ');
  const whole = heard(l);
  return whole !== l || at < 0 ? whole : `${heard(l.slice(0, at))}: ${heard(l.slice(at + 2))}`;
};
const lines = (title: string, items: string[]): Tpl | typeof nothing => (items.length ? html`<div><b>${title}</b><ul class="gm-desk-list">${items.map((l) => html`<li>${change(l)}</li>`)}</ul></div>` : nothing);

export interface ArchiveLook {
  /** What came of the last request, said under the buttons. */
  error: string;
  done: string;
  /** What is being done now; '' when nothing is. */
  busy(): string;
  /** One request at a time; `what` is said meanwhile. */
  run(what: string, job: () => Promise<void>): Promise<void>;
  /** Sends the file to be read; its card is open from then on. */
  read(file: Blob): Promise<void>;
  /** The card is closed, the campaign as it was. */
  close(): void;
  /** «Что поменяет архив» with «Принять»; null while no archive is looked at. */
  card(): Tpl | null;
  /** `busy`, `error` and `done` in words, with the advice to give a new character to a player. */
  told(): Tpl;
}

/**
 * @param o.accepted told once an archive is in the campaign
 * @param o.free whether nobody holds the character an archive just brought: the advice goes the moment somebody does. The
 * workshop does not see the campaign and leaves the advice standing
 */
export function archiveLook(o: { refresh(): void; accepted?(): void | Promise<void>; free?(id: Id): boolean }): ArchiveLook {
  const actions = { update: t('изменится'), new: t('новая'), fork: t('копия для этого персонажа, у других останется прежняя') };
  let file: Blob | null = null;
  let look: WorkshopLook | null = null;
  /** «Взять хиты и счётчики из архива». */
  let hp = false;
  let busy = '';
  /** The new character the last archive brought. */
  let brought: Id | null = null;
  const query = (): string => `hp=${hp ? 1 : 0}`;

  const desk: ArchiveLook = {
    error: '',
    done: '',
    busy: () => busy,
    async run(what, job) {
      if (busy) return;
      busy = what;
      desk.error = desk.done = '';
      brought = null;
      o.refresh();
      await job();
      busy = '';
      o.refresh();
    },
    read: (f) => desk.run(t('Читаю архив…'), async () => {
      file = f;
      const a = await askDesk(`read?${query()}`, { method: 'POST', body: f });
      // closed while the server was reading
      if (file !== f) return;
      look = a.look ?? null;
      if (!a.ok) desk.error = a.error ?? '';
    }),
    close() {
      file = look = null;
      hp = false;
      desk.error = '';
    },
    card: () => (look ? card(look) : null),
    told: () => html`${busy ? html`<p class="gm-note" role="status">${busy}</p>` : nothing}
      ${desk.error ? html`<p class="gm-play-error gm-desk-error" role="alert">${desk.error}</p>` : nothing}
      ${desk.done ? html`<p class="gm-note" role="status">${desk.done}${brought !== null && (o.free?.(brought) ?? true) ? html` ${t('Отдайте персонажа игроку: «⋯» → «Назначить игроку…».')}` : nothing}</p>` : nothing}`,
  };

  const accept = (): Promise<void> => desk.run(t('Записываю…'), async () => {
    if (!file || !look) return;
    const { fresh, id, name, seen } = look;
    const a = await askDesk(`accept?${query()}&seen=${seen}`, { method: 'POST', body: file });
    if (!a.ok) {
      desk.error = a.error ?? '';
      look = a.look ?? look;
      return;
    }
    desk.close();
    if (fresh) brought = id;
    desk.done = fresh ? t`«${name}» теперь в кампании.` : t`«${name}»: архив принят. Прежний лист остался в резервных копиях.`;
    await o.accepted?.();
  });

  function card(l: WorkshopLook): Tpl {
    return html`<div class="gm-item" role="group" aria-label=${t('Что поменяет архив')}>
      <div class="gm-item-t"><b>${l.name}</b><span>${l.fresh ? t('новый персонаж') : l.owner ? t`игрок: ${l.owner}` : t('свободен')}</span></div>
      ${l.dirty ? nothing : html`<p class="gm-note">${t('В архиве то же, что в кампании. Принимать нечего.')}</p>`}
      ${lines(t('Лист'), l.changes)}
      ${lines(t('Способности'), l.abilities.map((a) => `${a.name}: ${actions[a.action]}`))}
      ${lines(t('Вещи для Созидания, на вашу проверку'), l.things)}
      ${l.files ? html`<p class="gm-note">${t`Новых картинок и моделей: ${l.files}.`}</p>` : nothing}
      ${lines(t('Предупреждения'), l.warnings)}
      ${l.fresh ? nothing : html`<label class="gm-check"><input type="checkbox" .checked=${hp} ?disabled=${busy !== ''} @change=${(e: Event) => {
        hp = (e.target as HTMLInputElement).checked;
        if (file) void desk.read(file);
      }}>${t('Взять из архива хиты, счётчики и состояния')}</label>`}
      <div class="gm-scenes-line">
        ${l.dirty ? html`<button class="btn primary" type="button" ?disabled=${busy !== ''} @click=${() => void accept()}>${t('Принять')}</button>` : nothing}
        <button class="btn" type="button" ?disabled=${busy !== ''} @click=${() => { desk.close(); o.refresh(); }}>${l.dirty ? t('Отмена') : t('Закрыть')}</button>
      </div>
    </div>`;
  }
  return desk;
}
