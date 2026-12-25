// The players' page and the server, the same on the 3D and the 2D client: the line «На связи · Имя» and what it does
// when pressed, the refusals of the handshake (a full table, a personal link needed, the screen sent away), the
// switches the GM turns and their toasts, the name and the personal key of this page.

import type { Settings } from '../../shared/model.ts';
import type { TableHost } from '../table/host.ts';
import type { Table } from '../table/table.ts';
import type { SessionSocket } from './protocol.ts';
import { checkReturn, createAwake, type ScreenLock } from './awake.ts';
import { deviceSecret } from './device.ts';
import { PROTOCOL } from './protocol.ts';
import { askName, createNotices, el, showKeyNeeded, switchToasts } from './ui.ts';
import { t } from '../../shared/i18n.ts';

const NAME_KEY = 'dnd3d-player-name';
/** The server answers a page that came back to the front within this long, or the link is made anew. */
const RETURN_MS = 3_000;

function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}
function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* private mode: asked again next time */
  }
}

/** The player's name: the one kept on this device, none with a personal link (the server names it), else asked. */
export function pageName(key: string | null): Promise<string> {
  const stored = loadName();
  return stored || key ? Promise.resolve(stored) : askName().then((n) => (saveName(n), n));
}

export interface PlayerLinkOptions {
  key: string | null;
  toast(text: string): void;
  /** The switches as they are now (each snapshot and change): the 3D page locks its camera by `camLock`. */
  onSettings?(s: Settings): void;
}

/**
 * Mounts the status line and listens to the link; `start(name)` connects once the name is known. The socket must not
 * be connected yet (`connect('player', '', { autoConnect: false })`), so nothing the server sends is missed.
 */
export function mountPlayerLink(host: TableHost, socket: SessionSocket, table: Table, o: PlayerLinkOptions): { start(name: string): void } {
  const { key, toast } = o;
  const status = el('button', 'panel net-status');
  status.type = 'button';
  const text = el('span', 'net-text');
  status.append(el('span', 'net-dot'), text);
  status.title = key ? t('Щёлкните, чтобы сменить персонажа') : t('Щёлкните, чтобы сменить персонажа или имя');
  // in the top-left row after the scene button, the notices on the line under it
  const { top, notices: noticeLine } = host.ui.shell;
  top.appendChild(status);
  const notices = createNotices(noticeLine);
  const { store } = table;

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
  const showStatus = (): void => {
    const phase = store.phase();
    const name = store.me().name;
    const [state, label] =
      phase === 'stale' ? ['offline', t('Страница устарела — обновите её (Ctrl+F5)')]
      : held && phase !== 'ready' ? ['offline', HELD_TEXT[held]]
      : phase === 'ready' && store.waiting() ? ['connecting', t`Ждём ведущего · ${store.waiting()!.name}`]
      : phase === 'ready' ? ['online', name ? t`На связи · ${name}` : t('На связи')]
      : phase === 'offline' || (phase === 'connecting' && failed) ? ['offline', t('Нет связи — переподключаюсь…')]
      : ['connecting', t('Подключение…')];
    status.dataset.state = state;
    text.textContent = label;
  };
  // a rename inside the lobby is told as a change of selection
  store.on(['phase', 'selection'], showStatus);
  // Socket.IO gives up after a refusal in the handshake and after the server drops the screen: the page comes back itself
  socket.on('connect_error', (err) => {
    failed = true;
    // another protocol: the store turns stale, and no attempt of this page can pass the handshake any more
    if (err?.message === 'protocol') held = null;
    if (err?.message === 'key') {
      held = 'key';
      showKeyNeeded();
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
  // let in under a name the GM was asked for: the page comes back by it
  socket.on('snapshot', ({ you }) => {
    if (key || you.role !== 'player') return;
    saveName(you.name);
    if (typeof socket.auth === 'object') socket.auth = { ...socket.auth, name: you.name };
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
      if (held === 'key') showKeyNeeded();
    } else {
      setTimeout(() => socket.connect(), 1_000);
    }
    showStatus();
  });
  showStatus();
  // a phone: the screen stays lit at the table, and a page that comes back asks whether the link still lives
  const awake = createAwake({
    lock: (globalThis.navigator as { wakeLock?: ScreenLock } | undefined)?.wakeLock,
    visible: () => document.visibilityState !== 'hidden',
  });
  const stayLit = (): void => awake.sync(store.phase() === 'ready');
  store.on('phase', stayLit);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') return;
    stayLit();
    void checkReturn({
      get connected() { return socket.connected; },
      get id() { return socket.id; },
      ping: () => socket.timeout(RETURN_MS).emitWithAck('time'),
      renew: () => void socket.disconnect().connect(),
    }, () => void table.clock.measure());
  });
  status.addEventListener('click', () => {
    if (store.phase() === 'stale') {
      location.reload();
      return;
    }
    if (held === 'screens' || held === 'watchers') {
      socket.connect();
      return;
    }
    if (held === 'key') {
      showKeyNeeded();
      return;
    }
    table.openLobby();
  });

  // ── The table switches ────────────────────────────────────────────────────
  /** The name the switches are read for: during a rename the one asked for, since the permission it moved arrives first. */
  const viewer = (): string => store.renaming() ?? store.me().name;
  const showSwitches = (s: Settings): void => {
    o.onSettings?.(s);
    notices.show(s, viewer());
  };
  /** The switches as last told, and the name they were read for; the first snapshot is the state the page starts from, not news. */
  let told: Settings | null = null;
  let toldTo = viewer();
  // a rename emits 'settings' too: the notice is read again for the new name, and a permission it carried is no news
  store.on('settings', () => {
    const s = store.settings();
    const name = viewer();
    showSwitches(s);
    if (told && name === toldTo) for (const line of switchToasts(told, s, name)) toast(line);
    told = s;
    toldTo = name;
  });
  showSwitches(store.settings());

  return {
    start(name) {
      const device = deviceSecret({ get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v) });
      socket.auth = { role: 'player', name, ...(key ? { key } : {}), device, protocol: PROTOCOL };
      socket.connect();
    },
  };
}
