// The section «Музыка» of the console: what plays at the table — the music and, over it, the noise of the place — and the
// tracks of the campaign. A track is an asset like a picture (server/assets.ts); removed, it waits in the bin of «Картинки
// кампании». Nothing here is optimistic: the section shows what the server sent back (engine/table/sound.ts).

import { html, nothing, render } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { assetUrl } from '../../../shared/ids.ts';
import type { AssetId, AssetMeta } from '../../../shared/model.ts';
import type { SoundChannel } from '../../../shared/protocol.ts';
import { CHANNELS } from '../../table/sound.ts';
import type { SoundStatus } from '../../table/sound.ts';
import type { Table } from '../../table/table.ts';
import { errorText } from '../../table/ui/errors.ts';
import { twoStep } from '../../table/ui/parts.ts';
import type { Tpl } from '../../table/ui/view.ts';
import type { GmTab } from '../console.ts';
import { sizeText } from './storage.ts';
import { t } from '../../../shared/i18n.ts';
import { said } from '../said.ts';

const NAME: Record<SoundChannel, string> = { music: t('Музыка'), ambient: t('Фон') };
/** How it stands on the GM's own page; the players' pages are not asked. */
const STATUS: Partial<Record<SoundStatus, string>> = {
  muted: t('У вас звук выключен, у игроков играет.'), blocked: t('Нажмите в любом месте страницы, и браузер включит звук.'),
  failed: t('Ваш браузер не смог проиграть этот файл.'), ended: t('Доиграло до конца.'),
};
const ACCEPT = '.mp3,.ogg,.oga,.m4a,audio/mpeg,audio/ogg,audio/mp4';
/** A slider under the hand sends no more often than this. */
const SEND_MS = 150;
/** So many tracks are found by eye. */
const SEARCH_FROM = 9;

/** The name without what every file of sound ends with. */
export const trackName = (name: string): string => name.replace(/\.(?:mp3|ogg|oga|m4a)$/i, '') || name;

