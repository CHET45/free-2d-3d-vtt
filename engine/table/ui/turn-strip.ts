// The order of turns under the round bar, on both pages, while the GM keeps one (shared/turn.ts `queue`): the portraits of
// the figurines this viewer gets, the highest initiative first, the one whose turn it is marked. A click shows its
// figurine. A player whose figurine has no number yet has «Бросить инициативу» beside them. It stops nobody: whose turn it
// is changes nothing a page lets one do.

import { html, nothing } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { t } from '../../../shared/i18n.ts';
import type { Id } from '../../../shared/model.ts';
import { isMine } from '../state/can.ts';
import { magicWords } from '../state/magic.ts';
import { sheetRoll } from '../state/rolls.ts';
import type { Table } from '../table.ts';
import { avatar } from './parts.ts';
import type { Tpl } from './view.ts';

/** The character of this player whose initiative the order waits for; null for nobody. */
function awaited(table: Table): Id | null {
  const { store } = table;
  for (const s of store.turn()?.queue?.list ?? []) {
    const c = store.charOf(s.token);
    if (s.init === undefined && c && isMine(store.me(), c)) return c.id;
  }
  return null;
}

function rollInitiative(table: Table, char: Id): void {
  const c = table.rolls.charOf(char);
  const spec = c === null ? null : sheetRoll(c, 'init', magicWords(table.store));
  if (spec !== null) void table.rolls.roll(spec);
}

/** The strip; nothing without an order of turns, or when nobody in it is known to this viewer. */
export function turnStrip(table: Table): Tpl {
  const { store } = table;
  const queue = store.turn()?.queue;
  if (!queue || queue.list.length === 0) return nothing;
  const off = store.phase() !== 'ready';
  const roller = awaited(table);
  return html`<div class="sh-glass turn-strip" role="group" aria-label=${t('Порядок ходов')}>
    <div class="turn-list">${repeat(queue.list, (s) => s.token, (s) => {
      const c = store.charOf(s.token);
      if (!c) return nothing;
      const name = store.nameOf(s.token);
      const now = s.token === queue.at;
      return html`<button type="button" class=${classMap({ 'turn-p': true, at: now, mine: isMine(store.me(), c), unseen: store.token(s.token)?.hidden === true })}
        aria-current=${now ? 'step' : nothing} title=${name} aria-label=${now ? t`${name}: сейчас ходит` : name} @click=${() => {
          store.select(s.token);
          table.focusToken(s.token);
        }}>${avatar(c, 34, table.assetUrl)}${s.init === undefined ? nothing : html`<span class="turn-n">${s.init}</span>`}</button>`;
    })}</div>
    ${roller === null ? nothing : html`<button type="button" class="sh-btn pri turn-roll" ?disabled=${off} @click=${() => rollInitiative(table, roller)}>${t('Бросить инициативу')}</button>`}
  </div>`;
}
