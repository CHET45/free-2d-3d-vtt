// The players' page and the server, the same on the 3D and the 2D client: the line «На связи · Имя» and what it does
// when pressed, the refusals of the handshake (a full table, a personal link needed, the screen sent away), the
// switches the GM turns and their toasts, the name and the personal key of this page.

import type { Settings } from '../../shared/model.ts';
import { isPhone, onPhone } from '../shell/phone.ts';
import type { TableHost } from '../table/host.ts';
import type { Table } from '../table/table.ts';
import { sendLate } from '../table/ui/late.ts';
import type { SessionSocket } from './protocol.ts';
import { forgetTyped } from '../shell/lang-link.ts';
import { keepAwake } from './awake.ts';
import { deviceSecret } from './device.ts';
import { cameBy, keep, keepKey, kept, KEY_OF_STORE, keyOf, keyRefused, laterKey, NAME_STORE, onLinkOpened, PAGE_STORE, TAB_STORE, tryKey, useKey } from './player-key.ts';
import { nameKey } from '../../shared/ids.ts';
import { PROTOCOL } from './protocol.ts';
import { SILENT_TEXT, watchSilence } from './silence.ts';
import { answerBeside, nickBeside } from './tab-beside.ts';
import { mountTabTitle } from './tab-title.ts';
import { followTableLang } from './table-lang.ts';
import { askName, createNotices, el, showKeyNeeded, switchToasts } from './ui.ts';
import { t } from '../../shared/i18n.ts';

/** The name this tab plays under; '' before it has one. */
const tabName = (): string => kept(TAB_STORE, NAME_STORE) ?? '';
/**
 * The name this tab plays under, else the last one of this browser: two players at one computer have a tab each. '' without one.
 * With a personal link (`key`) the last one may be another player, so it is the name the link let in, '' when nobody here knows it.
 */
export function loadName(key: string | null = null): string {
  if (key === null) return tabName() || (kept(PAGE_STORE, NAME_STORE) ?? '');
  const last = cameBy(PAGE_STORE);
  return tabName() || (cameBy()?.name ?? (last?.key === key ? last.name : ''));
}
function saveName(name: string): void {
  for (const store of [TAB_STORE, PAGE_STORE]) keep(store, NAME_STORE, name);
}

/** The nick typed in this tab is not the one of the browser: the card on how to look around was closed by somebody else. */
let newHere = false;

/** Whether the table lets players in by their names, whatever links they keep; no answer is no. */
async function byNames(): Promise<boolean> {
  try {
    const res = await fetch('/scene.json', { cache: 'no-store', signal: AbortSignal.timeout(4_000) });
    return res.headers.get('x-entry') === 'names';
  } catch {
    return false;
  }
}

/**
 * The player's name: the one kept on this device, else asked; a table of personal links names him itself, and asks nobody. A new tab
 * beside one that plays under the kept name asks too: another player may have opened it.
 */
export async function pageName(key: string | null): Promise<string> {
  const stored = loadName(key);
  if (tabName() || (key !== null && !(await byNames()))) return stored;
  if (stored && !(await nickBeside(stored))) {
    // the tab stays with him from now on, whoever comes in beside it
    keep(TAB_STORE, NAME_STORE, stored);
    return stored;
  }
  const name = await askName(stored, stored !== '');
  newHere = stored !== '' && nameKey(name) !== nameKey(stored);
  saveName(name);
  return name;
}

/** So long a page that goes over to another link waits for the answers to its last edits. */
const SEND_MS = 5_000;

export interface PlayerLinkOptions {
  key: string | null;
  toast(text: string, about?: string): void;
  /** The switches as they are now (each snapshot and change): the 3D page locks its camera by `camLock`. */
  onSettings?(s: Settings): void;
}

/**
 * Mounts the status line and listens to the link; `start(name)` connects once the name is known. The socket must not
 * be connected yet (`connect('player', '', { autoConnect: false })`), so nothing the server sends is missed.
 */
