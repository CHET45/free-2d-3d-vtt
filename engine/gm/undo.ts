// Ctrl+Z of the GM's page, 3D and flat: one order of steps, the server's (server/undo.ts), whatever they were. The two
// buttons beside the scene's name do it without a keyboard and tell in their hint what goes next; the head of «Объекты» presses the
// same (objects/tab.ts). A step tells in a short line what of it stayed as it is now, because somebody changed it since.

import './undo.css';
import { html, render } from 'lit-html';
import type { UndoHead, UndoLeft, UndoTop } from '../../shared/protocol.ts';
import type { TableHost } from '../table/host.ts';
import type { Table } from '../table/table.ts';
import { errorText } from '../table/ui/errors.ts';
import { heard, t } from '../../shared/i18n.ts';
import type { OnTheWay } from './table/dealt.ts';

const FIELDS = 'input, textarea, select, [contenteditable]';
/** What counts as an open dialog for the chords: any modal of the page. */
const DIALOGS = '[data-modal], dialog[open], [aria-modal="true"]';
/** How many names a line gives. */
const NAMED = 4;
/** An edit made a moment ago is on its way: the step waits for its answer so long, ms. */
const UNSENT_MS = 2_000;

/**
 * Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y of the page. In a field they stay the browser's own, except a number field marked
 * `data-scene-undo` with nothing typed in it.
 */
export function bindUndoKeys(press: (again: boolean) => void): () => void {
  /** The marked fields holding typed text that was not sent yet. */
  const typed = new WeakSet<EventTarget>();
  const onChord = (e: KeyboardEvent): void => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    // the physical key: on a Russian layout `key` is «я»
    const back = e.code === 'KeyZ' && !e.shiftKey;
    const again = (e.code === 'KeyZ' && e.shiftKey) || e.code === 'KeyY';
    if (!back && !again) return;
    if (document.querySelector(DIALOGS)) return;
    const target = e.target as Element | null;
    const inField = target?.closest?.(FIELDS) ?? null;
    if (inField && (!inField.matches('[data-scene-undo]') || typed.has(inField))) return;
    e.preventDefault();
    // a key held down is one press
    if (!e.repeat) press(again);
  };
  const markTyped = (e: Event): void => {
    const el = e.target as Element | null;
    if (el?.matches?.('[data-scene-undo]')) typed.add(el);
  };
  const markSentByKey = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' && e.target) typed.delete(e.target);
  };
  const markSentByBlur = (e: Event): void => {
    if (e.target) typed.delete(e.target);
  };
  window.addEventListener('keydown', onChord, true);
  document.addEventListener('input', markTyped, true);
  document.addEventListener('keydown', markSentByKey, true);
  document.addEventListener('focusout', markSentByBlur, true);
  return () => {
    window.removeEventListener('keydown', onChord, true);
    document.removeEventListener('input', markTyped, true);
    document.removeEventListener('keydown', markSentByKey, true);
    document.removeEventListener('focusout', markSentByBlur, true);
  };
}

export interface StepBack {
  /** What the next press takes back and does again. */
  head(): UndoHead;
  press(again: boolean): Promise<void>;
  /** A step done again has left, and its answer has not come. */
  redoing(): boolean;
  onHead(fn: () => void): () => void;
  dispose(): void;
}

const mounted = new WeakMap<object, StepBack>();
/** The page's order of steps; undefined where there is no server (the workshop). */
export const stepBackOf = (table: object): StepBack | undefined => mounted.get(table);
/** What of this page's own has no answer yet, for the marks at the lines whose damage was dealt. */
export const onTheWay = (table: Table<TableHost>): OnTheWay => ({ steps: () => table.store.unanswered(), redoing: () => stepBackOf(table)?.redoing() ?? false });

/** A step as the page says it: what was done, then to whom. */
export const stepName = (label: string): string => label.split('\n').map(heard).join(', ');

