// The GM's page and the server, the same on the 3D and the 2D client: the line «Сеть» in «Настройки», «На связи: 2 из
// 6» with the players' link in «Игроки» (and its QR code, link-code.ts), the toasts of a lost and a regained link, and
// who is online. Without cloudflared the console says how to get it, as the window of the server does.

import { nothing, render } from 'lit-html';
import type { PlayersLink, RosterEntry } from '../../shared/protocol.ts';
import type { SessionSocket } from '../net/protocol.ts';
import { curtain, onCurtain } from '../net/scene-curtain.ts';
import { SILENT_TEXT, watchSilence } from '../net/silence.ts';
import { el } from '../net/ui.ts';
import './net.css';
import { codeButton, codeView, onCode } from './link-code.ts';
import type { Table } from '../table/table.ts';
import type { GmTableHosts } from './table/gm-table.ts';
import { partyRows } from './table/party-tab.ts';
import { t } from '../../shared/i18n.ts';

/** The connection line of a page of another protocol. */
const STALE_TEXT = t('Страница устарела — обновите её (Ctrl+F5)');

/**
 * «На связи: 2 из 6»: the names online out of the players the table knows (`known`: names online, owners of player
 * characters, names allowed to act). A player on a laptop and a phone is one player with two screens.
 */
export function onlineText(roster: readonly RosterEntry[], known: number): string {
  const screens = roster.reduce((a, r) => a + r.screens, 0);
  const of = Math.max(known, roster.length);
  const line = of === 0 ? t('На связи: никого') : t`На связи: ${roster.length} из ${of}`;
  return screens === roster.length ? line : t`${line} · экранов: ${screens}`;
}

export interface GmLink {
  /** Connected, and a page of the server's protocol. */
  live(): boolean;
  /** Who is online now, one entry per name. */
  roster(): readonly RosterEntry[];
  /** After every change of the link or of the roster. */
  onChange(fn: () => void): void;
}

/** Who the players' link works for, when that is not everybody. */
export function linkText({ url, reach, others = [], cloudflared }: PlayersLink): string {
  const more = others.length > 0 ? t` Если не открывается, попробуйте другой адрес этого компьютера: ${others.join(', ')}.` : '';
  switch (reach) {
    case 'web': return '';
    case 'here': return t('Стол открыт только на этом компьютере. Чтобы пустить игроков, запустите его через start.cmd (start.sh).');
    case 'offline': return t('Компьютер не подключён к сети, игрокам сюда не попасть. Подключитесь, и ссылка появится здесь сама.');
    case 'soon': return url === null ? t('Ссылка для интернета готовится и появится здесь сама.')
      : t`Ссылка для интернета готовится и появится здесь сама. Пока вы видите ссылку для домашней сети: через интернет она не откроется.${more}`;
    case 'home': return cloudflared !== undefined
      ? t`Ссылка работает у тех, кто в вашей домашней сети. Через интернет стол не открыть: на компьютере со столом нет программы cloudflared.${more}`
      : t`Ссылка работает у тех, кто в вашей домашней сети. Для игры через интернет поставьте cloudflared и запустите стол через start.cmd (start.sh).${more}`;
  }
}