export function mountPlayerLink(host: TableHost, socket: SessionSocket, table: Table, o: PlayerLinkOptions): { start(name: string): void } {
  const { toast } = o;
  let { key } = o;
  /** The table admits by personal links, as far as the page was told; one that admits by names does not look at a link kept from before. */
  let byLink = key !== null;
  answerBeside(tabName);
  const status = el('button', 'panel net-status');
  status.type = 'button';
  const text = el('span', 'net-text');
  status.append(el('span', 'net-dot'), text);
  // in the top-left row after the scene button, the notices on the line under it
  const { top, notices: noticeLine } = host.ui.shell;
  top.appendChild(status);
  const notices = createNotices(noticeLine, () => press());
  const { store } = table;
  /** By a personal link the lobby has his own characters alone: with one, and playing it, there is nothing to change. */
  const showTitle = (): void => {
    const mine = store.myChars().length;
    status.title = !byLink ? t('Щёлкните, чтобы сменить персонажа или имя')
      : mine > 1 || (mine === 1 && store.mainChar() === null) ? t('Щёлкните, чтобы сменить персонажа') : '';
  };
  showTitle();
  store.on(['phase', 'chars', 'selection'], showTitle);

  /** The store stays connecting until the first connect, so a link that cannot be made would never show as lost. */
  let failed = false;
  /**
   * Why the link is down when it is not a plain loss: a full table, the server sent this screen away, or the table
   * admits by personal links and this page has none it knows ('key': no attempt is made again).
   */
  let held: 'full' | 'busy' | 'screens' | 'watchers' | 'key' | null = null;
  const HELD_TEXT = {
    full: t('Стол заполнен — пробую снова…'),
    busy: t('Слишком много подключений — пробую снова…'),
    key: t('Нужна личная ссылка от ведущего'),
    screens: t('Имя открыто на других экранах — нажмите, чтобы вернуться'),
    watchers: t('Слишком много экранов без имени — нажмите, чтобы вернуться'),
  } as const;
  const silent = watchSilence(socket, () => store.phase() === 'ready', () => showStatus());
  let linkLine: string | null = null;
  const scene = document.title;
  const titled = mountTabTitle(store, scene);
  const showStatus = (): void => {
    const phase = store.phase();
    const name = store.me().name;
    // two players at one computer have a tab each and tell them apart by the nick
    if (phase === 'ready' && name) titled(`${name} · ${scene}`);
    const [state, label] =
      phase === 'stale' ? ['offline', t('Страница устарела — обновите её (Ctrl+F5)')]
      : held && phase !== 'ready' ? ['offline', HELD_TEXT[held]]
      : phase === 'ready' && silent() ? ['connecting', SILENT_TEXT]
      : phase === 'ready' && store.waiting() ? ['connecting', t`Ждём ведущего · ${store.waiting()!.name}`]
      : phase === 'ready' ? ['online', name ? t`На связи · ${name}` : t('На связи')]
      : phase === 'offline' || (phase === 'connecting' && failed) ? ['offline', t('Нет связи — переподключаюсь…')]
      : ['connecting', t('Подключение…')];
    status.dataset.state = state;
    text.textContent = label;
    // on a phone the status is a dot (session.css): a link that is down is told in words as well
    const line = state === 'offline' && isPhone() ? label : null;
    if (line === linkLine) return;
    linkLine = line;
    notices.link(line);
    // the notices take no room by themselves: what stands under them is placed anew
    host.ui.shell.relayout();
  };
  onPhone(showStatus);
  // a rename inside the lobby is told as a change of selection
  store.on(['phase', 'selection'], showStatus);
  // Socket.IO gives up after a refusal in the handshake and after the server drops the screen: the page comes back itself
  socket.on('connect_error', (err) => {
    failed = true;
    // another protocol: the store turns stale, and no attempt of this page can pass the handshake any more
    if (err?.message === 'protocol') held = null;
    if (err?.message === 'key') {
      held = 'key';
      if (keyRefused()) another = true;
      keyNeeded();
    }
    const again = err?.message;
    if (again === 'full' || again === 'busy') {
      held = again;
      setTimeout(() => {
        if (held === again) socket.connect();
      }, 5_000);
    }
    showStatus();
  });
  socket.on('connect', () => {
    held = null;
  });
  /** The page has been at the table: what is typed on it waits for the link (engine/table/state/outbox.ts). */
  let played = false;
  /** By another link this name answers: a page of somebody else begins anew. */
  let cutAs: string | null = null;
  /** The key was given in place of one that did not fit. */
  let another = false;
  const keyNeeded = (): void => {
    const later = laterKey();
    if (later !== null) comeBackBy(later);
    else showKeyNeeded(comeBackBy, another ? 'another' : key ? 'link' : null, played);
  };
  /** The new link in place of the one the GM changed; a page that has shown nothing yet begins anew by it. */
  function comeBackBy(fresh: string): void {
    another = held === 'key';
    if (!played) return useKey(fresh, another);
    sendLate();
    document.querySelector('.net-key[data-modal]')?.remove();
    cutAs = store.me().name;
    key = fresh;
    byLink = true;
    tryKey(fresh);
    showTitle();
    if (typeof socket.auth === 'object') socket.auth = { ...socket.auth, key: fresh };
    socket.connect();
  }
  // a link opened in this very tab: what is typed leaves by the old one first, or waits for the new
  onLinkOpened(async (fresh) => {
    if (played && fresh === key && held !== 'key') return;
    if (played && store.phase() === 'ready') {
      sendLate();
      store.sendNow(false);
      for (const end = Date.now() + SEND_MS; store.unsent() && store.phase() === 'ready' && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
      socket.disconnect();
    }
    comeBackBy(fresh);
  });
  // the new link of this player was opened beside this page: it comes back as well
  globalThis.addEventListener?.('storage', (e) => {
    const later = held === 'key' && e.key === KEY_OF_STORE ? laterKey() : null;
    if (later !== null) comeBackBy(later);
  });
  /** A page opened anew, a link that was lost: the page comes back by this name. */
  const comeBackAs = (name: string): void => {
    // the name of a link is of this tab alone
    if (byLink) keep(TAB_STORE, NAME_STORE, name);
    // another tab may have another player of this browser: his name stays the last one
    else if (tabName() !== name) saveName(name);
    if (typeof socket.auth === 'object') socket.auth = { ...socket.auth, name };
  };
  socket.on('snapshot', ({ you, waiting }) => {
    forgetTyped();
    played = true;
    another = false;
    byLink = you.keyed === true;
    showTitle();
    // somebody else's link: the page begins anew, once the words that were lost with the name are read
    if (cutAs !== null && you.name !== cutAs) return table.whenRead(() => location.reload());
    cutAs = null;
    // a table that admits by names has not looked at the key
    if (key && byLink && you.role === 'player') {
      keepKey(key);
      keyOf(you.name);
    }
    // the name it waits for too: with the old one a reload would take the request away from the GM
    if (waiting) comeBackAs(waiting.name);
    else if (you.role === 'player') comeBackAs(you.name);
  });
  // a name taken in the window of characters; a snapshot tells the store first, and only then this page how the table admits
  let myName = '';
  store.on('selection', () => queueMicrotask(() => {
    const { role, name } = store.me();
    if (name === myName) return;
    myName = name;
    if (role === 'player' && !store.waiting()) comeBackAs(name);
  }));
  socket.on('waiting', (w) => {
    if (w) comeBackAs(w.name);
  });
  // the GM gave this player a personal link: the page plays on and comes back by it
  socket.on('key', (given, kept?: () => void) => {
    key = given;
    byLink = true;
    keepKey(given);
    if (store.me().role === 'player' && store.me().name) keyOf(store.me().name);
    if (typeof socket.auth === 'object') socket.auth = { ...socket.auth, key: given };
    kept?.();
    showTitle();
    toast(t('Ведущий дал вам личную ссылку. Этот браузер её запомнил: входите, как раньше'));
  });
  let sentAway: 'screens' | 'watchers' | 'key' | null = null;
  socket.on('bye', (reason) => {
    // a television has a link of its own (engine/net/tv/link.ts)
    if (reason !== 'tv') sentAway = reason;
  });
  socket.on('disconnect', (reason) => {
    if (reason !== 'io server disconnect') return;
    if (sentAway) {
      held = sentAway;
      sentAway = null;
      if (held === 'key') keyNeeded();
    } else {
      setTimeout(() => socket.connect(), 1_000);
    }
    showStatus();
  });
  showStatus();
  // a phone: the screen stays lit at the table, and a page that comes back asks whether the link still lives
  store.on('phase', keepAwake(socket, () => store.phase() === 'ready', () => void table.clock.measure()));
  const press = (): void => {
    if (store.phase() === 'stale') {
      location.reload();
      return;
    }
    if (held === 'screens' || held === 'watchers') {
      socket.connect();
      return;
    }
    if (held === 'key') {
      keyNeeded();
      return;
    }
    table.openLobby();
  };
  status.addEventListener('click', press);

  // ── The table switches ────────────────────────────────────────────────────
  /** The name the switches are read for: during a rename the one asked for, since the permission it moved arrives first. */
  const viewer = (): string => store.renaming() ?? store.me().name;
  const showSwitches = (s: Settings): void => {
    o.onSettings?.(s);
    notices.show(s, viewer());
    // on a phone the notices take no room by themselves: what stands under them is placed anew
    host.ui.shell.relayout();
  };
  /** The switches as last told, and the name they were read for; the first snapshot is the state the page starts from, not news. */
  let told: Settings | null = null;
  let toldTo = viewer();
  // a rename emits 'settings' too: the notice is read again for the new name, and a permission it carried is no news
  store.on('settings', () => {
    const s = store.settings();
    const name = viewer();
    showSwitches(s);
    if (told && name === toldTo) for (const [line, about] of switchToasts(told, s, name)) toast(line, about);
    told = s;
    toldTo = name;
  });
  showSwitches(store.settings());
  followTableLang(table, { tv: false, line: noticeLine, relayout: () => host.ui.shell.relayout() });

  return {
    start(name) {
      const device = deviceSecret(PAGE_STORE);
      socket.auth = { role: 'player', name, ...(key ? { key } : {}), device, protocol: PROTOCOL };
      socket.connect();
      if (newHere) host.ui.openHelp();
      newHere = false;
    },
  };
}
