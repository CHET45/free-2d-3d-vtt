// «Показать картинку» of «Инструменты»: a letter, a portrait, a view of a place over the players' screens. The strip over
// the panel takes a picture (a file or an uploaded one), the words under it, which the players read, and to whom it goes:
// everyone or some of those on the line. The name of the file stays here: it may tell what the players should not know.
//
// Under it the deck: pictures prepared before the game with their words, in the order they will be shown. A press takes one
// up, «Показать следующую» shows the one after it. The server keeps the deck (server/shown.ts), the same on every GM screen.
//
// Its neighbour «Показать текст»: a letter, a note, an inscription — a title and a few paragraphs, the same `picture:show`
// without a picture, to the same choice of whom. The draft stays while the page lives.

import { html, nothing } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import type { TemplateResult } from 'lit-html';
import { assetUrl, sameName } from '../../../shared/ids.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { AssetId } from '../../../shared/model.ts';
import type { DeckPicture, Snapshot } from '../../../shared/protocol.ts';
import type { Table } from '../../table/table.ts';
import { finds, SEARCH_FROM } from '../../table/state/find.ts';
import { errorText } from '../../table/ui/errors.ts';
import { assetOf, pictureButtons, picturesButton } from '../picture-file.ts';
import type { PictureSource } from '../picture-file.ts';
import { t } from '../../../shared/i18n.ts';

