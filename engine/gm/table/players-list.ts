// The list of players in the console section «Игроки»: a row per player the table knows (one of the roster of personal
// links, a name on the line, an owner of a player character), whether they are online, the player characters they
// hold, «×» to take one back and «+ персонаж» to give one. Giving and taking set the character's owner (char:patch),
// which the server sends to the player's page at once. A player of the roster has his personal link with «Копировать»,
// «Новый ключ» (the old link stops working and his open pages are cut off) and «Удалить»; «Добавить игрока» puts a name
// on the roster, and the first one closes the table to typed names (campaign/players.json, requests `players:set`): the GM
// is asked first, and gives links at once to everybody who plays. He reads there whose open pages get the link by
// themselves and play on (`RosterEntry.hand`, server/identity.ts), and whom he sends it to. Under them the link of the
// screen for a television (`tv:set`): it shows what the players' characters see, and takes no presses; a television that
// opened `/tv` gets it once the GM types the code on its screen here (`tv:connect`, server/tv-door.ts). Every link has
// «Показать код» (link-code.ts). «Помогает вести» lets a player of the roster turn the music or the turns for the GM
// (shared/permissions.ts `mayHelp`), for as long as he has that link; «Скопировать все личные ссылки» gives them as lines «имя — ссылка» with today's address.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { live } from 'lit-html/directives/live.js';
import { sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { AssetId, HelpWhat, Id, PlayerKey } from '../../../shared/model.ts';
import type { Knock, PlayersLink, PlayersOp, RosterEntry, Snapshot, TvLink, TvOp } from '../../../shared/protocol.ts';
import type { CharView } from '../../../shared/view.ts';
import { parseText } from '../../table/state/parse.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { codeButton, codeView, onCode, ownOnly } from '../link-code.ts';
import { twoStep } from '../../table/ui/parts.ts';
import { mountView } from '../../table/ui/view.ts';
import type { Tpl, View } from '../../table/ui/view.ts';
import { heard, locale, t } from '../../../shared/i18n.ts';

const collator = new Intl.Collator('ru');
const HELPS: readonly HelpWhat[] = ['music', 'turns'];

export interface PlayerLine {
  name: string;
  /** Screens open now under this name; 0: not online. */
  screens: number;
  /** The characters this name owns: those made for a player and the ready ones given to him. */
  chars: Array<{ id: Id; name: string }>;
  /** The key of his personal link when he is on the roster. */
  key?: string;
}

/**
 * One line per player by name key, online first, then by name: every player of the roster, every name on the line and
 * every owner of a character.
 */
export function playerLines(roster: readonly RosterEntry[], chars: readonly CharView[], keys: readonly PlayerKey[] = []): PlayerLine[] {
  const lines: PlayerLine[] = [];
  const line = (name: string): PlayerLine => {
    let l = lines.find((x) => sameName(x.name, name));
    if (!l) {
      l = { name, screens: 0, chars: [] };
      lines.push(l);
    }
    return l;
  };
  // the roster's spelling of a name is the one the table shows
  for (const k of keys) line(k.name).key = k.key;
  for (const r of roster) line(r.name).screens += r.screens;
  for (const c of chars) if (c.owner) line(c.owner).chars.push({ id: c.id, name: c.name });
  for (const l of lines) l.chars.sort((a, b) => collator.compare(a.name, b.name));
  return lines.sort((a, b) => Number(b.screens > 0) - Number(a.screens > 0) || collator.compare(a.name, b.name));
}

/** What «+ персонаж» offers to `name`: the player characters nobody holds first, then the ones another player holds. */
export function giveChoices(name: string, chars: readonly CharView[]): { free: CharView[]; taken: CharView[] } {
  const pcs = chars.filter((c) => c.kind === 'pc' && !sameName(c.owner, name)).sort((a, b) => collator.compare(a.name, b.name));
  return { free: pcs.filter((c) => c.owner === null), taken: pcs.filter((c) => c.owner !== null) };
}

/** `<site>/#key=<key>`: the site players use (the tunnel or the public address), else the address of this page. After `#` no server on the way reads it. */
export function personalLink(site: string, key: string): string {
  return `${site.replace(/\/+$/, '')}/#key=${key}`;
}

/** `<site>/?tv#key=<key>`: the page knows by the word that it is a television's, and keeps its key apart from a player's. */
export function tvLink(site: string, key: string): string {
  return `${site.replace(/\/+$/, '')}/?tv#key=${key}`;
}

/** Every personal link, a line «имя — ссылка» each, by name. */
export function allLinks(site: string, keys: readonly PlayerKey[]): string {
  return [...keys].sort((a, b) => collator.compare(a.name, b.name)).map((k) => `${k.name} — ${personalLink(site, k.key)}`).join('\n');
}

/** What is typed on a television by its remote: the shortest that opens the page of the code. */
export function tvAddress(site: string): string {
  return `${site.replace(/\/+$/, '').replace(/^http:\/\//i, '')}/tv`;
}

const pageOrigin = (): string => {
  try {
    return typeof location.origin === 'string' ? location.origin : '';
  } catch {
    return '';
  }
};

/** Those who wait at the door shown by name under the scene button; the rest are counted. */
const AT_DOOR = 3;
/** Which link was copied, when it is the television's: no name a player can have. */
const TV_ROW = '\0tv';
/** The same for the list of all links. */
const ALL_ROW = '\0all';

export function mountPlayersList(host: HTMLElement, table: Table, badge: (text: string) => void = () => {}): View & { hidden(): void } {
  const { store } = table;
  const wire = store.wire;
  /** The roster with the keys: GM sockets only (snapshot `players`, event `players`). */
  let keys: PlayerKey[] = [];
  /** The link of the screen for a television; null: the GM made none. */
  let tv: TvLink | null = null;
  /** The site players open (tunnel or public address); null without one. */
  let site: string | null = null;
  /** This computer in the home network, while the link leads through the internet. */
  let home: string | null = null;
  /** The link works for anybody on the internet. */
  let web = false;
  /** The link for the internet is on its way: the address of now is the home network's. */
  let soon = false;
  const setSite = (link: PlayersLink | null): void => {
    site = link?.url ?? null;
    home = link?.home ?? null;
    web = link?.reach === 'web';
    soon = link?.reach === 'soon';
  };
  /** The browser refused the clipboard (a page over plain http): the list stands in a field to copy by hand. */
  let byHand = false;
  /** Browsers that wait for the GM under a name that does not know them. */
  let knocks: Knock[] = [];
  const knocked = new Set<string>();
  const hear = (list: Knock[]): void => {
    knocks = list;
    badge(list.length > 0 ? String(list.length) : '');
    door.refresh();
    for (const k of list) {
      if (knocked.has(k.id)) continue;
      knocked.add(k.id);
      table.toast(t`${k.name} входит с нового устройства: ответьте вверху слева`);
    }
  };
  /** How many tracks are marked for the helper. */
  let marks = 0;
  /** The rows whose «+ персонаж» list is open: each until its player got a character or the GM closed it. */
  let open: string[] = [];
  const isOpen = (name: string): boolean => open.some((n) => sameName(n, name));
  const shut = (name: string): void => {
    open = open.filter((n) => !sameName(n, name));
    view.refresh();
  };
  /** A name just added: its list opens once the roster arrives with it. */
  let added: string | null = null;
  /** The row whose link was copied a moment ago. */
  let copied: string | null = null;
  let note: string | null = null;
  /** The first personal link, not given yet: the GM is told what it does to those who play by a typed name. `at`: where it was asked for, the player's row, the field for a new name, or the button for everybody. */
  let first: { name: string; at: 'row' | 'field' | 'all' } | null = null;

  wire.on('snapshot', (s: Snapshot) => {
    keys = s.players ?? [];
    tv = s.tv ?? null;
    marks = s.marks?.length ?? 0;
    setSite(s.link);
    hear(s.knocks ?? []);
    view.refresh();
  });
  wire.on('knocks', (list: Knock[]) => {
    hear(list);
    view.refresh();
  });
  wire.on('players', (list: PlayerKey[]) => {
    // a name taken off the roster and put back later starts closed
    open = open.filter((n) => !keys.some((k) => sameName(k.name, n)) || list.some((k) => sameName(k.name, n)));
    keys = list;
    if (list.length > 0) first = null;
    if (added !== null && list.some((k) => sameName(k.name, added))) {
      const name = added;
      added = null;
      if (!store.chars().some((c) => sameName(c.owner, name)) && !isOpen(name)) open.push(name);
    }
    view.refresh();
  });
  wire.on('sound:marks', (list: AssetId[]) => {
    marks = list.length;
    view.refresh();
  });
  wire.on('tv', (link: TvLink | null) => {
    tv = link;
    view.refresh();
  });
  wire.on('link', (link: PlayersLink) => {
    setSite(link);
    view.refresh();
  });

  const give = (c: CharView, owner: string | null): void => {
    store.patchChar(c.id, { owner });
    table.toast(owner === null ? t`«${c.name}» больше ни за кем не закреплён` : t`«${c.name}» теперь у игрока ${owner}`);
    shut(owner ?? '');
  };

  const send = async (op: PlayersOp, done: string): Promise<boolean> => {
    note = null;
    const r = await wire.request('players:set', { op });
    if (!r.ok) {
      note = t`Не получилось: ${r.code === 'taken' ? t('такой игрок уже есть в списке') : r.code === 'conflict' && r.msg ? heard(r.msg) : errorText(r)}`;
      view.refresh();
      return false;
    }
    table.toast(done);
    return true;
  };

  const sendTv = async (op: TvOp, done: string): Promise<void> => {
    note = null;
    const r = await wire.request('tv:set', { op });
    if (r.ok) table.toast(done);
    else note = t`Не получилось: ${r.code === 'conflict' && r.msg ? heard(r.msg) : errorText(r)}`;
    view.refresh();
  };

  /** Why the television was not connected: under the field of its code. */
  let tvNote: string | null = null;
  /** Said in sight: with the keyboard of a phone held sideways the line would be below the edge. */
  const refuseTv = (why: string): void => {
    tvNote = why;
    view.refresh();
    requestAnimationFrame(() => host.querySelector('.gm-tv .gm-error')?.scrollIntoView?.({ block: 'nearest' }));
  };
  const connectTv = async (): Promise<void> => {
    const input = host.querySelector<HTMLInputElement>('.gm-tv-code');
    if (!input) return;
    const code = input.value.replace(/\s/g, '');
    if (!/^\d{4}$/.test(code)) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return refuseTv(t('В коде четыре цифры: впишите те, что на экране телевизора.'));
    }
    input.removeAttribute('aria-invalid');
    tvNote = null;
    const r = await wire.request('tv:connect', { code });
    if (r.ok) {
      const now = host.querySelector<HTMLInputElement>('.gm-tv-code');
      if (now) now.value = '';
      table.toast(t('Код принят: телевизор сейчас откроет сцену. Если на нём снова код, впишите новый'));
      view.refresh();
    } else refuseTv(t`Не получилось: ${(r.code === 'conflict' || r.code === 'not-found') && r.msg ? heard(r.msg) : errorText(r)}`);
  };

  const addName = (): void => {
    const input = host.querySelector<HTMLInputElement>('.gm-player-add');
    if (!input) return;
    const name = parseText(input.value, { max: LIMITS.playerName, required: true });
    if (name === undefined) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    input.removeAttribute('aria-invalid');
    if (keys.length === 0 && store.roster().length > 0) {
      first = { name, at: 'field' };
      view.refresh();
      return;
    }
    void addPlayer(name).then((ok) => {
      if (ok) input.value = '';
    });
  };
  /** Whose open pages the server would give their links to now (`RosterEntry.hand`), of these names. */
  const byThemselves = (names: string[]): string[] => names.filter((n) => store.roster().some((r) => r.hand === true && sameName(r.name, n)));
  const addPlayer = async (name: string, also: string[] = []): Promise<boolean> => {
    added = name;
    const all = [name, ...also];
    const hand = byThemselves(all);
    const rest = all.filter((n) => !hand.includes(n));
    const ok = await send({ kind: 'add', name, ...(also.length > 0 ? { also } : {}), ...(hand.length > 0 ? { hand } : {}) },
      rest.length === 0 ? t('Личные ссылки готовы')
      : also.length > 0 ? t`Личные ссылки готовы. Отправьте их сами: ${rest.join(', ')}`
      : t`Игрок ${name} добавлен: отправьте ему его личную ссылку`);
    if (!ok) added = null;
    return ok;
  };
  /** What the first personal link does, asked before it is given: to `name`, or to everybody of `all`. */
  const askFirst = (name: string, off: boolean, all?: string[]): Tpl => {
    const others = (all ?? playerLines(store.roster(), [], keys).filter((l) => l.key === undefined).map((l) => l.name)).filter((n) => !sameName(n, name));
    const names = [name, ...others];
    const hand = byThemselves(names);
    const rest = names.filter((n) => !hand.includes(n));
    const give = (also: string[]): void => {
      const typed = first?.at === 'field';
      void addPlayer(name, also).then((ok) => {
        const input = host.querySelector<HTMLInputElement>('.gm-player-add');
        if (ok && typed && input) input.value = '';
      });
    };
    return html`<div class="gm-assign gm-first-link" role="group" aria-label=${t('Первая личная ссылка')}>
      <div class="gm-assign-title">${t('После этого стол пускает только по личным ссылкам: по одному имени больше не войти.')}</div>
      ${others.length && all === undefined ? html`<div class="gm-assign-title">${t`Сейчас без ссылки играют: ${others.join(', ')}. Дайте ссылки и им, иначе они выйдут из-за стола.`}</div>` : nothing}
      ${web ? html`<div class="gm-assign-sub">${t('Стол открыт в интернет: под чужим именем мог сесть посторонний, поэтому открытым страницам ссылки не раздаются.')}</div>` : nothing}
      ${hand.length ? html`<div class="gm-assign-sub">${t`Получат ссылку сами: ${hand.join(', ')}. Их страницы открыты и играют дальше. Убедитесь, что под этими именами сидят они.`}</div>` : nothing}
      ${rest.length ? html`<div class="gm-assign-sub">${t`Ссылку отправьте сами: ${rest.join(', ')}. Без неё за стол больше не войти.`}</div>` : nothing}
      ${all !== undefined
        ? html`<button class="btn primary gm-first-all" type="button" ?disabled=${off} @click=${() => give(others)}>${t('Дать ссылки всем')}</button>`
        : others.length
          ? html`<button class="btn primary gm-first-all" type="button" ?disabled=${off} @click=${() => give(others)}>${t('Дать ссылки всем, кто играет')}</button>
          <button class="btn gm-first-one" type="button" ?disabled=${off} @click=${() => give([])}>${t`Только игроку ${name}`}</button>`
          : html`<button class="btn primary gm-first-one" type="button" ?disabled=${off} @click=${() => give([])}>${t('Дать ссылку')}</button>`}
      <button class="btn" type="button" @click=${() => { first = null; view.refresh(); }}>${t('Отмена')}</button>
    </div>`;
  };
  /** A personal link asked for in the player's row: the first one closes the table to typed names, so the GM is asked. */
  const invite = (name: string): void => {
    if (keys.length > 0) {
      void addPlayer(name);
      return;
    }
    first = { name, at: 'row' };
    view.refresh();
  };

  const answer = async (k: Knock, ok: boolean): Promise<void> => {
    note = null;
    const r = await wire.request('player:admit', { id: k.id, ok });
    if (!r.ok) note = r.code === 'not-found' ? t`${k.name}: эта страница уже закрыта` : t`Не получилось: ${errorText(r)}`;
    else if (ok) table.toast(t`${k.name} за столом`);
    view.refresh();
  };
  const knockRow = (k: Knock, off: boolean): Tpl => html`<div class="gm-item gm-knock" data-knock=${k.id}>
      <div class="gm-item-t"><b>${k.name}</b> ${t('входит с нового устройства')} <span class="gm-player-state">${new Date(k.since).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}</span></div>
      <p class="gm-hint">${t('У этого имени есть персонажи. Спросите игрока, он ли это: устройство запомнится.')}</p>
      <div class="gm-picks"><button class="btn primary gm-knock-yes" type="button" ?disabled=${off} @click=${() => void answer(k, true)}>${t('Пустить')}</button>
        <button class="btn gm-knock-no" type="button" ?disabled=${off} @click=${() => void answer(k, false)}>${t('Отказать')}</button></div>
    </div>`;
  // who waits is seen with the console closed too: under the scene button, with the two answers
  const doorHost = document.createElement('div');
  doorHost.className = 'gm-door';
  doorHost.hidden = true;
  table.ctx.ui.shell.notices.appendChild(doorHost);
  const door = mountView(doorHost, store, ['phase'], () => {
    const off = store.phase() !== 'ready';
    doorHost.hidden = knocks.length === 0;
    if (knocks.length === 0) return nothing;
    return html`${repeat(knocks.slice(0, AT_DOOR), (k) => k.id, (k) => html`<div class="panel gm-door-row" role="group" aria-label=${t`${k.name} ждёт у стола`}>
        <span class="gm-door-name" title=${t('У этого имени есть персонажи, а устройство новое. Спросите игрока, он ли это')}><b>${k.name}</b> ${t('ждёт у стола')}</span>
        <button class="btn primary gm-door-yes" type="button" ?disabled=${off} @click=${() => void answer(k, true)}>${t('Пустить')}</button>
        <button class="btn gm-door-no" type="button" ?disabled=${off} @click=${() => void answer(k, false)}>${t('Отказать')}</button></div>`)}
      ${knocks.length > AT_DOOR ? html`<div class="panel gm-door-row">${t`и ещё ${knocks.length - AT_DOOR}: раздел «Игроки»`}</div>` : nothing}`;
  });
  const copy = async (name: string, link: string, input: HTMLInputElement | null): Promise<void> => {
    byHand = false;
    try {
      await navigator.clipboard.writeText(link);
      copied = name;
    } catch {
      input?.select();
      byHand = name === ALL_ROW;
      copied = null;
      table.toast(t('Скопируйте ссылку сами: Ctrl+C'));
    }
    view.refresh();
    window.setTimeout(() => {
      if (copied === name) copied = null;
      view.refresh();
    }, 1600);
  };

  const choices = (l: PlayerLine, off: boolean): Tpl => {
    const all = store.chars();
    const { free, taken } = giveChoices(l.name, all);
    const pick = (c: CharView, label: string): Tpl => html`<button class="gm-pick" type="button" data-char=${c.id} ?disabled=${off}
      title=${c.owner ? t`Сейчас у игрока ${c.owner}. Отдать игроку ${l.name}` : t`Отдать игроку ${l.name}`} @click=${() => give(c, l.name)}>${label}</button>`;
    return html`<div class="gm-assign gm-player-give-list">
      <div class="gm-assign-title">${t`${l.name}: какого персонажа отдать?`}</div>
      ${free.length ? html`<div class="gm-assign-sub">${t('Свободные')}</div><div class="gm-picks">${free.map((c) => pick(c, c.name))}</div>` : nothing}
      ${taken.length ? html`<div class="gm-assign-sub">${t('У других игроков')}</div><div class="gm-picks">${taken.map((c) => pick(c, `${c.name} · ${c.owner}`))}</div>` : nothing}
      ${!free.length && !taken.length ? html`<p class="gm-empty">${t('Нет персонажей игроков. Создайте их в «Фигурках».')}</p>` : nothing}
      <button class="btn" type="button" @click=${() => shut(l.name)}>${t('Отмена')}</button>
    </div>`;
  };

  /** All the personal links at once: after a start with a new address every one of them is another. */
  const allRow = (): Tpl => {
    const list = allLinks(site ?? pageOrigin(), keys);
    return html`<div class="gm-all-links">
      <button class="btn gm-copy-all" type="button" @click=${() => void copy(ALL_ROW, list, null)}>${copied === ALL_ROW ? t('Скопировано') : t('Скопировать все личные ссылки')}</button>
      ${byHand ? html`<textarea class="inp gm-all-text" readonly rows=${Math.min(8, keys.length + 1)} aria-label=${t('Все личные ссылки')}
        @focus=${(e: Event) => (e.currentTarget as HTMLTextAreaElement).select()} .value=${list}></textarea>` : nothing}
      <p class="gm-hint">${t('Список строками «имя — ссылка», с сегодняшним адресом. У кого весь список, тот может войти под любым именем из него.')}</p>
    </div>`;
  };
  /** Where the personal links open today, when that is not everywhere. */
  const reachHint = (): Tpl | typeof nothing => {
    const text = ownOnly(site ?? pageOrigin()) ? t('Личные ссылки открываются только на этом компьютере: игрокам их отправлять рано.')
      : soon ? t('Ссылка для интернета ещё готовится: пока здесь адрес домашней сети.')
      : !web ? t('Ссылки откроются только в вашей домашней сети.') : null;
    return text === null ? nothing : html`<p class="gm-hint gm-links-reach">${text}</p>`;
  };

  /** The personal link of a player of the roster, and what the GM does with it. */
  const linkRow = (l: PlayerLine & { key: string }, off: boolean): Tpl => {
    const link = personalLink(site ?? pageOrigin(), l.key);
    return html`<div class="gm-player-link">
      <input class="inp" readonly aria-label=${t`Личная ссылка игрока ${l.name}`} .value=${link}>
      <button class="btn gm-player-copy" type="button"
        @click=${(e: Event) => void copy(l.name, link, (e.currentTarget as HTMLElement).previousElementSibling as HTMLInputElement | null)}
        >${copied === l.name ? t('Скопировано') : t('Копировать')}</button>
      ${codeButton(link)}
      <span class="gm-link-acts">${twoStep(t('Новый ключ'), t('Точно? Старая ссылка перестанет работать'), () => void send({ kind: 'rekey', name: l.name }, t`У игрока ${l.name} новая ссылка`),
        { cls: 'gm-player-rekey', title: t('Новая ссылка вместо старой: открытые по старой страницы отключатся, «Помогает вести» выключится'), disabled: off })}
      ${twoStep(t('Удалить'), t('Точно удалить из списка?'), () => void send({ kind: 'remove', name: l.name }, t`Игрок ${l.name} убран из списка`),
        { cls: 'danger gm-player-remove', title: t('Убрать игрока из списка: его ссылка перестанет работать, персонажи останутся за его именем'), disabled: off })}</span>
    </div>${codeView(link, t`По этому коду стол откроется под именем «${l.name}»: покажите его только этому игроку.`, !web)}`;
  };

  /** What the player does for the GM: a switch for each thing. */
  const helpRow = (l: PlayerLine, off: boolean): Tpl => {
    const has = keys.find((k) => sameName(k.name, l.name))?.helps ?? [];
    const one = (what: HelpWhat, label: string, title: string): Tpl => html`<label class="gm-check" title=${title}><input type="checkbox" data-help=${what} .checked=${live(has.includes(what))} ?disabled=${off}
      @change=${(e: Event) => {
        const on = (e.currentTarget as HTMLInputElement).checked;
        const helps = HELPS.filter((x) => (x === what ? on : has.includes(x)));
        void send({ kind: 'helps', name: l.name, helps }, helps.length > 0 ? t`${l.name} помогает вести: ${helps.map((x) => (x === 'music' ? t('музыка') : t('ход и раунд'))).join(', ')}` : t`${l.name} больше не помогает вести`);
      }}> ${label}</label>`;
    return html`<div class="gm-player-helps" role="group" aria-label=${t`${l.name} помогает вести`}><span>${t('Помогает вести:')}</span>
      ${one('music', t('музыка'), t('Включает и останавливает музыку, меняет её громкость. Видит только дорожки, которые вы отметите для помощника в разделе «Музыка»'))}
      ${one('turns', t('ход и раунд'), t('Листает ход и раунд вперёд и назад. Ход фигурки, о которой не знает ни один игрок, пропускается, а вам приходит сообщение, кого пропустили'))}</div>
      ${has.includes('music') && marks === 0 ? html`<p class="gm-hint">${t('Отметьте для помощника дорожки в разделе «Музыка»: пока ни одной.')}</p>` : nothing}`;
  };

  /** A television opens the short address by hand, and the GM types here the code it shows. */
  const connectRow = (off: boolean): Tpl => {
    const at = home ?? site ?? pageOrigin();
    return html`<p class="gm-hint gm-tv-how">${t('Откройте на телевизоре этот адрес, на экране будет код из четырёх цифр:')} <b class="gm-tv-address">${tvAddress(at)}</b>${ownOnly(at) ? html` ${t('Он открывается только на этом компьютере.')}` : nothing}</p>
      <div class="gm-player-new gm-tv-connect">
        <label class="gm-field"><span>${t('Код с телевизора')}</span>
          <input class="inp gm-tv-code" type="text" inputmode="numeric" autocomplete="off" maxlength="8" ?disabled=${off}
            @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void connectTv(); } }}></label>
        <button class="btn gm-tv-connect-go" type="button" ?disabled=${off} @click=${() => void connectTv()}>${t('Подключить телевизор')}</button>
      </div>
      ${tvNote ? html`<p class="gm-error" role="alert">${tvNote}</p>` : nothing}`;
  };

  /** The screen for a television: off until the GM connects one or makes its link. */
  const tvBlock = (off: boolean): Tpl => {
    const title = html`<b class="gm-player-name">${t('Экран для телевизора')}</b>`;
    if (tv === null) {
      return html`<div class="gm-item gm-tv"><div class="gm-item-t">${title}</div>
        <p class="gm-hint">${t('Отдельная ссылка для большого экрана в комнате: сцена на весь экран, как её видят все персонажи игроков вместе. Управлять столом с него нельзя.')}</p>
        ${connectRow(off)}
        <button class="btn gm-tv-new" type="button" ?disabled=${off} @click=${() => void sendTv({ kind: 'new' }, t('Ссылка для телевизора готова'))}>${t('Сделать ссылку')}</button></div>`;
    }
    const link = tvLink(site ?? pageOrigin(), tv.key);
    const sound = tv.sound === true;
    // nobody to look through: under the fog and past walls the screen stays dark
    const blind = !store.tokens().some((x) => (store.charOf(x.id)?.owner ?? '') !== '');
    return html`<div class="gm-item gm-tv" data-state=${tv.screens > 0 ? 'online' : 'offline'}>
      <div class="gm-item-t"><span class="net-dot"></span>${title}
        <span class="gm-player-state">${tv.screens > 1 ? t`включён · экранов: ${tv.screens}` : tv.screens === 1 ? t('включён') : t('никто не открыл')}</span></div>
      ${connectRow(off)}
      <div class="gm-player-link">
        <input class="inp" readonly aria-label=${t('Ссылка для телевизора')} .value=${link}>
        <button class="btn gm-tv-copy" type="button"
          @click=${(e: Event) => void copy(TV_ROW, link, (e.currentTarget as HTMLElement).previousElementSibling as HTMLInputElement | null)}
          >${copied === TV_ROW ? t('Скопировано') : t('Копировать')}</button>
        ${codeButton(link)}
        <span class="gm-link-acts">${twoStep(t('Новая ссылка'), t('Точно? Старая ссылка перестанет работать'), () => void sendTv({ kind: 'new' }, t('У телевизора новая ссылка: откройте её на нём')),
          { cls: 'gm-tv-new', title: t('Новая ссылка вместо старой: открытые по старой экраны отключатся'), disabled: off })}
        ${twoStep(t('Выключить'), t('Точно? Экран сразу отключится'), () => void sendTv({ kind: 'off' }, t('Экран для телевизора выключен')),
          { cls: 'danger gm-tv-off', title: t('Ссылка перестанет работать, открытые по ней экраны отключатся'), disabled: off })}</span>
      </div>
      ${codeView(link, t('Наведите камеру устройства, которое станет экраном: планшета или телефона, подключённого к телевизору.'), !web)}
      <label class="gm-check"><input type="checkbox" class="gm-tv-sound" .checked=${sound} ?disabled=${off}
        @change=${() => void sendTv({ kind: 'sound', on: !sound }, sound ? t('Телевизор без звука') : t('На телевизоре есть звук'))}> ${t('Звук на телевизоре')}</label>
      <p class="gm-hint">${blind
        ? t('Телевизор смотрит глазами персонажей, у которых есть игрок. Сейчас на сцене таких нет: в тумане и за стенами он ничего не покажет. Раздайте персонажей выше.')
        : t('Камера сама держит в кадре всех персонажей игроков. «Смотрите сюда» наводит и её; пока игрокам запрещено двигать камеру, она остаётся там, куда вы её навели.')}</p>
    </div>`;
  };

  const row = (l: PlayerLine, off: boolean): Tpl => {
    const chars = store.chars();
    const key = l.key;
    return html`<div class="gm-item gm-player" data-name=${l.name} data-state=${l.screens > 0 ? 'online' : 'offline'}>
      <div class="gm-item-t"><span class="net-dot"></span><b class="gm-player-name">${l.name}</b>
        <span class="gm-player-state">${l.screens > 1 ? t`на связи · экранов: ${l.screens}` : l.screens === 1 ? t('на связи') : t('не на связи')}</span></div>
      <div class="gm-picks gm-player-chars">
        ${l.chars.length
          ? repeat(l.chars, (c) => c.id, (c) => html`<span class="sh-chip gm-player-char" data-char=${c.id}>${c.name}
              <button class="gm-player-take" type="button" aria-label=${t`Забрать «${c.name}» у игрока ${l.name}`} title=${t('Забрать персонажа у игрока')}
                ?disabled=${off} @click=${() => { const ch = chars.find((x) => x.id === c.id); if (ch) give(ch, null); }}>×</button></span>`)
          : html`<span class="gm-player-none">${t('персонажа нет')}</span>`}
        <button class="sh-chip gm-player-give" type="button" aria-expanded=${String(isOpen(l.name))} ?disabled=${off}
          @click=${() => {
            if (isOpen(l.name)) return shut(l.name);
            open.push(l.name);
            view.refresh();
          }}>${t('+ персонаж')}</button>
      </div>
      ${key !== undefined
        ? html`${linkRow({ ...l, key }, off)}${helpRow(l, off)}`
        : first?.at === 'row' && sameName(first.name, l.name) ? askFirst(l.name, off)
        : html`<div class="gm-player-link"><button class="btn gm-player-invite" type="button" ?disabled=${off}
            title=${t('Добавить в список игроков и дать личную ссылку')} @click=${() => invite(l.name)}>${t('Дать личную ссылку')}</button></div>`}
      ${isOpen(l.name) ? choices(l, off) : nothing}
    </div>`;
  };

  const view = mountView(host, store, ['chars', 'tokens', 'settings', 'phase', 'roster'], () => {
    const off = store.phase() !== 'ready';
    const lines = playerLines(store.roster(), store.chars(), keys);
    const keyed = keys.length > 0;
    return html`<div class="gm-players-list">
      ${repeat(knocks, (k) => k.id, (k) => knockRow(k, off))}
      ${web && !keyed ? html`<div class="gm-item gm-open-link"><p class="gm-hint">${t('Стол открыт по общей ссылке: любой, у кого она есть, войдёт под свободным именем. Надёжнее дать каждому свою ссылку.')}</p>
        ${lines.length === 0 ? nothing : first?.at === 'all' ? askFirst(lines[0].name, off, lines.map((l) => l.name))
          : html`<button class="btn gm-give-links" type="button" title=${t('Личная ссылка каждому игроку из списка ниже: скопируйте и отправьте их')} ?disabled=${off}
            @click=${() => { first = { name: lines[0].name, at: 'all' }; view.refresh(); }}>${t('Раздать личные ссылки')}</button>`}</div>` : nothing}
      <div class="gm-block-title">${t('Личные ссылки игроков')}</div>
      <div class="gm-player-new">
        <label class="gm-field"><span>${t('Добавить игрока')}</span>
          <input class="inp gm-player-add" type="text" autocomplete="off" maxlength=${LIMITS.playerName} placeholder=${t('Имя игрока')} ?disabled=${off}
            @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); addName(); } }}></label>
        <button class="btn gm-player-add-go" type="button" ?disabled=${off} @click=${addName}>${t('Добавить')}</button>
      </div>
      ${first?.at === 'field' ? askFirst(first.name, off) : nothing}
      ${note ? html`<p class="gm-error" role="alert">${note}</p>` : nothing}
      <details class="gm-desk gm-players-more"><summary>${t('Подробнее')}</summary>
        <p class="gm-hint gm-players-mode">${keyed
          ? t('Стол пускает игроков только по личным ссылкам: ссылка открывает стол под именем игрока, с его персонажами.')
          : t('Сейчас игроки входят по нику. Добавьте первого игрока — и стол будет пускать только по личным ссылкам.')}</p>
        <p class="gm-hint">${keyed ? t('«Помогает вести» у игрока ниже отдаёт ему музыку или ход и раунд. Он остаётся игроком и ничего тайного не видит.')
          : t('Помощник ведущего, который меняет музыку или листает ходы, бывает только за столом с личными ссылками.')}</p></details>
      ${keyed && !site && !ownOnly(pageOrigin()) ? html`<p class="gm-hint">${t('Ссылки ведут на адрес этой страницы. Проверьте, что он открывается и на других устройствах.')}</p>` : nothing}
      ${keys.length > 1 ? allRow() : nothing}
      ${keyed ? reachHint() : nothing}
      ${lines.length
        ? repeat(lines, (l) => l.name, (l) => row(l, off))
        : html`<p class="gm-empty">${t('Пока никого: добавьте игроков и отправьте каждому его ссылку.')}</p>`}
      ${tvBlock(off)}
    </div>`;
  });
  onCode(view.refresh);
  return {
    ...view,
    /** The section went out of sight: the list of all links does not wait there for the next look. */
    hidden() {
      if (!byHand) return;
      byHand = false;
      view.refresh();
    },
  };
}