/** What stayed as it is, a sentence for each reason. */
export function leftText(left: readonly UndoLeft[]): string[] {
  const names = (why: UndoLeft['why']): string => {
    const who = left.filter((x) => x.why === why && x.who !== '').map((x) => x.who);
    return who.slice(0, NAMED).join(', ') + (who.length > NAMED ? ` ${t`и ещё ${who.length - NAMED}`}` : '');
  };
  const say = (why: UndoLeft['why'], text: (who: string) => string, nobody: string): string[] =>
    (left.some((x) => x.why === why) ? [names(why) === '' ? nobody : text(names(why))] : []);
  const some = t('Часть осталась как есть: с тех пор она изменилась');
  return [
    ...say('changed', (who) => t`С тех пор изменилось и осталось как есть: ${who}`, some),
    ...say('part', (who) => t`Число с тех пор менялось, возвращена только разница: ${who}`, some),
    ...say('there', (who) => t`Уже на сцене: ${who}`, some),
    ...say('gone', (who) => t`Больше нет: ${who}`, some),
    ...say('over', (who) => t`Состояние за это время кончилось: ${who}`, some),
    ...say('full', (who) => t`На сцене больше нет места: ${who}`, t('Больше не помещается: места не осталось')),
    ...say('turns', () => '', t('Порядок ходов ушёл дальше и остался как есть')),
    ...say('door', () => '', t('Дверь с тех пор трогали, она осталась как есть')),
    ...say('bag', (who) => t`На листе персонажа ${who} нет места: вещь осталась там, где была. Освободите место и нажмите ещё раз`, some),
    ...say('other', (who) => t`Эту вещь с тех пор изменили или заменили другой, она осталась у персонажа ${who}. Передайте её сами из его «Записей». Если её там не видно, попросите игрока показать инвентарь ведущему или отдать вещь самому`, some),
    ...say('cell', (who) => t`Панель персонажа ${who} заполнена: ячейка вещи на неё не вернулась`, some),
    ...say('unkept', () => '', t('Журнал сейчас не записывается на диск. Если сервер перезапустится, кнопка появится снова: второй раз не нажимайте')),
    ...say('spent', (who) => t`Вещи уже нет у персонажа ${who}, вернуть нечего`, some),
    ...say('less', (who) => t`Вернулась только часть: остального у персонажа ${who} уже нет`, some),
    ...say('edited', (who) => t`Вещь вернулась такой, какой её передали. Что с тех пор записал о ней персонаж ${who}, к отправителю не попало`, some),
  ];
}

/** The chords and the two buttons, in the top-left block of the page after what is there already. */
export function mountUndo(table: Table<TableHost>): StepBack {
  const { store, ctx } = table;
  const host = document.createElement('div');
  host.className = 'gm-undo';
  ctx.ui.shell.top.appendChild(host);
  let head: UndoHead = { back: null, again: null };
  const listeners = new Set<() => void>();
  let queue: Promise<void> = Promise.resolve();
  let redoing = false;

  async function sent(): Promise<void> {
    for (const end = Date.now() + UNSENT_MS; store.unsent() && Date.now() < end;) await new Promise((done) => setTimeout(done, 30));
  }
  async function step(again: boolean): Promise<void> {
    if (store.phase() !== 'ready') return;
    // a blow dealt a moment ago leaves in a tenth of a second: the press after it means that one
    await sent();
    const top = head[again ? 'again' : 'back'];
    if (top === null) return ctx.ui.flashHint(again ? t('Возвращать нечего') : t('Отменять нечего'));
    redoing = again;
    const r = await store.wire.request<{ label: string; done: boolean; left: UndoLeft[] }>('undo:step', { n: top.n, ...(again ? { again } : {}) }).finally(() => (redoing = false));
    if (!r.ok) {
      // another page of the GM or a player was quicker; what is on top now has come before the answer
      const now = head[again ? 'again' : 'back'];
      table.toast(r.code !== 'stale' ? t`Не получилось: ${errorText(r)}` : now === null ? (again ? t('Возвращать нечего') : t('Отменять нечего'))
        : t`Последним за это время стало другое: ${stepName(now.label)}. Нажмите ещё раз, если нужно именно оно`);
      return;
    }
    const label = stepName(r.label);
    table.toast([!r.done ? t`Отменить уже нельзя: ${label}` : again ? t`Возвращено: ${label}` : t`Отменено: ${label}`, ...leftText(r.left)].join('. '));
  }
  // one after another: a second press means the step under the first
  const press = (again: boolean): Promise<void> => (queue = queue.then(() => step(again)).catch(() => {}));

  // both always stand there, one width whatever the step: the bar of rounds takes its place from this row and must not move
  const chip = (again: boolean, top: UndoTop | null) => {
    const name = top === null ? '' : stepName(top.label);
    const title = again ? (top === null ? t('Возвращать нечего') : t`Вернуть отменённое: ${name} (Ctrl+Shift+Z)`)
      : top === null ? t('Отменять нечего') : t`Отменить (Ctrl+Z): ${name}`;
    return html`<button class="sh-chip ${again ? 'gm-undo-again' : 'gm-undo-back'}" type="button" title=${title} aria-label=${title}
      ?disabled=${store.phase() !== 'ready' || top === null} @click=${() => void press(again)}>${again ? '↷' : '↶'}</button>`;
  };
  const paint = (): void => void render(html`${chip(false, head.back)}${chip(true, head.again)}`, host);
  store.wire.on('undo', (h: UndoHead) => {
    head = h;
    paint();
    for (const fn of [...listeners]) fn();
  });
  const offs = [
    store.on('phase', paint),
    bindUndoKeys((again) => {
      // what is in the hand is dropped first
      if (ctx.input.dragging()) return;
      // the map being set up has a draft and a key of its own
      if (ctx.input.mode()?.startsWith('map-') === true) return ctx.ui.flashHint(t('Пока настраивается карта, последнюю стену отменяет клавиша Z'));
      void press(again);
    }),
  ];
  paint();
  const api: StepBack = {
    head: () => head,
    press,
    redoing: () => redoing,
    onHead(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      for (const off of offs) off();
      listeners.clear();
      mounted.delete(table);
      host.remove();
    },
  };
  mounted.set(table, api);
  return api;
}