export function mountSoundTab(tab: GmTab, table: Table): void {
  const { store, sound } = table;
  let tracks: AssetMeta[] | null = null;
  let query = '';
  let error = '';
  /** The file that goes up now, «2 из 5: Дождь». */
  let sending = '';
  /** The sliders between a move of the hand and the server's answer. */
  const held: Partial<Record<SoundChannel, number>> = {};
  const timers: Partial<Record<SoundChannel, number>> = {};
  /** What the GM listens to alone. */
  let trying: { id: AssetId; el: HTMLAudioElement } | null = null;

  async function send(name: 'sound:play' | 'sound:set' | 'sound:stop', body: object): Promise<void> {
    const r = await store.wire.request(name, body);
    if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
  }
  async function list(): Promise<void> {
    const r = await store.wire.request<{ items: AssetMeta[] }>('asset:list', {});
    if (r.ok) tracks = r.items.filter((a) => a.kind === 'sound').sort((a, b) => trackName(a.name).localeCompare(trackName(b.name), 'ru', { numeric: true }));
    else error = t`Список не пришёл: ${errorText(r)}`;
    paint();
  }

  async function upload(files: File[]): Promise<void> {
    if (sending) return;
    error = '';
    for (const [i, file] of files.entries()) {
      sending = files.length > 1 ? t`${i + 1} из ${files.length}: ${trackName(file.name)}` : trackName(file.name);
      paint();
      const r = await table.upload(file, 'sound');
      if (!r.ok) error += `${error && ' '}${trackName(file.name)}: ${r.error}`;
    }
    sending = '';
    await list();
  }

  async function remove(a: AssetMeta): Promise<void> {
    error = '';
    quiet();
    try {
      const res = await fetch('/gm/api/pictures/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id, scene: null }) });
      if (!res.ok) error = said(((await res.json().catch(() => ({}))) as { error?: string }).error, res.status);
    } catch {
      error = t('Сервер не ответил. Проверьте, что он запущен, и нажмите ещё раз.');
    }
    await list();
  }

  function quiet(): void {
    trying?.el.pause();
    trying = null;
  }
  function listen(id: AssetId): void {
    const same = trying?.id === id;
    quiet();
    if (!same) {
      const el = new Audio(assetUrl(id));
      const mine = trying = { id, el };
      const done = (): void => { if (trying === mine) { trying = null; paint(); } };
      el.addEventListener('ended', done);
      el.addEventListener('error', () => { if (trying === mine) error = STATUS.failed!; done(); });
      el.play().catch(() => {});
    }
    paint();
  }

  function slide(ch: SoundChannel, value: number): void {
    held[ch] = value;
    timers[ch] ??= window.setTimeout(() => {
      timers[ch] = undefined;
      const volume = held[ch]!;
      void send('sound:set', { channel: ch, volume }).then(() => {
        if (held[ch] === volume) delete held[ch];
        paint();
      });
    }, SEND_MS);
    paint();
  }

  const channelBlock = (ch: SoundChannel): Tpl => {
    const track = sound.now()[ch];
    const volume = held[ch] ?? track.volume;
    const name = track.asset === null ? '' : trackName(tracks?.find((a) => a.id === track.asset)?.name ?? t('файл'));
    const said = track.asset === null ? undefined : STATUS[sound.status(ch)];
    return html`<div class="gm-item gm-sound" data-channel=${ch}>
      <div class="gm-item-t"><b>${NAME[ch]}</b><span class="gm-sound-now">${track.asset === null ? t('не играет') : name}</span>
        ${track.asset === null ? nothing : html`<button class="btn" type="button" @click=${() => void send('sound:stop', { channel: ch })}>${t('Стоп')}</button>`}</div>
      <div class="gm-sound-row">
        <label>${t('Громкость')}<input type="range" min="0" max="1" step="0.05" .value=${String(volume)} aria-label=${t`Громкость: ${NAME[ch].toLowerCase()}`}
          @input=${(e: Event) => slide(ch, Number((e.currentTarget as HTMLInputElement).value))}><span>${Math.round(volume * 100)}%</span></label>
        <label class="gm-check"><input type="checkbox" .checked=${track.loop} @change=${(e: Event) => void send('sound:set', { channel: ch, loop: (e.currentTarget as HTMLInputElement).checked })}>${t('По кругу')}</label>
      </div>
      ${said ? html`<p class="gm-note">${said}</p>` : nothing}</div>`;
  };

  const row = (a: AssetMeta): Tpl => {
    const now = sound.now();
    const plays = CHANNELS.filter((ch) => now[ch].asset === a.id);
    const heard = trying?.id === a.id;
    return html`<li class=${plays.length ? 'on' : ''}>
      <button class="btn gm-sound-try" type="button" aria-pressed=${String(heard)} aria-label=${heard ? t`Остановить: ${trackName(a.name)}` : t`Послушать только у себя: ${trackName(a.name)}`}
        title=${heard ? t('Остановить') : t('Послушать только у себя')} @click=${() => listen(a.id)}>${heard ? '■' : '▶'}</button>
      <span class="gm-sound-name"><b>${trackName(a.name)}</b><span class="gm-note">${plays.length ? t`Играет: ${plays.map((ch) => NAME[ch].toLowerCase()).join(t(' и '))}` : sizeText(a.bytes)}</span></span>
      <button class="btn" type="button" title=${t('Включить всем как музыку')} @click=${() => { quiet(); void send('sound:play', { channel: 'music', asset: a.id }); }}>${t('Музыкой')}</button>
      <button class="btn" type="button" title=${t('Включить всем поверх музыки: дождь, таверна, лес')} @click=${() => { quiet(); void send('sound:play', { channel: 'ambient', asset: a.id }); }}>${t('Фоном')}</button>
      ${plays.length ? nothing : twoStep(t('Убрать'), t('В корзину?'), () => void remove(a), { disabled: sending !== '' })}</li>`;
  };

  function library(): Tpl {
    if (tracks === null) return html`<p class="gm-empty">${t('Загружаю список…')}</p>`;
    if (tracks.length === 0) return html`<p class="gm-empty">${t('Звуков пока нет. Загрузите файл MP3, Ogg или M4A.')}</p>`;
    const words = query.toLocaleLowerCase('ru').split(/\s+/).filter(Boolean);
    const found = tracks.filter((a) => words.every((w) => a.name.toLocaleLowerCase('ru').includes(w)));
    return html`${tracks.length < SEARCH_FROM ? nothing : html`<input class="inp" type="search" placeholder=${t('Поиск по названию')} aria-label=${t('Поиск звука')} .value=${query}
        @input=${(e: Event) => { query = (e.currentTarget as HTMLInputElement).value; paint(); }}>`}
      ${found.length === 0 ? html`<p class="gm-empty">${t('Таких звуков нет.')}</p>` : html`<ul class="gm-sounds">${repeat(found, (a) => a.id, row)}</ul>`}`;
  }

  const host = document.createElement('div');
  host.className = 'gm-part gm-sound-part';
  tab.body.append(host);
  function paint(): void {
    render(html`${CHANNELS.map(channelBlock)}
      <div class="gm-item"><div class="gm-item-t"><b>${t('Звуки кампании')}</b>
        <label class="btn gm-file" aria-disabled=${String(sending !== '')}>${t('Загрузить…')}
          <input type="file" accept=${ACCEPT} multiple hidden ?disabled=${sending !== ''} @change=${(e: Event) => {
            const input = e.currentTarget as HTMLInputElement;
            const files = [...input.files ?? []];
            // the same file chosen twice in a row still fires a change
            input.value = '';
            if (files.length) void upload(files);
          }}></label></div>
        ${sending ? html`<p class="gm-note" role="status">${t`Загружается ${sending}`}</p>` : nothing}
        ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
        ${library()}
        <p class="gm-note">${t('Слышат все на связи. Названия файлов игрокам не показываются. Свою громкость каждый меняет в меню «⋯», «Громкость».')}</p></div>`, host);
  }

  sound.onChange(paint);
  store.wire.on('asset:added', (a: AssetMeta) => { if (a.kind === 'sound' && tracks !== null && !sending) void list(); });
  tab.onShow(() => void list());
  // what the GM tried stops with the section
  tab.onHide(() => { if (trying) { quiet(); paint(); } });
  paint();
}
