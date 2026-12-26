// What the GM's helper does from his own page (server/helper.ts says what he may): buttons in the round bar for the turns, and
// «Музыка» there with the tracks the GM marked for him. Everybody else gets nothing of it, not even an empty place. His page
// shows no more of the table than any player's: a figurine no player knows of is passed over by the server without a word, and
// of one the others see he reads only that it goes (turn-strip.ts). Nothing is optimistic: the bar and the list show what the server sent back.

import './helper.css';
import { html, nothing, type TemplateResult } from 'lit-html';
import { t } from '../../../shared/i18n.ts';
import type { AssetId } from '../../../shared/model.ts';
import type { HelpView, Snapshot, TurnOp } from '../../../shared/protocol.ts';
import type { Table } from '../table.ts';
import { errorText } from './errors.ts';
import type { Tpl } from './view.ts';

/** The name without what every file of sound ends with. */
const trackName = (name: string): string => name.replace(/\.(?:mp3|ogg|oga|m4a)$/i, '') || name;
const does = (v: HelpView | null): string => [...(v?.music ? [t('музыка')] : []), ...(v?.turns ? [t('ход и раунд')] : [])].join(', ');

/** The helper's part of the round bar; `refresh` draws the bar again. */
export function helperActions(table: Table, refresh: () => void): () => Tpl {
  const { store, sound } = table;
  const pop = table.ctx.ui.shell.pop;
  let help: HelpView | null = null;
  let busy = false;
  /** What the slider was let go at, till the server says it. */
  let volume: number | null = null;

  store.wire.on('snapshot', (s: Snapshot) => {
    help = s.help ?? null;
    changed();
  });
  store.wire.on('help', (v: HelpView | null) => {
    const was = does(help);
    help = v;
    const now = does(help);
    if (now !== was) table.toast(now === '' ? t('Помогать ведущему больше не нужно') : t`Вы помогаете ведущему: ${now}`);
    changed();
  });
  function changed(): void {
    if (!help?.music) {
      const at = document.querySelector('.help-music');
      if (at && pop.isOpen(at)) pop.close();
    }
    refresh();
    pop.refresh();
  }
  sound.onChange(() => {
    if (help?.music) changed();
  });

  async function ask(name: 'turn:set' | 'sound:play' | 'sound:set' | 'sound:stop', req: object): Promise<void> {
    const r = await store.wire.request(name, req);
    if (!r.ok) table.toast(t`Не получилось: ${errorText(r)}`);
  }
  function step(kind: 'next' | 'pass' | 'back'): void {
    if (busy) return;
    busy = true;
    // the turn the press was for: the GM, or a player's «Закончил ход», may be there first
    const turn = store.turn();
    const round = turn?.round ?? 1;
    const op: TurnOp = kind === 'back' ? { kind } : kind === 'next' ? { kind, round } : { kind, round, at: turn?.queue?.at ?? null, ...(turn?.queue?.unseen ? { unseen: true as const } : {}) };
    void ask('turn:set', { op }).finally(() => (busy = false));
  }

  const play = (asset: AssetId): void => void ask('sound:play', { channel: 'music', asset });
  function music(): TemplateResult {
    const tracks = help?.music ?? [];
    const now = sound.now().music;
    const at = tracks.findIndex((x) => x.asset === now.asset);
    const level = volume ?? now.volume;
    if (tracks.length === 0) return html`<p class="sh-pop-hint">${t('Ведущий ещё не отметил для вас ни одной дорожки.')}</p>`;
    return html`<div class="help-pop">
      <p class="sh-pop-hint">${now.asset === null ? t('Сейчас тихо.') : at < 0 ? t('Сейчас играет музыка ведущего.') : t`Играет: ${trackName(tracks[at].name)}`}</p>
      <ul class="help-tracks">${tracks.map((x, i) => html`<li><button type="button" class="sh-row" aria-pressed=${String(i === at)} title=${t('Включить всем')}
        @click=${() => play(x.asset)}><span class="help-play" aria-hidden="true">${i === at ? '♪' : '▶'}</span>${trackName(x.name)}</button></li>`)}</ul>
      <div class="help-row">
        <button type="button" class="sh-btn" ?disabled=${tracks.length < 2 && at >= 0} @click=${() => play(tracks[(at + 1) % tracks.length].asset)}>${t('Следующая')}</button>
        <button type="button" class="sh-btn" ?disabled=${now.asset === null} @click=${() => void ask('sound:stop', { channel: 'music' })}>${t('Стоп')}</button>
        <label class="help-volume">${t('Громкость для всех')}<input type="range" min="0" max="1" step="0.05" .value=${String(level)}
          @change=${(e: Event) => {
            const to = Number((e.currentTarget as HTMLInputElement).value);
            volume = to;
            void ask('sound:set', { channel: 'music', volume: to }).then(() => {
              if (volume === to) volume = null;
            });
          }}></label>
      </div></div>`;
  }

  return () => {
    if (help === null) return nothing;
    const off = store.phase() !== 'ready';
    const turn = store.turn();
    const queue = turn?.queue;
    const held = off || store.settings().paused === true;
    const byTurns = queue !== undefined;
    const back = queue ? t('Назад на ход') : t('Назад на раунд');
    return html`${help.turns ? html`<button class="sh-ib turn-back" type="button" title=${back} aria-label=${back}
        ?disabled=${held || ((turn?.round ?? 1) <= 1 && (queue?.at ?? null) === null && !queue?.unseen)} @click=${() => step('back')}>‹</button>
      <button class="sh-btn pri help-next" type="button" ?disabled=${held} @click=${() => step(byTurns ? 'pass' : 'next')}>${byTurns ? t('Следующий ход') : t('Следующий раунд')}</button>` : nothing}
      ${help.music ? html`<button class="sh-btn help-music" type="button" aria-haspopup="dialog" title=${t('Музыка: дорожки, которые отметил для вас ведущий')} ?disabled=${off}
        @click=${(e: Event) => {
          const at = e.currentTarget as Element;
          if (pop.isOpen(at)) pop.close();
          else pop.open(at, music, { label: t('Музыка'), width: 300 });
        }}>${t('Музыка')}</button>` : nothing}`;
  };
}