export function mountGmLink(table: Table, socket: SessionSocket, hosts: GmTableHosts, toast: (text: string) => void): GmLink {
  let online = false;
  /** Until the first connect or a failed attempt the link is not lost, only not made yet. */
  let tried = false;
  let roster: RosterEntry[] = [];
  const listeners: Array<() => void> = [];

  // ── Connection («Настройки») ──────────────────────────────────────────────
  const head = el('div', 'gm-net-head');
  head.dataset.state = 'connecting';
  const headText = el('span', '', t('Подключение к серверу…'));
  head.append(el('span', 'net-dot'), headText);
  const netItem = el('div', 'gm-item gm-net-item');
  const netTitle = el('div', 'gm-item-t');
  netTitle.appendChild(el('b', '', t('Сеть')));
  netItem.append(netTitle, head);
  hosts.settings.appendChild(netItem);

  // ── Who is online and the players' link («Игроки») ────────────────────────
  const onlineLine = el('b', 'gm-online', t('Подключение к серверу…'));
  const onlineItem = el('div', 'gm-item gm-online-item');
  const onlineTitle = el('div', 'gm-item-t');
  onlineTitle.appendChild(onlineLine);

  /** A field to copy from, with its button. */
  const copyButton = (from: HTMLInputElement): HTMLButtonElement => {
    const button = el('button', 'btn', t('Копировать'));
    button.type = 'button';
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(from.value);
        button.textContent = t('Скопировано');
      } catch {
        from.select();
        button.textContent = 'Ctrl+C';
      }
      window.setTimeout(() => (button.textContent = t('Копировать')), 1600);
    });
    return button;
  };
  const linkRow = el('div', 'gm-link');
  const linkInput = el('input');
  linkInput.readOnly = true;
  linkInput.setAttribute('aria-label', t('Ссылка для игроков'));
  const codeAct = el('span');
  const codeHost = el('div');
  linkRow.append(linkInput, copyButton(linkInput), codeAct);
  const linkNote = el('p', 'gm-note');
  /** How to get cloudflared: a command to copy, or the page that tells (Linux has no single command). */
  const how = el('div', 'gm-how');
  const howInput = el('input');
  howInput.readOnly = true;
  howInput.setAttribute('aria-label', t('Команда, которая ставит cloudflared'));
  const howRow = el('div', 'gm-link');
  howRow.append(howInput, copyButton(howInput));
  const howPage = el('a', '', t('Как поставить cloudflared'));
  howPage.target = '_blank';
  howPage.rel = 'noreferrer';
  const howText = el('p', 'gm-note');
  const howAfter = el('p', 'gm-note', t('Потом закройте окно стола и запустите стол снова: ссылка для интернета появится здесь.'));
  how.append(howText, howRow, howPage, howAfter);
  /** The bare link admits nobody once the table has a roster: then each player's own link is in the list below. */
  let keyed = false;
  let lastLink: PlayersLink = { url: null, reach: 'here' };
  const drawCode = (): void => {
    const { url, reach } = lastLink;
    const bare = url !== null && !keyed;
    render(bare ? codeButton(url) : nothing, codeAct);
    render(bare ? codeView(url, t('Наведите камеру телефона: откроется стол, дальше игрок назовёт себя.'), reach !== 'web') : nothing, codeHost);
  };
  const setHow = ({ reach, cloudflared }: PlayersLink): void => {
    how.hidden = cloudflared === undefined || reach !== 'home';
    if (cloudflared === undefined) return;
    const page = cloudflared.startsWith('https://');
    howText.textContent = page ? t('Поставьте программу, как написано на этой странице.') : t('Поставьте программу этой командой: скопируйте её, вставьте в окно терминала и нажмите Enter.');
    howRow.hidden = page;
    howPage.hidden = !page;
    if (page) howPage.href = cloudflared;
    else howInput.value = cloudflared;
  };
  const setLink = (link: PlayersLink) => {
    lastLink = link;
    linkRow.hidden = !link.url || keyed;
    linkInput.value = link.url ?? '';
    linkNote.textContent = linkText(link);
    linkNote.hidden = linkNote.textContent === '';
    setHow(link);
    drawCode();
  };
  onCode(drawCode);
  setLink(lastLink);
  linkNote.hidden = true;
  onlineItem.append(onlineTitle, linkRow, codeHost, linkNote, how);
  hosts.players.appendChild(onlineItem);

  const live = (): boolean => online && table.store.phase() !== 'stale';
  const silent = watchSilence(socket, live, () => setHead());
  const setHead = (): void => {
    // a page of another protocol: the store is stale (refused handshake or snapshot), and only a reload helps
    const stale = table.store.phase() === 'stale';
    head.dataset.state = live() ? (silent() ? 'connecting' : 'online') : stale || tried ? 'offline' : 'connecting';
    const away = stale ? STALE_TEXT : tried ? t('Нет связи с сервером') : t('Подключение к серверу…');
    headText.textContent = live() ? (silent() ? SILENT_TEXT : t('На связи с сервером')) : away;
    onlineLine.textContent = live() ? onlineText(roster, partyRows(table.store).length) : away;
    for (const fn of listeners) fn();
  };

  // «Настройки» and «Игроки» say it too, but the console is often closed: the loss and the return are toasts
  let toldLost = false;
  const tellLost = (): void => {
    // a table on its way to another scene is not lost
    if (toldLost || curtain.up()) return;
    toldLost = true;
    toast(t('Нет связи с сервером…'));
  };
  onCurtain((up) => {
    if (!up && !online) tellLost();
  });
  socket.on('connect', () => {
    online = true;
    tried = true;
    setHead();
    if (toldLost) toast(t('Связь восстановлена'));
    toldLost = false;
  });
  socket.on('connect_error', (err) => {
    tried = true;
    setHead();
    // refused for another protocol: the reload layer says it, the link is not lost
    if (err?.message === 'protocol') return;
    // a first link that cannot be made; the attempts after a drop are told once with the drop
    tellLost();
  });
  socket.on('disconnect', () => {
    online = false;
    setHead();
    tellLost();
  });
  socket.on('snapshot', (s) => {
    roster = s.roster;
    keyed = s.you.keyed === true || (s.players?.length ?? 0) > 0;
    setLink(s.link ?? lastLink);
    setHead();
  });
  socket.on('roster', (list) => {
    roster = list;
    setHead();
  });
  socket.on('link', setLink);
  socket.on('players', (list) => {
    keyed = list.length > 0;
    setLink(lastLink);
  });
  // a player who gets a character, or a name allowed to act in «Партия», joins the count of the party («из N»)
  table.store.on(['chars', 'settings', 'phase'], setHead);
  setHead();

  return {
    live,
    roster: () => roster,
    onChange(fn) {
      listeners.push(fn);
    },
  };
}
