// The section «Музыка» of the console: what plays at the table — the music and, over it, the noise of the place — and the
// tracks of the campaign. A track is an asset like a picture (server/assets.ts); removed, it waits in the bin of «Картинки
// кампании». Nothing here is optimistic: the section shows what the server sent back (engine/table/sound.ts). The list of the
// music is the server's too; a track goes in with its length, which this browser reads off the file first (server/sound.ts).

import { html, nothing, render } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { assetUrl } from '../../../shared/ids.ts';
import type { AssetId, AssetMeta, PlayerKey } from '../../../shared/model.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Snapshot, SoundChannel, SoundListItem } from '../../../shared/protocol.ts';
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
/** A file whose length is not read in this time does not go on the list. */
const MEASURE_MS = 20_000;

/** How long a track plays: «3:05», «1:02:40». */
export function lengthText(ms: number): string {
  const s = Math.round(ms / 1000);
  const mm = String(Math.floor(s / 60) % 60);
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/** The length of a track as this browser reads it, ms; null when it cannot. */
function measure(id: AssetId): Promise<number | null> {
  return new Promise((done) => {
    const el = new Audio();
    const end = (ms: number | null): void => {
      clearTimeout(timer);
      el.removeAttribute('src');
      done(ms);
    };
    const timer = setTimeout(() => end(null), MEASURE_MS);
    el.preload = 'metadata';
    // rounded down: the next track rather comes a moment early than after a silence
    el.addEventListener('loadedmetadata', () => end(Number.isFinite(el.duration) && el.duration > 0
      ? Math.min(LIMITS.soundMs[1], Math.max(LIMITS.soundMs[0], Math.floor(el.duration * 1000))) : null));
    el.addEventListener('error', () => end(null));
    el.src = assetUrl(id);
    // a phone that saves traffic may read nothing of an element that is only given an address
    el.load();
  });
}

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
  /** The tracks the helper may play, and who helps with the music. */
  let marks: AssetId[] = [];
  let helpers: string[] = [];
  /** The track whose length is being read before it goes on the list. */
  let measuring: AssetId | null = null;

  async function send(name: 'sound:play' | 'sound:set' | 'sound:stop' | 'sound:list' | 'sound:next' | 'sound:mark', body: object): Promise<void> {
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
    let came = false;
    for (const [i, file] of files.entries()) {
      sending = files.length > 1 ? t`${i + 1} из ${files.length}: ${trackName(file.name)}` : trackName(file.name);
      paint();
      const r = await table.upload(file, 'sound');
      if (r.ok) came = true;
      else error += `${error && ' '}${trackName(file.name)}: ${r.error}`;
    }
    sending = '';
    // what has just come is seen in the list
    if (came) query = '';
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

  const listNow = () => sound.now().music.list;
  const nameOf = (id: AssetId): string => trackName(tracks?.find((a) => a.id === id)?.name ?? listNow()?.items.find((x) => x.asset === id)?.name ?? t('Файл'));
  /** Known to be gone: the list of the files has come, and it is not there. */
  const lost = (id: AssetId): boolean => tracks !== null && !tracks.some((a) => a.id === id);
  const setList = (items: SoundListItem[], shuffle = listNow()?.shuffle ?? false): Promise<void> =>
    send('sound:list', { items: items.map(({ asset, ms }) => ({ asset, ms })), shuffle });

  async function enlist(a: AssetMeta): Promise<void> {
    if (measuring) return;
    error = '';
    measuring = a.id;
    paint();
    const ms = await measure(a.id);
    measuring = null;
    if (ms === null) {
      error = t`${trackName(a.name)}: браузер не смог узнать длину файла, в список он не встал.`;
      paint();
      return;
    }
    await setList([...listNow()?.items ?? [], { asset: a.id, ms }]);
    paint();
  }
  function move(i: number, by: number): void {
    const items = [...listNow()?.items ?? []];
    const [x] = items.splice(i, 1);
    items.splice(i + by, 0, x);
    void setList(items);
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
    const name = track.asset === null ? '' : nameOf(track.asset);
    const list = ch === 'music' ? track.list : undefined;
    const said = track.asset === null ? undefined : STATUS[sound.status(ch)];
    return html`<div class="gm-item gm-sound" data-channel=${ch}>
      <div class="gm-item-t"><b>${NAME[ch]}</b><span class="gm-sound-now">${track.asset === null ? t('не играет') : name}</span>
        ${list ? html`<button class="btn" type="button" title=${t('Всем следующую дорожку списка')} @click=${() => void send('sound:next', { index: list.order[(list.at + 1) % list.order.length] })}>${list.at < 0 ? t('Играть список') : t('Следующая')}</button>` : nothing}
        ${track.asset === null ? nothing : html`<button class="btn" type="button" @click=${() => void send('sound:stop', { channel: ch })}>${t('Стоп')}</button>`}</div>
      <div class="gm-sound-row">
        <label>${t('Громкость')}<input type="range" min="0" max="1" step="0.05" .value=${String(volume)} aria-label=${t`Громкость: ${NAME[ch].toLowerCase()}`}
          @input=${(e: Event) => slide(ch, Number((e.currentTarget as HTMLInputElement).value))}><span>${Math.round(volume * 100)}%</span></label>
        <label class="gm-check"><input type="checkbox" .checked=${track.loop} @change=${(e: Event) => void send('sound:set', { channel: ch, loop: (e.currentTarget as HTMLInputElement).checked })}>${t('По кругу')}</label>
        ${list ? html`<label class="gm-check"><input type="checkbox" .checked=${list.shuffle} @change=${(e: Event) => void setList(list.items, (e.currentTarget as HTMLInputElement).checked)}>${t('Вперемешку')}</label>` : nothing}
      </div>
      ${said ? html`<p class="gm-note">${said}</p>` : nothing}
      ${ch === 'music' ? playlist() : nothing}</div>`;
  };

  /** The list of the music in the GM's order; what plays now is marked. */
  function playlist(): Tpl {
    const list = sound.now().music.list;
    if (!list) return html`<p class="gm-note">${t('Списка нет. «В список» у звука ниже ставит его в очередь: дорожки сыграют одна за другой.')}</p>`;
    const now = list.at < 0 ? -1 : list.order[list.at];
    const n = list.items.length;
    return html`<ol class="gm-sound-list" aria-label=${t('Список музыки')}>${list.items.map((x, i) => html`<li class=${i === now ? 'on' : ''} aria-current=${i === now ? 'true' : 'false'}>
        <button class="btn gm-sound-try" type="button" title=${t('Играть всем с этой дорожки')} aria-label=${t`Играть всем: ${nameOf(x.asset)}`} ?disabled=${lost(x.asset)} @click=${() => void send('sound:next', { index: i })}>▶</button>
        <span class="gm-sound-name"><b>${nameOf(x.asset)}</b><span class="gm-note">${lost(x.asset) ? t('Файл пропал: уберите дорожку или верните файл') : lengthText(x.ms)}</span></span>
        <button class="btn gm-sound-try" type="button" title=${t('Выше')} aria-label=${t`Выше: ${nameOf(x.asset)}`} ?disabled=${i === 0} @click=${() => move(i, -1)}>↑</button>
        <button class="btn gm-sound-try" type="button" title=${t('Ниже')} aria-label=${t`Ниже: ${nameOf(x.asset)}`} ?disabled=${i === n - 1} @click=${() => move(i, 1)}>↓</button>
        <button class="btn gm-sound-try" type="button" title=${t('Убрать из списка')} aria-label=${t`Убрать из списка: ${nameOf(x.asset)}`}
          @click=${() => void setList(list.items.filter((_, j) => j !== i))}>×</button></li>`)}</ol>`;
  }

  const row = (a: AssetMeta): Tpl => {
    const now = sound.now();
    const plays = CHANNELS.filter((ch) => now[ch].asset === a.id);
    const listed = now.music.list?.items.some((x) => x.asset === a.id) === true;
    const heard = trying?.id === a.id;
    return html`<li class=${plays.length ? 'on' : ''}>
      <button class="btn gm-sound-try" type="button" aria-pressed=${String(heard)} aria-label=${heard ? t`Остановить: ${trackName(a.name)}` : t`Послушать только у себя: ${trackName(a.name)}`}
        title=${heard ? t('Остановить') : t('Послушать только у себя')} @click=${() => listen(a.id)}>${heard ? '■' : '▶'}</button>
      <span class="gm-sound-name"><b>${trackName(a.name)}</b><span class="gm-note">${plays.length ? t`Играет: ${plays.map((ch) => NAME[ch].toLowerCase()).join(t(' и '))}` : sizeText(a.bytes)}</span></span>
      ${helpers.length === 0 && !marks.includes(a.id) ? nothing : html`<button class="btn gm-sound-help" type="button" aria-pressed=${String(marks.includes(a.id))}
        title=${marks.includes(a.id) ? t('Помощник видит название и может включить. Нажмите, чтобы убрать у него') : t('Отметить для помощника: он увидит название и сможет включить эту дорожку')}
        @click=${() => void send('sound:mark', { asset: a.id, on: !marks.includes(a.id) })}>${marks.includes(a.id) ? t('✓ Помощнику') : t('Помощнику')}</button>`}
      <button class="btn" type="button" title=${t('Включить всем как музыку')} @click=${() => { quiet(); void send('sound:play', { channel: 'music', asset: a.id }); }}>${t('Музыкой')}</button>
      <button class="btn" type="button" title=${t('Включить всем поверх музыки: дождь, таверна, лес')} @click=${() => { quiet(); void send('sound:play', { channel: 'ambient', asset: a.id }); }}>${t('Фоном')}</button>
      ${listed ? nothing : html`<button class="btn" type="button" title=${t('Поставить в конец списка музыки')} ?disabled=${measuring !== null || (now.music.list?.items.length ?? 0) >= LIMITS.soundList}
        @click=${() => void enlist(a)}>${measuring === a.id ? t('Читаю…') : t('В список')}</button>`}
      ${plays.length || listed ? nothing : twoStep(t('Убрать'), t('В корзину?'), () => void remove(a), { disabled: sending !== '' })}</li>`;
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
          <input type="file" accept=${ACCEPT} multiple ?disabled=${sending !== ''} @change=${(e: Event) => {
            const input = e.currentTarget as HTMLInputElement;
            const files = [...input.files ?? []];
            // the same file chosen twice in a row still fires a change
            input.value = '';
            if (files.length) void upload(files);
          }}></label></div>
        ${sending ? html`<p class="gm-note" role="status">${t`Загружается ${sending}`}</p>` : nothing}
        ${error ? html`<p class="gm-play-error" role="alert">${error}</p>` : nothing}
        ${helpers.length === 0 ? nothing : html`<p class="gm-note">${t`Музыку меняет и помощник: ${helpers.join(', ')}. Он видит только дорожки с отметкой «Помощнику» — и сразу все их названия.`}</p>`}
        ${library()}
        <p class="gm-note">${t('Слышат все на связи. Названия файлов игрокам не показываются. Свою громкость каждый меняет в меню «⋯», «Громкость».')}</p></div>`, host);
  }

  sound.onChange(paint);
  const hear = (list: PlayerKey[]): void => {
    helpers = list.filter((k) => k.helps?.includes('music')).map((k) => k.name);
    paint();
  };
  store.wire.on('snapshot', (s: Snapshot) => {
    marks = s.marks ?? [];
    hear(s.players ?? []);
  });
  store.wire.on('players', hear);
  store.wire.on('sound:marks', (list: AssetId[]) => {
    marks = list;
    paint();
  });
  store.wire.on('asset:added', (a: AssetMeta) => { if (a.kind === 'sound' && tracks !== null && !sending) void list(); });
  tab.onShow(() => void list());
  // what the GM tried stops with the section
  tab.onHide(() => { if (trying) { quiet(); paint(); } });
  paint();
}
