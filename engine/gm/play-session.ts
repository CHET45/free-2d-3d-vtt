// Explicit GM control of a play session. Opening or cancelling a confirmation never changes the world.
import './play-session.css';
import { html, nothing, render } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import type { PlaySessionStatus, Snapshot } from '../../shared/protocol.ts';
import type { Table } from '../table/table.ts';
import { mountEvening, type Evening } from './evening.ts';
import { errorText } from '../table/ui/errors.ts';
import type { MenuItemDef } from '../table/ui/hud-buttons.ts';
import { starter } from '../../shared/starter.ts';
import type { View } from '../table/ui/view.ts';
import { flip } from './table/switches.ts';
import { heard, locale, t } from '../../shared/i18n.ts';

type Action = 'start' | 'stop' | 'reset';
const LABEL: Record<Action, string> = { start: t('Начать сессию'), stop: t('Остановить сессию'), reset: t('Вернуть к началу') };
const STALE = t('Состояние сессии изменилось. Проверьте его и подтвердите действие заново.');

export function mountPlaySession(host: HTMLElement, table: Table, o: {
  open(): void;
  /** Puts a row into «⋯»: beside an open dock a narrow screen has no room for the button of the top row (touch.css). */
  menu?(def: MenuItemDef): () => void;
}): View & Pick<Evening, 'campaign'> {
  const { ctx, store } = table;
  const shortcut = document.createElement('div');
  shortcut.className = 'gm-play-shortcut';
  ctx.ui.shell.top.appendChild(shortcut);
  const modal = document.createElement('div');
  modal.className = 'gm-play-modal';
  // On the body: the bottom panel has a transform, which would make the fixed backdrop a box of the panel.
  document.body.appendChild(modal);
  let status: PlaySessionStatus | null = null;
  let asking: { action: Action; rev: number; fresh: boolean } | null = null;
  let pending = false;
  let error = '';
  let dead = false;

  const evening = mountEvening(table, () => ask('start'));

  const ready = () => store.phase() === 'ready' && status !== null;
  const allowed = (action: Action): boolean => ready() && !pending && status !== null
    && (action === 'start' ? !status.active : action === 'stop' ? status.active : status.hasStart);
  const stateText = () => !ready() ? t('Нет связи с сервером') : status?.active && status.trouble ? t('Запись не идёт') : status?.active ? t('Запись идёт') : status?.hasStart ? t('Запись остановлена') : t('Сессия не начата');
  const topText = () => t`Сессия: ${!ready() ? t('нет связи') : status?.active ? status.trouble ? t('не записывается') : t('идёт') : status?.hasStart ? t('остановлена') : t('не начата')}`;
  const offMenu = o.menu?.({ id: 'session', order: 4, get label() { return topText(); }, run: o.open });
  const time = (at: number | null) => at === null ? nothing : html`<time datetime=${new Date(at).toISOString()}>${new Date(at).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })}</time>`;

  function cancel(): void { asking = null; paint(); }
  function ask(action: Action): void {
    if (!allowed(action) || status === null) return;
    error = '';
    asking = { action, rev: status.rev, fresh: true };
    paint();
  }
  async function confirm(): Promise<void> {
    if (asking === null || pending) return;
    const request = asking;
    asking = null;
    if (!allowed(request.action) || status?.rev !== request.rev) { error = STALE; paint(); return; }
    pending = true;
    error = '';
    paint();
    const res = await store.wire.request<{ status: PlaySessionStatus }>('session:control', { action: request.action, rev: request.rev });
    if (dead) return;
    pending = false;
    if (res.ok) receive(res.status);
    else error = res.code === 'timeout' || res.code === 'offline'
      ? t('Ответ не получен. Проверьте состояние сессии перед повторным действием.')
      : res.msg ? heard(res.msg) : t`Не получилось: ${errorText(res)}`;
    paint();
  }

  function receive(next: PlaySessionStatus | undefined): void {
    if (dead || next === undefined || (status !== null && next.rev < status.rev)) return;
    if (asking !== null && asking.rev !== next.rev) { asking = null; error = STALE; }
    status = next;
    paint();
  }
  function explanation(action: Action): string[] {
    if (action === 'start') return [t`Начать сессию? Текущее состояние мира станет точкой начала для возврата.${status?.hasStart ? t(' Новая точка начала заменит предыдущую.') : ''}`];
    if (action === 'stop') return [t('Остановить сессию? Ход игры будет сохранён, запись событий сессии остановится.')];
    const others = status?.others?.map((x) => t`«${starter.title(x)}»`).join(', ');
    return [t`${status?.active ? t('Запись будет остановлена. ') : ''}Вернуть позиции, объекты, хиты, счётчики и эффекты к началу сессии? Инвентарь и записи сохранятся. Броски, приёмы и сообщения сессии уйдут из журнала, но останутся в её записи.`,
      ...(status?.came ? [t('Начало этой сцены — когда стол впервые пришёл на неё в этой сессии.')] : []),
      ...(status?.fogStays ? [t('Разведанное в тумане войны останется как есть: с этим началом оно не сохранено. Бледные фигурки, которые персонажи видели за сессию, пропадут.')]
        : store.campaign().fog === true ? [t('Разведанное в тумане войны вернётся к началу: что персонажи открыли за сессию, снова потемнеет.')] : []),
      ...(others ? [t`Вернётся только эта сцена. На других сценах сессии (${others}) фигурки, объекты и двери останутся как есть. Хиты персонажей и журнал у всех сцен общие: они вернутся к этому началу целиком.`] : [])];
  }
  function paint(): void {
    if (dead) return;
    render(html`<section class="gm-play-session gm-item" aria-label=${t('Игровая сессия')}>
      <div class="gm-play-heading"><b>${t('Игровая сессия')}</b><span class=${status?.active && !status.trouble && ready() ? 'gm-play-state active' : 'gm-play-state'} role="status">${stateText()}</span></div>
      ${status?.startedAt != null ? html`<div class="gm-play-meta">${t('Начало:')} ${time(status.startedAt)}</div>` : nothing}
      ${status?.stoppedAt != null ? html`<div class="gm-play-meta">${t('Остановлена:')} ${time(status.stoppedAt)}</div>` : nothing}
      ${status?.active && status.trouble ? html`<p class="gm-play-error" role="alert">${status.trouble.stopped
        ? t`Запись остановилась: ${heard(status.trouble.why)}. Чтобы записывать дальше, остановите сессию и начните новую.`
        : t`События не записываются: ${heard(status.trouble.why)}. Сервер пробует снова с каждым новым событием.`}</p>` : nothing}
      <div class="gm-play-actions">${(['start', 'stop', 'reset'] as const).map((action) => html`<button class="btn" type="button" ?disabled=${!allowed(action)} @click=${() => ask(action)}>${LABEL[action]}</button>`)}</div>
      <div class="gm-play-actions"><button class="btn gm-play-pause" type="button" aria-pressed=${String(store.settings().paused === true)} ?disabled=${store.phase() !== 'ready'}
        title=${t('Игроки не ходят, не применяют способности и не открывают двери, пока вы не продолжите. Запись сессии идёт дальше')}
        @click=${() => store.setSettings(flip(store.settings(), 'paused'))}>${t('Пауза стола')}</button></div>
      <p class="gm-note">${t('Начинать сессию не обязательно: стол сохраняется и без неё. С ней вечер записан: его можно пересмотреть или вернуть стол к его началу. Инвентарь и записи при возврате остаются.')}</p>
      ${pending ? html`<p class="gm-note" role="status">${t('Выполняется…')}</p>` : nothing}
      ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
    </section>`, host);
    render(html`<button class=${status?.active && !status.trouble && ready() ? 'sh-chip gm-play-top active' : 'sh-chip gm-play-top'} type="button" title=${t('Управление игровой сессией')} @click=${o.open}>${topText()}</button>`, shortcut);
    evening.refresh(status, !allowed('start'));
    render(asking === null ? nothing : html`<div class="gm-play-dialog-backdrop"><section class="panel gm-play-dialog" role="dialog" aria-modal="true" data-modal aria-label=${LABEL[asking.action]} @keydown=${(e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); cancel(); }
    }}>
      <b>${LABEL[asking.action]}</b>${explanation(asking.action).map((x) => html`<p>${x}</p>`)}
      <div class="gm-play-dialog-actions"><button class="btn" type="button" @click=${cancel} ${ref((el) => {
        if (el && asking?.fresh) { asking.fresh = false; queueMicrotask(() => (el as HTMLElement).focus()); }
      })}>${t('Отмена')}</button><button class="btn primary" type="button" data-play-confirm ?disabled=${pending || !ready()} @click=${() => void confirm()}>${LABEL[asking.action]}</button></div>
    </section></div>`, modal);
  }
  store.wire.on('snapshot', (s: Snapshot) => receive(s.playSession));
  store.wire.on('session:state', receive);
  const off = store.on(['phase', 'settings'], () => { if (!ready()) asking = null; paint(); });
  paint();
  return { host, refresh: paint, campaign: evening.campaign, dispose() { dead = true; asking = null; off(); offMenu?.(); evening.dispose(); render(nothing, host); render(nothing, modal); shortcut.remove(); modal.remove(); } };
}
