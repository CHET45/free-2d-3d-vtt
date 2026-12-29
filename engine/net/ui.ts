import type { Settings } from '../../shared/model.ts';
import { langLink, retype } from '../shell/lang-link.ts';
import { el } from '../ui.ts';
import { t } from '../../shared/i18n.ts';
import { keyInText, useKey } from './player-key.ts';

export { el };

/** How long a toast stays (session.css `net-toast`), s. */
const TOAST_S = 6;
/** So long a text is read, s: some fifteen letters a second. */
export const readingS = (text: string): number => Math.min(20, Math.max(TOAST_S, Math.round(text.length / 15)));

/**
 * Short announcement that fades on its own; the pages put it over the bottom panel. `about`: what it tells of; the last
 * one about the same goes at once, for it is no longer so; without a text it only goes.
 */
export function createToasts(hud: Element): (text: string, about?: string) => void {
  // only tells: a press on a toast reaches the scene (sh-pass, shell.css)
  const box = el('div', 'net-toasts sh-pass');
  box.setAttribute('aria-live', 'polite');
  hud.appendChild(box);
  return (text, about) => {
    if (about !== undefined) for (const old of Array.from(box.children) as HTMLElement[]) if (old.dataset.about === about) old.remove();
    if (text === '') return;
    const t = el('div', 'panel net-toast', text);
    if (about !== undefined) t.dataset.about = about;
    const s = readingS(text);
    if (s > TOAST_S) t.style.animationDuration = `${s}s`;
    box.appendChild(t);
    t.addEventListener('animationend', () => t.remove());
    while (box.children.length > 3) box.children[0].remove();
  };
}

export interface Notices {
  /**
   * Shows a chip for each switch that limits this player; the body carries `has-notice` while any is shown. The old
   * «Стоп» limits nobody any more (players act freely); `name` stays for the callers.
   */
  show(s: Pick<Settings, 'camLock' | 'paused'>, name: string): void;
  /** A phone shows the status as a dot: what is wrong with the link stands here in words, first; null when nothing is. */
  link(text: string | null): void;
}

/** Table switches that change what a player may do, as chips under the status button. */
export function createNotices(hud: Element, press: () => void = () => {}): Notices {
  // only tells: a press on a notice reaches the scene (sh-pass, shell.css)
  const row = el('div', 'net-notices sh-pass');
  row.setAttribute('aria-live', 'polite');
  const lock = el('div', 'panel net-chip', t('Камера закреплена — смотрим вместе'));
  const pause = el('div', 'panel net-chip net-pause', t('Стол на паузе — ждём ведущего'));
  const lost = el('button', 'panel net-chip net-lost');
  lost.type = 'button';
  lost.addEventListener('click', press);
  row.append(lost, pause, lock);
  for (const chip of [lost, pause, lock]) chip.hidden = true;
  row.hidden = true;
  hud.appendChild(row);
  const settle = (): void => {
    const any = !lock.hidden || !pause.hidden || !lost.hidden;
    row.hidden = !any;
    document.body.classList.toggle('has-notice', any);
  };
  return {
    show(s, _name) {
      lock.hidden = !s.camLock;
      pause.hidden = s.paused !== true;
      settle();
    },
    link(text) {
      lost.hidden = text === null;
      if (text !== null && lost.textContent !== text) lost.textContent = text;
      // an open panel makes room for it (session.css)
      document.body.classList.toggle('link-lost', text !== null);
      settle();
    },
  };
}

/** What a player is told when the GM flips a switch, each with the switch it is about; the camera lock shows for itself. */
export function switchToasts(before: Settings, after: Settings, _name: string): Array<[text: string, about: string]> {
  const out: Array<[string, string]> = [];
  if (after.lockSheets !== before.lockSheets) out.push([after.lockSheets ? t('Ведущий закрыл листы от правки') : t('Листы снова можно править'), 'sheets']);
  if ((after.paused === true) !== (before.paused === true)) out.push([after.paused ? t('Ведущий поставил стол на паузу') : t('Пауза кончилась, играем дальше'), 'pause']);
  return out;
}

/**
 * The table admits players by their personal links and this page has no key it knows (none, an old one, a mistyped
 * one): a card that says so, over the scene, until the page reloads. Shown once however often it is asked for. The link
 * can be pasted into it: a table opened from the home screen of a phone has no address bar, and on an iPhone it does not
 * see what the browser remembers. `had`: the page has a link, and the table knows it no more; 'another': it was given in place of one that did
 * not fit. `typed`: it was at the
 * table, and stays as it is while the new link is waited for.
 */
