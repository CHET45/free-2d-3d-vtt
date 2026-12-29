// The lobby of the players' page: which character this screen plays. It opens by itself only when there is a choice
// to make, evaluated whenever the page becomes ready, and from the status button. At a table that admits players by
// their personal links it only lists the player's own characters: no name to type, nothing to create or claim.

import { html, nothing } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { colorHexForName, defaultLook } from '../../../shared/figure.ts';
import { nameKey } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import { defaultSettings } from '../../../shared/model.ts';
import { t } from '../../../shared/i18n.ts';
import type { Id } from '../../../shared/model.ts';
import type { Waiting } from '../../../shared/protocol.ts';
import type { CharView } from '../../../shared/view.ts';
import { langLink, retype } from '../../shell/lang-link.ts';
import { focusReturn, keepTabInModals, typed } from '../../shell/focus.ts';
import { byLink } from '../state/can.ts';
import { charsNamed } from '../state/identity.ts';
import { parseText } from '../state/parse.ts';
import type { Table } from '../table.ts';
import { errorText } from './errors.ts';
import { avatar, enterBlock } from './parts.ts';
import { mountView, type Tpl } from './view.ts';

const UNNAMED = defaultSettings().title;

export interface Lobby {
  /** Opened by hand (the status button): Escape and the close button may close it. */
  open(): void;
  close(): void;
  refresh(): void;
}

/** «не больше 4 персонажей», but «не больше 1 персонажа» and «21 персонажа». */
const characters = (n: number): string => (n % 10 === 1 && n % 100 !== 11 ? 'персонажа' : 'персонажей'); // lang: as is
/** Error texts start in lower case for toasts; on their own line they start a sentence. */
const sentence = (text: string): string => text.charAt(0).toLocaleUpperCase('ru') + text.slice(1);

const clearInvalid = (e: Event) => (e.currentTarget as HTMLElement).removeAttribute('aria-invalid');

/**
 * A `.lobby[data-modal]` layer on document.body; while it is there the arbiter leaves the keyboard to it. `busyHere`: this
 * page changes itself whose the characters are.
 */
