// The list of players in the console section «Игроки»: a row per player the table knows (one of the roster of personal
// links, a name on the line, an owner of a player character), whether they are online, the player characters they
// hold, «×» to take one back and «+ персонаж» to give one. Giving and taking set the character's owner (char:patch),
// which the server sends to the player's page at once. A player of the roster has his personal link with «Копировать»,
// «Новый ключ» (the old link stops working and his open pages are cut off) and «Удалить»; «Добавить игрока» puts a name
// on the roster, and the first one closes the table to typed names (campaign/players.json, requests `players:set`). Under
// them the link of the screen for a television (`tv:set`): it shows what the players' characters see, and takes no presses.

import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, PlayerKey } from '../../../shared/model.ts';
import type { Knock, PlayersLink, PlayersOp, RosterEntry, Snapshot, TvLink, TvOp } from '../../../shared/protocol.ts';
import type { CharView } from '../../../shared/view.ts';
import { parseText } from '../../table/state/parse.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { twoStep } from '../../table/ui/parts.ts';
import { mountView } from '../../table/ui/view.ts';
import type { Tpl, View } from '../../table/ui/view.ts';
import { heard, locale, t } from '../../../shared/i18n.ts';

const collator = new Intl.Collator('ru');

export interface PlayerLine {
  name: string;
  /** Screens open now under this name; 0: not online. */
  screens: number;
  /** The player characters this name owns. */
  chars: Array<{ id: Id; name: string }>;
  /** The key of his personal link when he is on the roster. */
  key?: string;
}