export function showKeyNeeded(open: (key: string) => void = useKey, had: 'link' | 'another' | null = null, typed = false): void {
  if (document.querySelector('.net-key[data-modal]')) return;
  const back = el('div', 'net-join net-key');
  back.setAttribute('data-modal', '');
  back.setAttribute('role', 'alertdialog');
  const card = el('form', 'panel net-join-card');
  const input = el('input');
  input.placeholder = t('Вставьте свою ссылку');
  input.setAttribute('aria-label', t('Ваша личная ссылка'));
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('autocapitalize', 'off');
  const wrong = el('p', 'net-wrong', '');
  wrong.setAttribute('role', 'alert');
  wrong.hidden = true;
  const go = el('button', 'btn primary', t('Войти'));
  go.type = 'submit';
  card.append(
    el('h2', '', had === null ? t('Нужна личная ссылка от ведущего') : had === 'another' ? t('Эта ссылка тоже не подходит') : t('Ваша личная ссылка не подходит')),
    el('p', 'muted', had === null ? t('За этот стол входят только по своей ссылке. Откройте ссылку, которую прислал вам ведущий; если она перестала работать, попросите у него новую.')
      : had === 'another' ? t('Проверьте, что это последняя ссылка, которую прислал ведущий, и что она скопирована целиком. Если всё так, попросите у него новую и вставьте её сюда.')
      : t('Ведущий сменил её, или она скопирована не целиком. Попросите у него новую и вставьте её сюда.')),
    ...(typed ? [el('p', 'muted', t('Не закрывайте страницу: набранное на ней сохранится, когда вы войдёте.'))] : []),
    input, wrong, go,
    // the other language is a page loaded anew, and this one holds what is typed
    ...(typed ? [] : [langLink('link', () => input)]),
  );
  retype('link', input);
  input.addEventListener('input', () => (wrong.hidden = true));
  card.addEventListener('submit', (e) => {
    e.preventDefault();
    const key = keyInText(input.value);
    wrong.textContent = key === null ? t('В этом тексте нет личного ключа. Скопируйте ссылку целиком, вместе с тем, что стоит после «#».') : '';
    wrong.hidden = key !== null;
    if (key !== null) open(key);
  });
  back.appendChild(card);
  document.body.appendChild(back);
}

/** Dialog asking for the player's name; resolves with the trimmed name. `beside`: `prefill` plays in another tab of this browser. */
export function askName(prefill = '', beside = false): Promise<string> {
  return new Promise((resolve) => {
    const back = el('div', 'net-join');
    // the scene's keys stay off while the name is typed
    back.setAttribute('data-modal', '');
    const form = el('form', 'panel net-join-card');
    const input = el('input');
    input.maxLength = 24;
    input.setAttribute('autocomplete', 'nickname');
    input.placeholder = t('Ваш ник игрока');
    input.value = prefill;
    retype('nick', input);
    input.required = true;
    const go = el('button', 'btn primary', t('Войти'));
    go.type = 'submit';
    const wrong = el('p', 'net-wrong', t('Напишите ник: без него стол вас не узнает.'));
    wrong.setAttribute('role', 'alert');
    wrong.hidden = true;
    input.addEventListener('input', () => (wrong.hidden = true));
    form.append(
      el('h2', '', beside ? t('Кто играет в этой вкладке?') : t('Ваш ник игрока')),
      el('p', 'muted', beside ? t`В соседней вкладке уже играет «${prefill}». Если вы другой игрок, напишите свой ник. Если это вы, нажмите «Войти».`
        : t('По нику стол узнаёт вас и ваших персонажей. Пишите его одинаково на всех устройствах. Это ваш ник, а не имя персонажа.')),
      input,
      wrong,
      go,
      langLink('nick', () => input),
    );
    back.appendChild(form);
    document.body.appendChild(back);
    window.setTimeout(() => {
      input.focus();
      // the first letter typed takes the place of the other one's nick
      if (beside) input.select();
    }, 50);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = input.value.trim();
      // the browser's own check takes spaces for a name
      wrong.hidden = name !== '';
      if (!name) return input.focus();
      back.remove();
      resolve(name);
    });
  });
}