export function mountLobby(table: Table, busyHere: () => boolean = () => false): Lobby {
  const { store } = table;
  const host = document.createElement('div');
  document.body.appendChild(host);

  let isOpen = false;
  let byHand = false;
  let step: 'main' | 'rename' = 'main';
  /** The first snapshot has arrived. */
  let seen = store.phase() === 'ready';
  /** Actions whose server answer is awaited: 'create', 'rename', 'claim:<id>'. */
  const busy = new Set<string>();
  let claimNote: string | null = null;
  let createNote: string | null = null;
  let renameNote: string | null = null;
  let mainNote: string | null = null;
  let nameInput: HTMLInputElement | null = null;
  let renameInput: HTMLInputElement | null = null;

  // Ref callbacks keep one identity: lit calls a new callback on every render
  const takeName = (el?: Element) => {
    nameInput = el instanceof HTMLInputElement ? el : null;
    if (nameInput) retype('char', nameInput);
  };
  const takeRename = (el?: Element) => {
    renameInput = el instanceof HTMLInputElement ? el : null;
    const input = renameInput;
    if (input) queueMicrotask(() => {
      input.focus();
      input.select();
    });
  };
  const takeCard = (el?: Element) => {
    if (el instanceof HTMLElement) queueMicrotask(() => {
      const now = document.activeElement;
      // opened by the server while somebody types: the words go on into their field, Tab leads here
      if (!byHand && now !== null && typed(now)) return;
      if (!el.contains(now)) el.focus();
    });
  };

  /** He closed it without choosing: a link that comes back asks him no more. */
  let shut = false;
  /** Gives the focus back to what had it before the lobby opened (the menu's button), once it closes. */
  let giveBack: (() => void) | null = null;

  function show(manual: boolean): void {
    if (!isOpen) {
      keepTabInModals();
      giveBack = focusReturn(() => host);
      isOpen = true;
      shut = false;
      byHand = manual;
      step = 'main';
      claimNote = createNote = renameNote = mainNote = null;
    } else if (manual) {
      byHand = true;
    }
    view.refresh();
  }

  function close(): void {
    if (!isOpen) return;
    // a field that still holds an edit commits on blur, before it leaves the page
    const active = document.activeElement;
    if (active instanceof HTMLElement && host.contains(active)) active.blur();
    isOpen = false;
    byHand = false;
    view.refresh();
    giveBack?.();
    giveBack = null;
  }

  function shutIt(): void {
    shut = true;
    close();
  }

  /** No lobby when the choice is made already or one character makes it. `again`: the link came back, and nothing else. */
  function decide(again = false): void {
    // the words stay until the page is told of the table, whatever was chosen here before
    if (store.atDoor()) return show(false);
    if (store.mainChar() !== null || store.watching()) {
      if (!byHand) close();
      return;
    }
    if (store.me().role === 'player') {
      const mine = store.myChars();
      if (mine.length === 1) {
        store.setMainChar(mine[0].id);
        table.toast(t`Вы играете за персонажа «${mine[0].name}»`);
        if (!byHand) close();
        return;
      }
    }
    if (!again || !shut) show(false);
  }

  /** Puts the character played on the scene when it may be; says why when acting is what stops it. */
  function enterIfAllowed(id: Id): Promise<unknown> | undefined {
    if (store.canEnter(id)) return table.enterScene(id);
    // a figurine already on the scene is no reason to speak
    const why = store.phase() === 'ready' && store.tokensOf(id).length === 0 ? enterBlock(table, id) : null;
    if (why !== null) table.toast(why);
    return undefined;
  }

  async function play(id: Id): Promise<void> {
    store.setWatching(false);
    store.setMainChar(id);
    close();
    await enterIfAllowed(id);
  }

  async function claim(id: Id): Promise<void> {
    const key = `claim:${id}`;
    busy.add(key);
    claimNote = null;
    view.refresh();
    const res = await store.claimChar(id);
    busy.delete(key);
    if (!res.ok) {
      claimNote = sentence(errorText(res));
      view.refresh();
      return;
    }
    await play(id);
  }

  async function create(): Promise<void> {
    const input = nameInput;
    if (!input || busy.has('create')) return;
    const name = parseText(input.value, { max: LIMITS.charName, required: true });
    if (name === undefined) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    busy.add('create');
    createNote = null;
    view.refresh();
    // a standee in the player's own colour: a figurine is its picture, the portrait once uploaded
    const look = defaultLook(undefined, undefined, colorHexForName(store.me().name));
    const res = await store.createChar({ kind: 'pc', name, init: { look } });
    busy.delete('create');
    if (!res.ok) {
      createNote = sentence(errorText(res));
      view.refresh();
      return;
    }
    input.value = '';
    store.setWatching(false);
    store.setMainChar(res.id);
    close();
    void enterIfAllowed(res.id);
    table.openSheet({ char: res.id, token: null }, { fresh: true });
  }

  /**
   * «Это я» on a character whose name the player typed for his own: the page takes its owner's name (nothing is carried,
   * the typed name holds nothing) and plays that character.
   */
  async function identify(c: CharView): Promise<void> {
    const owner = c.owner;
    if (owner === null || busy.has('rename')) return;
    busy.add('rename');
    mainNote = null;
    view.refresh();
    const res = await store.rename(owner, false);
    busy.delete('rename');
    if (!res.ok) {
      mainNote = sentence(errorText(res));
      view.refresh();
      return;
    }
    table.toast(t`Вы вошли как «${res.name}»`);
    if (store.myChars().some((x) => x.id === c.id)) await play(c.id);
    else view.refresh();
  }

  function watch(): void {
    store.setWatching(true);
    store.setMainChar(null);
    // at the door there is nothing to see yet: it asks first (`askToWatch`), and closes once it is shown the table
    if (!store.atDoor()) close();
  }

  /** The link to the server, by its number: each has its own word of who watches. */
  let link = 0;
  let askedOn = -1;
  let watchNote: string | null = null;
  /** A page at the door that chose to watch says so, once a link: the server keeps the choice for the link alone. */
  async function askToWatch(): Promise<void> {
    if (!store.atDoor() || !store.watching() || store.phase() !== 'ready' || askedOn === link) return;
    const on = (askedOn = link);
    watchNote = null;
    view.refresh();
    const res = await store.watchDoor();
    // the link went meanwhile: it is asked anew over the next one
    if (on !== link) return;
    askedOn = -1;
    if (!res.ok && store.atDoor()) {
      store.setWatching(false);
      watchNote = sentence(errorText(res));
    }
    view.refresh();
  }

  function toRename(): void {
    step = 'rename';
    renameNote = null;
    view.refresh();
  }

  function back(): void {
    step = 'main';
    view.refresh();
  }

  /** `carry`: his characters go with him; false: he is another player at the same computer, and they stay where they are. */
  async function rename(carry: boolean): Promise<void> {
    const input = renameInput;
    if (!input || busy.has('rename')) return;
    const to = parseText(input.value, { max: LIMITS.playerName, required: true });
    if (to === undefined) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    const hadCharacters = store.myChars().length > 0;
    const fromKey = nameKey(store.me().name);
    busy.add('rename');
    renameNote = null;
    view.refresh();
    const res = await store.rename(to, carry);
    busy.delete('rename');
    if (!res.ok) {
      renameNote = sentence(errorText(res));
      view.refresh();
      return;
    }
    table.toast(carry && hadCharacters ? t`Теперь вы «${res.name}». Перенесено персонажей: ${res.carried}` : t`Теперь вы «${res.name}»`);
    // a new spelling of the same name keeps its characters: the server carries nothing because nothing has to move
    const leftBehind = carry && res.carried === 0 && hadCharacters && nameKey(res.name) !== fromKey;
    mainNote = leftBehind ? t`Имя «${res.name}» уже занято: персонажи остались за прежним именем.` : null;
    step = 'main';
    view.refresh();
  }

  // On the document, not on the lobby: after a click on the backdrop the focus is on the body. An Escape the lobby
  // does not use goes on.
  const onKey = (e: KeyboardEvent) => {
    if (!isOpen || e.key !== 'Escape') return;
    if (step === 'rename') back();
    else if (byHand && !store.atDoor()) shutIt();
    else return;
    e.stopPropagation();
  };
  document.addEventListener('keydown', onKey);

  const row = (c: CharView, action: Tpl): Tpl => html`<div class="lobby-row">
    ${avatar(c, 40, table.assetUrl)}
    <div class="lobby-who"><b>${c.name}</b>${c.subtitle ? html`<span class="muted">${c.subtitle}</span>` : nothing}</div>
    ${action}
  </div>`;

  /** The campaign's name over the question, once the GM gave it one. */
  function heading(): Tpl {
    const { title } = store.campaign();
    return html`${title === UNNAMED ? nothing : html`<p class="lobby-campaign">${title}</p>`}<h2 id="lobby-title">${t('Кем вы играете?')}</h2>`;
  }

  /** The name typed is taken and does not know this browser: the GM lets it in. */
  function waitStep({ name, state }: Waiting, offline: boolean): Tpl {
    return html`<h2 id="lobby-title">${state === 'refused' ? t('Ведущий не пустил это устройство') : t('Ждём ведущего')}</h2>
      <p class="lobby-lead" role="status">${state === 'refused'
        ? t`Под именем «${name}» играют с другого устройства. Если это вы, скажите ведущему и через минуту попроситесь ещё раз.`
        : html`${t`Под именем «${name}» уже играли с другого устройства.`} ${state === 'asked'
          ? t('Ведущий видит вашу просьбу: как только он пустит вас, стол откроется сам.')
          : t('Ведущий сейчас не на связи: он увидит просьбу, когда придёт. Страницу можно не закрывать.')}`}</p>
      <p class="hint">${t('Другой браузер, окно инкогнито или очищенная память браузера для стола тоже новое устройство.')}</p>
      ${watchNote ? html`<p class="lobby-error" role="alert">${watchNote}</p>` : nothing}
      <div class="lobby-actions"><button class="btn" type="button" ?disabled=${store.atDoor() && (offline || askedOn === link)} @click=${watch}>${t('Смотреть без персонажа')}</button>
        <button class="btn" type="button" ?disabled=${offline} @click=${toRename}>${t('Сменить имя')}</button>
        ${state === 'refused' ? html`<button class="btn primary" type="button" @click=${() => location.reload()}>${t('Попроситься ещё раз')}</button>` : nothing}</div>`;
  }

  function guestStep(offline: boolean): Tpl {
    return html`${heading()}
      <p class="lobby-lead">${t('Вы зашли как гость: имя пустое или служебное. Смените имя, чтобы играть.')}</p>
      <div class="lobby-actions"><button class="btn primary" type="button" ?disabled=${offline} @click=${toRename}>${t('Сменить имя')}</button></div>`;
  }

  /** A table of personal links: the characters the GM gave this player, or word that none is given yet. */
  function keyedStep(offline: boolean): Tpl {
    const me = store.me();
    const mine = store.myChars();
    return html`${heading()}
      <p class="lobby-lead">${mine.length ? t`${me.name}, выберите персонажа — его увидят остальные за столом.` : t`${me.name}, добро пожаловать за стол.`}</p>
      ${offline ? html`<p class="lobby-note">${t('Нет связи с сервером — список появится, как только она вернётся.')}</p>` : nothing}
      ${mainNote ? html`<p class="lobby-note" role="status">${mainNote}</p>` : nothing}
      ${mine.length
        ? html`<section class="lobby-sec"><h3>${t('Ваши персонажи')}</h3>
            ${repeat(mine, (c) => c.id, (c) => row(c, html`<button class="btn primary" type="button" ?disabled=${offline} @click=${() => void play(c.id)}>${t('Играть')}</button>`))}
          </section>`
        : html`<p class="empty lobby-none">${t('Ведущий ещё не выдал вам персонажа. Он появится здесь сам, как только ведущий его назначит.')}</p>`}
      <div class="lobby-actions"><button class="btn" type="button" @click=${watch}>${t('Смотреть без персонажа')}</button></div>`;
  }

  function mainStep(): Tpl {
    const me = store.me();
    if (!seen) return html`${heading()}<p class="lobby-lead muted">${t('Загружаю персонажей…')}</p>`;
    const offline = store.phase() !== 'ready';
    if (byLink(me)) return keyedStep(offline);
    const wait = store.waiting();
    if (wait) return waitStep(wait, offline);
    if (me.role === 'spectator') return guestStep(offline);
    const mine = store.myChars();
    const policy = store.campaign().policy;
    const free = policy.claims ? store.freeChars() : [];
    const full = mine.filter((c) => c.kind === 'pc').length >= policy.maxOwned;
    const creating = busy.has('create');
    // a character's name typed for the player's own: its owner's characters, offered before anything else
    const named = mine.length ? [] : charsNamed(me.name, store.chars());
    const canCreate = store.canCreate();
    return html`${heading()}
      <p class="lobby-lead">${mine.length || free.length || named.length || canCreate ? t`${me.name}, выберите персонажа — его увидят остальные за столом.` : t`${me.name}, добро пожаловать за стол.`}</p>
      ${offline ? html`<p class="lobby-note">${t('Нет связи с сервером — список появится, как только она вернётся.')}</p>` : nothing}
      ${mainNote ? html`<p class="lobby-note" role="status">${mainNote}</p>` : nothing}
      ${named.length
        ? html`<section class="lobby-sec lobby-named"><h3>${t('Это ваш персонаж?')}</h3>
            <p class="hint">${t`«${me.name}» — имя персонажа, а стол узнаёт игроков по нику. Нажмите «Это я», и вы войдёте под ником его игрока.`}</p>
            ${repeat(named, (c) => c.id, (c) => html`<div class="lobby-row">
              ${avatar(c, 40, table.assetUrl)}
              <div class="lobby-who"><b>${c.name}</b><span class="muted">${t`игрок: ${c.owner}`}</span></div>
              <button class="btn primary" type="button" ?disabled=${offline || busy.has('rename')} @click=${() => void identify(c)}>${t('Это я')}</button>
            </div>`)}
          </section>`
        : nothing}
      ${mine.length
        ? html`<section class="lobby-sec"><h3>${t('Ваши персонажи')}</h3>
            ${repeat(mine, (c) => c.id, (c) => row(c, html`<button class="btn primary" type="button" ?disabled=${offline} @click=${() => void play(c.id)}>${t('Играть')}</button>`))}
          </section>`
        : nothing}
      ${free.length || claimNote
        ? html`<section class="lobby-sec"><h3>${t('Свободные персонажи')}</h3>
            <p class="hint">${t`Их подготовил ведущий. Заберите своего — он закрепится за именем «${me.name}».`}</p>
            ${mine.length || named.length ? nothing : html`<p class="hint">${t`Уже играли здесь, а своего персонажа не видите? Проверьте ник: сейчас вы «${me.name}».`} <button class="btn link" type="button"
              ?disabled=${offline} @click=${toRename}>${t('Исправить')}</button></p>`}
            ${repeat(free, (c) => c.id, (c) => row(c, html`<button class="btn" type="button"
              ?disabled=${offline || busy.has(`claim:${c.id}`) || !store.canClaim(c.id)} @click=${() => void claim(c.id)}>${t('Забрать')}</button>`))}
            ${claimNote ? html`<p class="lobby-error" role="alert">${claimNote}</p>` : nothing}
          </section>`
        : nothing}
      ${!mine.length && !free.length && !named.length
        ? html`<p class="empty">${canCreate
          ? t('За вашим именем пока нет персонажей. Создайте нового или попросите ведущего выдать готового.')
          : t`За ником «${me.name}» пока нет персонажей. Попросите ведущего выдать вам персонажа — он появится здесь сам. Если ошиблись в нике, смените его ниже.`}</p>`
        : nothing}
      ${full ? html`<p class="hint">${t`За одним именем не больше ${policy.maxOwned} ${characters(policy.maxOwned)}.`}</p>` : nothing}
      ${canCreate || creating
        ? html`<section class="lobby-sec"><h3>${t('Новый персонаж')}</h3>
            <div class="lobby-create">
              <input class="inp" placeholder=${t('Имя персонажа')} aria-label=${t('Имя персонажа')} maxlength=${LIMITS.charName} ?disabled=${creating}
                ${ref(takeName)} @input=${clearInvalid} @keydown=${(e: KeyboardEvent) => e.key === 'Enter' && void create()}>
              <button class="btn primary" type="button" ?disabled=${offline || creating} @click=${() => void create()}>${creating ? t('Создаю…') : t('Создать')}</button>
            </div>
            ${createNote ? html`<p class="lobby-error" role="alert">${createNote}</p>` : nothing}
          </section>`
        : nothing}
      <div class="lobby-actions"><button class="btn" type="button" @click=${watch}>${t('Смотреть без персонажа')}</button></div>
      <p class="lobby-foot">${t`Вы вошли как «${me.name}».`} <button class="btn link" type="button" ?disabled=${offline} @click=${toRename}>${t('Сменить имя')}</button></p>`;
  }

  function renameStep(): Tpl {
    const me = store.me();
    const off = store.phase() !== 'ready' || busy.has('rename');
    const mine = store.myChars();
    // with characters Enter only leads to the question, never to an answer: somebody else at the same computer would take them away unawares
    const enter = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter') return;
      if (mine.length === 0) return void rename(true);
      e.preventDefault();
      host.querySelector<HTMLElement>('.lobby-whose')?.focus();
    };
    return html`<h2 id="lobby-title">${t('Новое имя')}</h2>
      ${mine.length ? html`<p class="hint lobby-whose" tabindex="-1">${mine.length > 1 ? t`За ником «${me.name}» персонажи: ${mine.map((c) => c.name).join(', ')}. Вы берёте их с собой или вы другой игрок за этим компьютером?`
        : t`За ником «${me.name}» персонаж «${mine[0].name}». Вы берёте его с собой или вы другой игрок за этим компьютером?`}</p>` : nothing}
      <input class="inp" aria-label=${t('Новое имя')} maxlength=${LIMITS.playerName} .value=${me.role === 'player' ? me.name : ''}
        ${ref(takeRename)} @input=${clearInvalid} @keydown=${enter}>
      ${renameNote ? html`<p class="lobby-error" role="alert">${renameNote}</p>` : nothing}
      <div class="lobby-actions">
        <button class="btn" type="button" @click=${back}>${t('Отмена')}</button>
        ${mine.length ? html`<button class="btn" type="button" ?disabled=${off} @click=${() => void rename(false)}>${t('Я другой игрок')}</button>
        <button class="btn primary" type="button" ?disabled=${off} @click=${() => void rename(true)}>${mine.length > 1 ? t('Взять их с собой') : t('Взять его с собой')}</button>`
          : html`<button class="btn primary" type="button" ?disabled=${off} @click=${() => void rename(true)}>${t('Сменить')}</button>`}
      </div>`;
  }

  const otherLang = langLink('char', () => nameInput);
  const view = mountView(host, store, ['phase', 'chars', 'campaign', 'settings', 'selection'], () => {
    if (!isOpen) return nothing;
    return html`<div class="lobby" data-modal role="dialog" aria-modal="true" aria-labelledby="lobby-title">
      <div class="panel lobby-card" tabindex="-1" ${ref(takeCard)}>
        ${!store.atDoor() && (byHand || store.me().role === 'player') ? html`<button class="icon-btn small lobby-close" type="button" aria-label=${t('Закрыть')} @click=${shutIt}>×</button>` : nothing}
        ${step === 'rename' && !byLink(store.me()) ? renameStep() : mainStep()}
        <p class="lobby-foot">${otherLang}</p>
      </div>
    </div>`;
  });

  // a character the GM gives while the lobby waits on its own is played at once, as one owned at the start would be
  // Closed, it opens for one whom the GM left without a character, and one given to him is played at once.
  let mine = new Map<Id, string>();
  store.on(['chars', 'phase'], (change) => {
    const before = mine;
    mine = new Map(store.myChars().map((c) => [c.id, c.name]));
    if (change.topic !== 'chars' || !seen || busy.has('rename') || store.renaming() !== null || store.phase() !== 'ready') return;
    if (isOpen) {
      if (!byHand && step === 'main') decide();
      return;
    }
    if (busyHere() || store.watching() || store.waiting() !== null || store.me().role !== 'player' || store.mainChar() !== null) return;
    const gone = [...before].find(([id]) => !mine.has(id));
    if (gone === undefined && [...mine.keys()].every((id) => before.has(id))) return;
    decide();
    if (!isOpen || gone === undefined) return;
    const [id, name] = gone;
    const now = store.char(id);
    mainNote = now === undefined ? t`Персонаж «${name}» удалён` : now.owner ? t`Персонаж «${now.name}» теперь у игрока «${now.owner}»` : t`Персонаж «${now.name}» больше не ваш`;
    view.refresh();
  });

  // behind the words of a page at the door nothing of the scene shows (style.css); who plays or watches while he waits sees on
  const shade = (): void => void document.body.classList.toggle('at-door', store.atDoor());
  shade();
  let dark = store.atDoor();
  // the GM is asked: the page says so; let in, it asks whom to play as after any joining
  let waited = store.waiting() !== null;
  let askedFor = store.waiting()?.name ?? '';
  store.on('selection', () => {
    shade();
    const was = dark;
    dark = store.atDoor();
    void askToWatch();
    const waits = store.waiting() !== null;
    if (waits && waited && was !== dark) {
      // shown the table as a watcher, or sent back to the door for want of room
      if (dark) show(false);
      else if (store.watching() && step === 'main') close();
    }
    askedFor = store.waiting()?.name ?? askedFor;
    if (waits === waited) return;
    waited = waits;
    if (waits) {
      if (step === 'rename') back();
      if (dark || !store.watching()) show(false);
    } else if (store.me().role === 'player') {
      store.setWatching(false);
      // he may have taken another name instead: then nobody let him in
      if (nameKey(store.me().name) === nameKey(askedFor)) table.toast(t`Ведущий пустил вас под именем «${store.me().name}»`);
      decide();
    }
  });

  let phase = store.phase();
  store.on('phase', () => {
    const before = phase;
    phase = store.phase();
    if (before === 'ready' && phase !== 'ready') link++;
    if (phase !== 'ready' || before === 'ready') return;
    seen = true;
    decide(true);
    void askToWatch();
  });
  if (seen) decide();
  void askToWatch();

  return { open: () => show(true), close, refresh: () => view.refresh() };
}