/**
 * One line per player by name key, online first, then by name: every player of the roster, every name on the line and
 * every owner of a player character.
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
  for (const c of chars) if (c.kind === 'pc' && c.owner) line(c.owner).chars.push({ id: c.id, name: c.name });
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

export function mountPlayersList(host: HTMLElement, table: Table, badge: (text: string) => void = () => {}): View {
  const { store } = table;
  const wire = store.wire;
  /** The roster with the keys: GM sockets only (snapshot `players`, event `players`). */
  let keys: PlayerKey[] = [];
  /** The link of the screen for a television; null: the GM made none. */
  let tv: TvLink | null = null;
  /** The site players open (tunnel or public address); null without one. */
  let site: string | null = null;
  /** The link works for anybody on the internet. */
  let web = false;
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
  /** The row whose «+ персонаж» list is open. */
  let open: string | null = null;
  /** A name just added: its list opens once the roster arrives with it. */
  let added: string | null = null;
  /** The row whose link was copied a moment ago. */
  let copied: string | null = null;
  let note: string | null = null;

  wire.on('snapshot', (s: Snapshot) => {
    keys = s.players ?? [];
    tv = s.tv ?? null;
    site = s.link?.url ?? null;
    web = s.link?.reach === 'web';
    hear(s.knocks ?? []);
    view.refresh();
  });
  wire.on('knocks', (list: Knock[]) => {
    hear(list);
    view.refresh();
  });
  wire.on('players', (list: PlayerKey[]) => {
    keys = list;
    if (added !== null && list.some((k) => sameName(k.name, added))) {
      open = added;
      added = null;
    }
    view.refresh();
  });
  wire.on('tv', (link: TvLink | null) => {
    tv = link;
    view.refresh();
  });
  wire.on('link', (link: PlayersLink) => {
    site = link.url;
    web = link.reach === 'web';
    view.refresh();
  });

  const give = (c: CharView, owner: string | null): void => {
    store.patchChar(c.id, { owner });
    table.toast(owner === null ? t`«${c.name}» больше ни за кем не закреплён` : t`«${c.name}» теперь у игрока ${owner}`);
    open = null;
    view.refresh();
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

  const addName = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const input = e.target as HTMLInputElement;
    const name = parseText(input.value, { max: LIMITS.playerName, required: true });
    if (name === undefined) {
      input.setAttribute('aria-invalid', 'true');
      return;
    }
    input.removeAttribute('aria-invalid');
    void addPlayer(name).then((ok) => {
      if (ok) input.value = '';
    });
  };
  const addPlayer = (name: string): Promise<boolean> => {
    added = name;
    return send({ kind: 'add', name }, t`Игрок ${name} добавлен: отправьте ему его личную ссылку`);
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
  /** A personal link for every name the table knows; the pages open now join again by them. */
  const giveLinks = async (names: string[]): Promise<void> => {
    for (const name of names) if (!(await send({ kind: 'add', name }, t`Игрок ${name}: ссылка готова`))) return;
    view.refresh();
  };

  const copy = async (name: string, link: string, input: HTMLInputElement | null): Promise<void> => {
    try {
      await navigator.clipboard.writeText(link);
      copied = name;
    } catch {
      input?.select();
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
      title=${c.owner ? t`Забрать у ${c.owner} и отдать ${l.name}` : t`Отдать ${l.name}`} @click=${() => give(c, l.name)}>${label}</button>`;
    return html`<div class="gm-assign gm-player-give-list">
      <div class="gm-assign-title">${t`Какого персонажа отдать ${l.name}?`}</div>
      ${free.length ? html`<div class="gm-assign-sub">${t('Свободные')}</div><div class="gm-picks">${free.map((c) => pick(c, c.name))}</div>` : nothing}
      ${taken.length ? html`<div class="gm-assign-sub">${t('У других игроков')}</div><div class="gm-picks">${taken.map((c) => pick(c, `${c.name} · ${c.owner}`))}</div>` : nothing}
      ${!free.length && !taken.length ? html`<p class="gm-empty">${t('Нет персонажей игроков. Создайте их в «Фигурках».')}</p>` : nothing}
      <button class="btn" type="button" @click=${() => { open = null; view.refresh(); }}>${t('Отмена')}</button>
    </div>`;
  };

  /** The personal link of a player of the roster, and what the GM does with it. */
  const linkRow = (l: PlayerLine & { key: string }, off: boolean): Tpl => {
    const link = personalLink(site ?? pageOrigin(), l.key);
    return html`<div class="gm-player-link">
      <input class="inp" readonly aria-label=${t`Личная ссылка ${l.name}`} .value=${link}>
      <button class="btn gm-player-copy" type="button"
        @click=${(e: Event) => void copy(l.name, link, (e.currentTarget as HTMLElement).previousElementSibling as HTMLInputElement | null)}
        >${copied === l.name ? t('Скопировано') : t('Копировать')}</button>
      <span class="gm-link-acts">${twoStep(t('Новый ключ'), t('Точно? Старая ссылка перестанет работать'), () => void send({ kind: 'rekey', name: l.name }, t`У игрока ${l.name} новая ссылка`),
        { cls: 'gm-player-rekey', title: t('Новая ссылка вместо старой: открытые по старой страницы отключатся'), disabled: off })}
      ${twoStep(t('Удалить'), t('Точно удалить из списка?'), () => void send({ kind: 'remove', name: l.name }, t`Игрок ${l.name} убран из списка`),
        { cls: 'danger gm-player-remove', title: t('Убрать игрока из списка: его ссылка перестанет работать, персонажи останутся за его именем'), disabled: off })}</span>
    </div>`;
  };

  /** The screen for a television: off until the GM makes its link. */
  const tvBlock = (off: boolean): Tpl => {
    const title = html`<b class="gm-player-name">${t('Экран для телевизора')}</b>`;
    if (tv === null) {
      return html`<div class="gm-item gm-tv"><div class="gm-item-t">${title}</div>
        <p class="gm-hint">${t('Отдельная ссылка для большого экрана в комнате: сцена на весь экран, как её видят все персонажи игроков вместе. Управлять столом с него нельзя.')}</p>
        <button class="btn gm-tv-new" type="button" ?disabled=${off} @click=${() => void sendTv({ kind: 'new' }, t('Ссылка для телевизора готова'))}>${t('Сделать ссылку')}</button></div>`;
    }
    const link = tvLink(site ?? pageOrigin(), tv.key);
    const sound = tv.sound === true;
    // nobody to look through: under the fog and past walls the screen stays dark
    const blind = !store.tokens().some((x) => (store.charOf(x.id)?.owner ?? '') !== '');
    return html`<div class="gm-item gm-tv" data-state=${tv.screens > 0 ? 'online' : 'offline'}>
      <div class="gm-item-t"><span class="net-dot"></span>${title}
        <span class="gm-player-state">${tv.screens > 1 ? t`включён · экранов: ${tv.screens}` : tv.screens === 1 ? t('включён') : t('никто не открыл')}</span></div>
      <div class="gm-player-link">
        <input class="inp" readonly aria-label=${t('Ссылка для телевизора')} .value=${link}>
        <button class="btn gm-tv-copy" type="button"
          @click=${(e: Event) => void copy(TV_ROW, link, (e.currentTarget as HTMLElement).previousElementSibling as HTMLInputElement | null)}
          >${copied === TV_ROW ? t('Скопировано') : t('Копировать')}</button>
        <span class="gm-link-acts">${twoStep(t('Новая ссылка'), t('Точно? Старая ссылка перестанет работать'), () => void sendTv({ kind: 'new' }, t('У телевизора новая ссылка: откройте её на нём')),
          { cls: 'gm-tv-new', title: t('Новая ссылка вместо старой: открытые по старой экраны отключатся'), disabled: off })}
        ${twoStep(t('Выключить'), t('Точно? Экран сразу отключится'), () => void sendTv({ kind: 'off' }, t('Экран для телевизора выключен')),
          { cls: 'danger gm-tv-off', title: t('Ссылка перестанет работать, открытые по ней экраны отключатся'), disabled: off })}</span>
      </div>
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
              <button class="gm-player-take" type="button" aria-label=${t`Забрать «${c.name}» у ${l.name}`} title=${t('Забрать персонажа у игрока')}
                ?disabled=${off} @click=${() => { const ch = chars.find((x) => x.id === c.id); if (ch) give(ch, null); }}>×</button></span>`)
          : html`<span class="gm-player-none">${t('персонажа нет')}</span>`}
        <button class="sh-chip gm-player-give" type="button" aria-expanded=${open !== null && sameName(open, l.name) ? 'true' : 'false'} ?disabled=${off}
          @click=${() => { open = open !== null && sameName(open, l.name) ? null : l.name; view.refresh(); }}>${t('+ персонаж')}</button>
      </div>
      ${key !== undefined
        ? linkRow({ ...l, key }, off)
        : html`<div class="gm-player-link"><button class="btn gm-player-invite" type="button" ?disabled=${off}
            title=${t('Добавить в список игроков и дать личную ссылку')} @click=${() => void addPlayer(l.name)}>${t('Дать личную ссылку')}</button></div>`}
      ${open !== null && sameName(open, l.name) ? choices(l, off) : nothing}
    </div>`;
  };

  const view = mountView(host, store, ['chars', 'tokens', 'settings', 'phase', 'roster'], () => {
    const off = store.phase() !== 'ready';
    const lines = playerLines(store.roster(), store.chars(), keys);
    const keyed = keys.length > 0;
    return html`<div class="gm-players-list">
      ${repeat(knocks, (k) => k.id, (k) => knockRow(k, off))}
      ${web && !keyed ? html`<div class="gm-item gm-open-link"><p class="gm-hint">${t('Стол открыт по общей ссылке: любой, у кого она есть, войдёт под свободным именем. Надёжнее дать каждому свою ссылку.')}</p>
        ${lines.length ? twoStep(t('Раздать личные ссылки'), t('Точно? Общая ссылка перестанет работать'), () => void giveLinks(lines.map((l) => l.name)),
          { cls: 'gm-give-links', title: t('Личная ссылка каждому игроку из списка ниже: скопируйте и отправьте их'), disabled: off }) : nothing}</div>` : nothing}
      <div class="gm-block-title">${t('Личные ссылки игроков')}</div>
      <p class="gm-hint gm-players-mode">${keyed
        ? t('Стол пускает игроков только по личным ссылкам: ссылка открывает стол под именем игрока, с его персонажами.')
        : t('Сейчас игроки входят по нику. Добавьте первого игрока — и стол будет пускать только по личным ссылкам.')}</p>
      ${keyed && !site ? html`<p class="gm-hint">${t('Ссылки построены по адресу этой страницы: другим компьютерам нужен адрес туннеля.')}</p>` : nothing}
      ${lines.length
        ? repeat(lines, (l) => l.name, (l) => row(l, off))
        : html`<p class="gm-empty">${t('Пока никого: добавьте игроков и отправьте каждому его ссылку.')}</p>`}
      ${note ? html`<p class="gm-error" role="alert">${note}</p>` : nothing}
      <label class="gm-field"><span>${t('Добавить игрока')}</span>
        <input class="inp gm-player-add" type="text" autocomplete="off" maxlength=${LIMITS.playerName} placeholder=${t('Имя и Enter')}
          ?disabled=${off} @keydown=${addName}></label>
      ${tvBlock(off)}
    </div>`;
  });
  return view;
}
