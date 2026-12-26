// The GM's buttons of the round bar (the fight is by rounds; with an order of turns, turn-queue.ts, «‹» and «Следующий ход» go
// through the list instead, and the end of the list is the next round):
// «‹» takes the last round back, «Следующий раунд» moves the counter on, and every lasting thing — conditions, lasting
// effects, zones — counts one round with it. «Закончить бой» (fight-end.ts) asks and starts the counter over. The keys T and Shift + T (keys.ts) press the same buttons. Nothing is optimistic: the bar shows the round the server sends back.

import { html } from 'lit-html';
import type { Table } from '../../table/table.ts';
import type { Tpl } from '../../table/ui/view.ts';
import { endButton } from './fight-end.ts';
import { bindTurnKeys, NEXT_ROUND_KEYS, NEXT_TURN_KEYS } from './keys.ts';
import { joinOffer, lateOffer, queueButton, sendTurn } from './turn-queue.ts';
import { t } from '../../../shared/i18n.ts';

const NEXT_TITLE = t('Следующий раунд: длительные эффекты, состояния и зоны отсчитывают один раунд, истёкшие снимаются');
const BACK_TITLE = t('Назад на раунд: счётчик и длительности вернутся, истёкшие в этом раунде эффекты появятся снова');
const PASS_TITLE = t('Следующий ход: после последнего в списке начинается новый раунд, и всё, что длится, отсчитывает его. Павшего противника пропускает, если все, кто его видит, знают, что он пал');
const UNPASS_TITLE = t('Назад на ход: с первого в списке — к ходу, на котором кончился прошлый раунд, длительности вернутся');

/** The GM's buttons for the bar, and their keys. */
export function turnActions(table: Table): () => Tpl {
  const { store } = table;
  let busy = false;
  const send = (kind: 'next' | 'back' | 'pass'): void => {
    if (busy) return;
    busy = true;
    // the turn the press was for: a player's «Закончил ход» or the other GM page may be there first
    const turn = store.turn();
    const round = turn?.round ?? 1;
    void sendTurn(table, kind === 'back' ? { kind } : kind === 'next' ? { kind, round } : { kind, round, at: turn?.queue?.at ?? null }).finally(() => (busy = false));
  };
  bindTurnKeys(table, send);
  const end = endButton(table);
  return () => {
    const turn = store.turn();
    const round = turn?.round ?? 1;
    const queue = turn?.queue;
    const off = store.phase() !== 'ready';
    if (queue !== undefined) {
      const idle = queue.at === null && !queue.spent;
      return html`<button class="sh-ib turn-back" type="button" title=${UNPASS_TITLE} aria-label=${t('Назад на ход')} ?disabled=${off || (round <= 1 && idle)}
        @click=${() => send('back')}>‹</button>
      <button class="sh-btn pri turn-pass" type="button" title=${`${PASS_TITLE} (${NEXT_TURN_KEYS})`} ?disabled=${off || queue.list.length === 0} @click=${() => send('pass')}>${idle ? t('Начать') : t('Следующий ход')}</button>
      ${joinOffer(table, 'sh-btn')}${lateOffer(table, 'sh-btn')}${queueButton(table)}${end()}`;
    }
    return html`<button class="sh-ib turn-back" type="button" title=${BACK_TITLE} aria-label=${t('Назад на раунд')} ?disabled=${off || round <= 1}
        @click=${() => send('back')}>‹</button>
      <button class="sh-btn pri turn-next-round" type="button" title=${`${NEXT_TITLE} (${NEXT_ROUND_KEYS})`} ?disabled=${off} @click=${() => send('next')}>${t('Следующий раунд')}</button>${end()}`;
  };
}