export function mountShowPicture(table: Table): () => void {
  const { store } = table;
  let on = false;
  let picture: AssetId | null = null;
  let title = '';
  /** Nobody chosen: everyone. */
  let to: string[] = [];
  let busy = false;
  /** Something the GM showed is on the screens still, by the server's word: a television takes nothing off by itself. */
  let out = false;
  let deck: DeckPicture[] = [];
  /** The picture in the strip is this one of the deck; -1: it is none of them. */
  let card = -1;
  let find = '';
  const refresh = (): void => table.hudButtons.refresh();

  /** «Показать текст» is open; its title and text. */
  let writing = false;
  let heading = '';
  let letter = '';

  const toggle = (): void => {
    on = !on;
    writing = false;
    refresh();
  };
  const toggleText = (): void => {
    writing = !writing;
    on = false;
    refresh();
  };
  async function take(p: PictureSource): Promise<void> {
    busy = true;
    refresh();
    const r = await assetOf(table, p);
    busy = false;
    if (r.ok) {
      picture = r.id;
      title = '';
      card = -1;
    } else table.toast(r.error);
    refresh();
  }
  /** Shows a picture or a text to those chosen. */
  async function send(what: { asset: AssetId; title: string } | { title: string; text: string }): Promise<void> {
    busy = true;
    refresh();
    const names = to.length > 0 ? [...to] : null;
    const r = await store.wire.request<{ screens: number }>('picture:show', { ...what, to: names });
    busy = false;
    if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
    else {
      out = true;
      const pic = 'asset' in what;
      table.toast(r.screens === 0
        ? (pic ? t('Сейчас её никто не видит: этих игроков нет на связи. Картинка осталась в их журнале') : t('Сейчас его никто не видит: этих игроков нет на связи. Текст остался в их журнале'))
        : names === null ? (pic ? t('Картинка у всех на экране') : t('Текст у всех на экране'))
          : pic ? t`Картинку видят: ${names.join(', ')}` : t`Текст видят: ${names.join(', ')}`);
    }
    refresh();
  }
  async function show(): Promise<void> {
    if (picture === null || busy) return;
    void keepTitle();
    await send({ asset: picture, title: title.trim() });
  }
  async function showText(): Promise<void> {
    if (busy) return;
    const text = letter.trim();
    if (text === '') table.toast(t('Впишите текст, который прочтут игроки'));
    else await send({ title: heading.trim(), text });
  }
  // ── The deck ───────────────────────────────────────────────────────────────

  /** The deck as the server has it now; the picture in the strip stays the one it was, wherever another screen moved it. */
  function dealt(next: readonly DeckPicture[]): void {
    deck = [...next];
    if (card >= 0 && deck[card]?.asset !== picture) card = deck.findIndex((d) => d.asset === picture);
    if (on) refresh();
  }
  async function put(next: DeckPicture[]): Promise<boolean> {
    const r = await store.wire.request('picture:deck', { deck: next });
    if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
    return r.ok;
  }
  /** The words written under a picture of the deck stay with it. */
  function keepTitle(): Promise<boolean> {
    const words = title.trim();
    return card < 0 || deck[card].title === words ? Promise.resolve(true) : put(deck.map((d, i) => (i === card ? { ...d, title: words } : d)));
  }
  /** The search ends when the picture in the strip is not among the found: else nobody sees where the deck stands. */
  const uncover = (): void => {
    if (card >= 0 && !(deck[card] && finds(find, [nameOf(deck[card], card)]))) find = '';
  };
  function lift(i: number): void {
    picture = deck[i].asset;
    title = deck[i].title;
    card = i;
    refresh();
  }
  const full = (more: number): boolean => {
    if (deck.length + more <= LIMITS.pictureDeck) return false;
    table.toast(t`В колоде уже ${deck.length} картинок, больше не помещается`);
    return true;
  };
  async function add(): Promise<void> {
    if (picture === null || busy || full(1)) return;
    const next = [...deck, { asset: picture, title: title.trim() }];
    if (await put(next)) {
      card = next.length - 1;
      uncover();
      refresh();
    }
  }
  async function addFiles(files: File[]): Promise<void> {
    if (busy || full(files.length)) return;
    busy = true;
    refresh();
    const got: DeckPicture[] = [];
    for (const f of files) {
      const r = await assetOf(table, f);
      if (r.ok) got.push({ asset: r.id, title: '' });
      else table.toast(r.error);
    }
    busy = false;
    if (got.length > 0) {
      find = '';
      await put([...deck, ...got]);
    }
    refresh();
  }
  /** Out of the deck, or one place earlier or later. The picture stays in the strip. */
  async function move(by: -1 | 1 | null): Promise<void> {
    const next = [...deck];
    const [it] = next.splice(card, 1);
    if (by !== null) next.splice(card + by, 0, { ...it, title: title.trim() });
    const now = by === null ? -1 : card + by;
    if (await put(next)) {
      card = now;
      uncover();
      refresh();
    }
  }
  async function showNext(): Promise<void> {
    if (busy) return;
    await keepTitle();
    lift(card + 1);
    uncover();
    await show();
  }

  async function hide(): Promise<void> {
    const r = await store.wire.request('picture:hide', {});
    if (r.ok) out = false;
    else table.toast(t`Не получилось: ${errorText(r)}`);
    refresh();
  }
  const pick = (name: string): void => {
    to = to.some((n) => sameName(n, name)) ? to.filter((n) => !sameName(n, name)) : [...to, name];
    refresh();
  };

  /** Whom it goes to, the same choice for a picture and a text, with the buttons that show it. */
  const whom = (go: TemplateResult): TemplateResult => {
    // one who left stays while chosen, so that he can be taken out
    const names = [...store.roster().map((r) => r.name)];
    for (const n of to) if (!names.some((x) => sameName(x, n))) names.push(n);
    return html`<div class="gm-show-row"><span class="sh-seg" role="group" aria-label=${t('Кому показать')}>
      <button type="button" aria-pressed=${String(to.length === 0)} @click=${() => { to = []; refresh(); }}>${t('Всем')}</button>
      ${names.map((n) => html`<button type="button" aria-pressed=${String(to.some((x) => sameName(x, n)))} @click=${() => pick(n)}>${n}</button>`)}</span>${go}</div>`;
  };
  const takeOff = (): TemplateResult | typeof nothing =>
    (out ? html`<div class="gm-show-row"><button type="button" class="btn" @click=${() => void hide()}>${t('Убрать с экранов игроков')}</button></div>` : nothing);

  const textOptions = (): TemplateResult => html`<div class="gm-show">
    <input class="inp" type="text" maxlength=${LIMITS.pictureTitle} placeholder=${t('Заголовок, например «Письмо без подписи»')} aria-label=${t('Заголовок текста')}
      .value=${heading} @input=${(e: Event) => { heading = (e.currentTarget as HTMLInputElement).value; }}>
    <textarea class="inp gm-show-text" rows="6" maxlength=${LIMITS.handoutText} placeholder=${t('Письмо, записка, надпись на стене: это прочтут игроки')} aria-label=${t('Текст для игроков')}
      .value=${letter} @input=${(e: Event) => { letter = (e.currentTarget as HTMLTextAreaElement).value; }}></textarea>
    ${whom(html`<button type="button" class="btn primary" ?disabled=${busy} @click=${() => void showText()}>${t('Показать')}</button>`)}
    ${takeOff()}
  </div>`;

  const nameOf = (d: DeckPicture, i: number): string => d.title || t`Картинка ${i + 1} из колоды`;
  /** The picture taken up stays in sight, whoever moved it on: called when another card becomes it. */
  const inSight = (el?: Element): void => {
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  };
  const deckRow = (): TemplateResult => {
    const long = deck.length >= SEARCH_FROM;
    const cards = deck.map((d, i) => (long && !finds(find, [nameOf(d, i)]) ? null
      : html`<button type="button" class="gm-deck-card" aria-pressed=${String(i === card)} title=${nameOf(d, i)} aria-label=${nameOf(d, i)} @click=${() => lift(i)} ${i === card ? ref(inSight) : nothing}><img
          src=${assetUrl(d.asset)} alt="" loading="lazy"><span>${d.title || i + 1}</span></button>`)).filter((x) => x !== null);
    return html`${long ? html`<input class="inp gm-deck-find" type="search" autocomplete="off" placeholder=${t('Найти в колоде: подпись или номер')} aria-label=${t('Найти в колоде')} .value=${find}
        @input=${(e: Event) => { find = (e.currentTarget as HTMLInputElement).value; refresh(); }}>` : nothing}
      <div class="gm-deck" role="group" aria-label=${t('Колода')}>${cards}</div>
      ${long && cards.length === 0 ? html`<p class="gm-empty">${t('Ничего не нашлось.')}</p>` : nothing}`;
  };

  const options = (): TemplateResult => {
    const next = () => (card + 1 < deck.length ? html`<button type="button" class="btn" ?disabled=${busy} @click=${() => void showNext()}>${t('Показать следующую')}</button>` : nothing);
    return html`<div class="gm-show">
      <div class="gm-show-row">${picture === null ? html`<span>${t('Картинка для игроков')}</span>` : html`<img src=${assetUrl(picture)} alt=${t('Выбранная картинка')}>`}
        ${pictureButtons(table, picture === null ? t('Выбрать файл…') : t('Другой файл…'), busy, (p) => void take(p))}${picture === null ? next() : nothing}</div>
      ${picture === null ? nothing : html`<input class="inp" type="text" maxlength=${LIMITS.pictureTitle} placeholder=${t('Подпись, её прочтут игроки')} aria-label=${t('Подпись под картинкой')}
          .value=${title} @input=${(e: Event) => { title = (e.currentTarget as HTMLInputElement).value; }} @change=${() => void keepTitle()}
          @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter' && !e.isComposing) void show(); }}>
        ${whom(html`<button type="button" class="btn primary" ?disabled=${busy} @click=${() => void show()}>${t('Показать')}</button>${next()}`)}`}
      ${deckRow()}
      <div class="gm-show-row">${card >= 0 ? html`<button type="button" class="btn" ?disabled=${busy || card === 0} @click=${() => void move(-1)}>${t('Раньше')}</button>
          <button type="button" class="btn" ?disabled=${busy || card === deck.length - 1} @click=${() => void move(1)}>${t('Позже')}</button>
          <button type="button" class="btn" ?disabled=${busy} @click=${() => void move(null)}>${t('Убрать из колоды')}</button>`
        : picture === null ? nothing : html`<button type="button" class="btn" ?disabled=${busy} title=${t('Отложить эту картинку с подписью, чтобы показать позже')} @click=${() => void add()}>${t('В колоду')}</button>`}
        ${picturesButton(t('Несколько в колоду…'), busy, (files) => void addFiles(files))}</div>
      ${deck.length === 0 ? html`<p class="gm-note gm-deck-what">${t('Колода: картинки, приготовленные до игры. Во время игры их показывают по одной, не выбирая файл.')}</p>` : nothing}
      ${takeOff()}
    </div>`;
  };

  table.slots.showPicture = (file) => {
    if (busy) return;
    on = true;
    writing = false;
    void take(file);
  };
  const offs = [
    table.hudButtons.addTool({ id: 'show-picture', label: t('Показать картинку'), icon: 'picture', active: () => on, toggle, options }),
    table.hudButtons.addTool({ id: 'show-text', label: t('Показать текст'), icon: 'letter', active: () => writing, toggle: toggleText, options: textOptions }),
    table.ctx.input.bindKey('Escape', () => {
      if (!on && !writing) return false;
      on = writing = false;
      refresh();
      return true;
    }, 14),
  ];
  const upNow = (is: boolean): void => {
    if (out === is) return;
    out = is;
    if (on || writing) refresh();
  };
  store.wire.on('snapshot', (s: Pick<Snapshot, 'deck' | 'pictureUp'>) => {
    out = s.pictureUp === true;
    dealt(s.deck ?? []);
    if (writing) refresh();
  });
  store.wire.on('picture:up', upNow);
  store.wire.on('deck', dealt);
  store.wire.on('roster', () => { if (on || writing) refresh(); });
  return () => {
    for (const off of offs) off();
  };
}
